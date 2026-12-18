// Vibrance calibration and XYZ filter model
// adapted from PhotoCraft, adjust/color.rs (MIT, THIRD_PARTY_NOTICES.txt).
import { clamp01, integerLum, restoreLuminosity } from './blend.js'
import { profileOf } from './color-profile.js'
import { workingLevel16 } from './precision-word.js'
import { sample, filterLight, integerRGBLight } from './working-light.js'
import { throughCC2017 } from './render-version.js'
import { filterFactors } from './photo-color.js'
import { filterRGB, encodeRGB, sceneRGB } from './working-rgb.js'
import { hueOf, toLinear, toSRGB } from './colors.js'

// Per-white XYZ bases calibrated with isolated RGB and Lab filter ramps.
// Integer sRGB uses a D50 basis. HDR works on unclipped linear primaries.
const integerBasis = [
  [0.45223261, 0.39941147, 0.14835592],
  [0.22248016, 0.71690839, 0.06061145],
  [0.0168664, 0.11766303, 0.86547057],
]
const integerInverse = [
  [3.02193496, -1.61718146, -0.4047535],
  [-0.94367312, 1.91610227, 0.02757086],
  [0.06940301, -0.22898335, 1.15958035],
]
const linearBasis = [
  [0.43389034, 0.37623693, 0.18987273],
  [0.21264712, 0.71516306, 0.07218982],
  [0.01774972, 0.10944804, 0.87280224],
]
const linearInverse = [
  [3.08045534, -1.53748753, -0.54296781],
  [-0.92128289, 1.87603074, 0.04525215],
  [0.05288183, -0.20398426, 1.15110243],
]
function dot(m, r, g, b) {
  return m[0] * r + m[1] * g + m[2] * b
}
const word = (v) => Math.round(v * 32768) / 32768
function integerFilter(out, basis, matrix, curves, light, f, x, y, z) {
  const X = word(word(Math.max(0, Math.fround(dot(basis[0], x, y, z)))) * f[0])
  const Y = word(word(Math.max(0, Math.fround(dot(basis[1], x, y, z)))) * f[1])
  const Z = word(word(Math.max(0, Math.fround(dot(basis[2], x, y, z)))) * f[2])
  for (let i = 0; i < 3; i++) {
    const linear = clamp01(Math.fround(dot(matrix[i], X, Y, Z)))
    const encoded = light[i] ? sample(light[i].encode, linear) : curves ? encodeRGB(curves[i], linear) : toSRGB(linear)
    out[i] = word(Math.fround(encoded))
  }
}

export function photoFilter(a, depth, doc = {}) {
  const linear = depth === 32
  const f = filterFactors(a, doc.depth === depth ? doc : { ...doc, depth })
  if (f.every((v) => v === 1))
    return (out, r, g, b) => {
      out[0] = r
      out[1] = g
      out[2] = b
    }
  if (linear) {
    const yScale = a.preserveLuminosity && f[1] > 0 ? f[1] : 1
    const space = sceneRGB(doc.profile, doc.mode === 'RGB')
    const primaries = space?.basis ?? linearBasis
    const matrix = (space?.inverse ?? linearInverse).map((row) =>
      [0, 1, 2].map((j) => row.reduce((sum, x, k) => sum + x * f[k] * primaries[k][j], 0) / yScale),
    )
    return (out, r, g, b) => {
      for (let i = 0; i < 3; i++) out[i] = dot(matrix[i], r, g, b)
    }
  }
  const max = depth === 16 ? 32768 : 255
  const profile = doc.profile ?? profileOf('srgb')
  const legacy = doc.profile && throughCC2017(doc.versionInfo?.readerName)
  const space = filterRGB(profile, legacy)
  const light = filterLight(doc)
  const basis = space?.basis ?? integerBasis
  const inverse = space?.inverse ?? integerInverse
  const curves = profile.id === 'srgb' ? undefined : space?.curves
  const level =
    depth === 16
      ? (v) => workingLevel16(clamp01(v))
      : (v) => Math.round((Math.round(255 * clamp01(v)) * 32768) / 255)
  const decode = (v, i) => {
    const n = level(v)
    if (light[i]) return Math.fround(sample(light[i].decode, n / 32768))
    return curves ? curves[i].input[n] : toLinear(n / 32768)
  }
  return (out, r, g, b) => {
    integerFilter(out, basis, inverse, curves, light, f, decode(r, 0), decode(g, 1), decode(b, 2))
    if (a.preserveLuminosity) {
      const target =
        depth === 16
          ? integerLum(level(r) / max, level(g) / max, level(b) / max, max)
          : integerLum(r, g, b, max)
      restoreLuminosity(out, out[0], out[1], out[2], target, max)
    }
  }
}

export function vibrance(a, depth, doc) {
  const v = Math.max(-1, Math.min(1, (a.vibrance || 0) / 100))
  const s = Math.max(-1, Math.min(1, (a.saturation || 0) / 100))
  const linear = depth === 32
  const light = !linear && integerRGBLight(doc)
  const device = depth === 8
    ? (x) => word(Math.round(255 * clamp01(x)) / 255)
    : (x) => workingLevel16(clamp01(x)) / 32768
  function decode(x, k) {
    const { power, decode } = light[k]
    if (power === 1) return x
    return power ? device(x) ** power : sample(decode, device(x))
  }
  function encode(x, k) {
    const { power, encode } = light[k]
    if (power === 1) return clamp01(x)
    return word(power ? clamp01(x) ** (1 / power) : sample(encode, x))
  }
  return (out, r, g, b) => {
    if ((!v && !s) || (r === g && g === b)) {
      out[0] = r
      out[1] = g
      out[2] = b
      return
    }
    if (!linear) {
      r = decode(r, 0)
      g = decode(g, 1)
      b = decode(b, 2)
    }
    const high = Math.max(r, g, b),
      low = Math.min(r, g, b)
    if (v && high > 0 && high - low > 1e-9) {
      // Measured in linear light. Fade the nonlinear term to zero near
      // black, keeping the response continuous across the 1/16 knee.
      const t = clamp01(1 - low / high)
      const dark = 1 - Math.max(0, 1 - 16 * high) ** 2
      const curve = t * (1 - t) * (2 - t + t * t) * high * Math.max(0, 1 - high) * dark
      let saturation, level
      if (v < 0) {
        saturation = t * (1 + v * 0.25) * (1 + v - v * t * (1 + t) * 0.5 * dark)
        level = high + v * curve
      } else {
        const h = hueOf(r, g, b, low, high) * 360
        // Skin protection tapers off as saturation approaches one. It
        // changes both chroma and the compensating brightness increase.
        const skin = clamp01(Math.max((45 - h) / 15, (h - 300) / 60)) * (1 - t * t)
        const gain = v * (1 - (1 - v) * skin)
        const strength = (5 / 6) * gain * (1 - (17 / 35) * skin) * dark
        saturation = t / (1 - strength * (1 - t) * (1 - low))
        level = high + gain * curve * 0.25
      }
      const scale = (level * saturation) / (high - low)
      r = level + (r - high) * scale
      g = level + (g - high) * scale
      b = level + (b - high) * scale
    }
    if (s) {
      const grey = 0.288 * r + 0.712 * g
      r += s * (r - grey)
      g += s * (g - grey)
      b += s * (b - grey)
    }
    out[0] = linear ? r : encode(r, 0)
    out[1] = linear ? g : encode(g, 1)
    out[2] = linear ? b : encode(b, 2)
  }
}
