// Linear and Perceptual RGB layer effects use two distinct conversions.
// Stops enter interpolation on the 15-bit XYZ grid. The painted ramp
// returns through Lab with hundredth-unit coordinates, then through the
// document TRCs. The smooth and classic interpolation paths are separate.
import { fallbackProfile } from './color-profile.js'
import { filterRGB } from './working-rgb.js'
import { filterLight, sample, integerRGBLight, exposureLight } from './working-light.js'
import { rgb } from './colors.js'
import { decodeLinear, encodeLinear } from './precision.js'
import { inverseMatrix } from './projective.js'
import { clamp01 } from './blend.js'

const word = 32768
const F = Math.fround
const dot = (a, v) => a[0] * v[0] + a[1] * v[1] + a[2] * v[2]
const mul = (m, v) => [dot(m[0], v), dot(m[1], v), dot(m[2], v)]
const inv = (m) => {
  const a = inverseMatrix(m.flat())
  return [a.slice(0, 3), a.slice(3, 6), a.slice(6)]
}

// White-relative D50 to LMS, estimated with independent paired RGB
// ramps. Each row sums to one so a neutral ramp stays on the axis.
const lms = [
  [0.74317885, 0.34925043, -0.09242928],
  [0.00546843, 0.93705438, 0.05747719],
  [0.04471084, 0.25288426, 0.7024049],
]
const lab = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
]
const xyz = inv(lms), cone = inv(lab)

// Math.pow(x,3) differs by one ulp across runtimes. After the inverse
// matrix that can place a sample just below an integer in paintLab().
// Split the bounded cone value and its square into non-overlapping
// halves (Dekker's product), then round the compensated cube once.
function coneCube(x) {
  const split = 134217729 // 2^27 + 1
  const hi = split * x - (split * x - x)
  const lo = x - hi
  const sq = x * x, cube = sq * x
  const squareError = ((hi * hi - sq) + 2 * hi * lo) + lo * lo
  const a = split * sq - (split * sq - sq)
  const b = sq - a
  const productError = (((a * hi - cube) + a * lo) + b * hi) + b * lo
  return cube + (productError + squareError * x)
}

const labLight = (v) => v < 0.08 ? v * 0.110818 : ((v * 100 + 16) / 116) ** 3
const grid = (fn) => Uint16Array.from({ length: 4097 }, (_, i) => Math.round(word * fn(i / 4096)))
const decode = grid(labLight)
const encode = grid(v => v < 0.008856 ? v / 0.110818 : 1.16 * Math.cbrt(v) - 0.16)
function lookup(table, n) {
  if (n <= 0) return 0
  if (n >= word) return word
  const i = n >> 3, t = n & 7
  return Math.round((table[i] * (8 - t) + table[i + 1] * t) / 8)
}

function fromLab(v) {
  const f = x => x > 6 / 29 ? x ** 3 : ((x - 4 / 29) * 108) / 841
  const y = (v[0] * 100 / word + 16) / 116
  return [f(y + v[1] / 64000), f(y), f(y - v[2] / 25600)]
}

// A neutral sweep across the Lab thresholds shows a 1536-interval
// lightness curve *before* the separate 15-bit decoding step. Keep
// float samples and round after interpolation, especially near black.
const stopCurve = Float32Array.from({ length: 1537 }, (_, i) => {
  const v = i / 1536
  return v <= (6 / 29) ** 3 ? v * (29 / 3) ** 3 / 100 : 1.16 * Math.cbrt(v) - 0.16
})
// An RGB descriptor in a grayscale fill is converted via the working
// RGB space and the lightness of a 15-bit Lab color. Preserve native K
// (including values with more precision than the displayed swatch).
// The inverse lightness table has different spacing from the forward one.
const luminance = Float64Array.from({ length: 2561 }, (_, i) => {
  const l = i / 2560
  return l <= 0.08 ? (l * 2700) / 24389 : ((l + 0.16) / 1.16) ** 3
})
let yRow
export function grayStop(doc, color) {
  if (doc?.mode !== 'Grayscale' || !color || !('r' in color || 'fr' in color)) return color
  yRow ??= filterRGB(fallbackProfile('RGB')).basis[1]
  const hdr = doc.depth === 32
  const curve = integerRGBLight()[0].decode
  const channels = rgb(color).map((v) => sample(curve, hdr ? decodeLinear(v) : v))
  const l = Math.round(F(sample(stopCurve, dot(yRow, channels))) * word)
  const y = F(sample(luminance, l / word))
  const { inverse } = exposureLight(doc)
  const i = Math.min(4095, Math.floor(y * 4096))
  const gray = F(inverse[i] + F((inverse[i + 1] - inverse[i]) * (y * 4096 - i)))
  return { k: 255 * (1 - (hdr ? encodeLinear(gray) : gray)) }
}

function deviceStops(v) {
  const [x, y, z] = v.map(c => F(sample(stopCurve, c)) * word)
  const l = Math.round(y)
  const a = Math.round(F((x - y) * 50000 / 29696))
  const b = Math.round(F((y - z) * 20000 / 29696))
  return [lookup(decode, l + Math.trunc(a * 29696 / 50000)), lookup(decode, l),
    lookup(decode, l - Math.trunc(b * 29696 / 20000))]
}

const decimal = (v, units) => Math.round(Math.round(v * units / word) * word / units)
function paintLab(p) {
  const x = lookup(encode, Math.floor(p[0]))
  const y = lookup(encode, Math.floor(p[1]))
  const z = lookup(encode, Math.floor(p[2]))
  return [
    decimal(y, 10000),
    decimal(Math.trunc((x - y) * 50000 / 29696), 25600),
    decimal(Math.trunc((y - z) * 20000 / 29696), 25600),
  ]
}

export function deviceGradient(doc, perceptual, dither) {
  if (doc?.mode !== 'RGB' || doc.profileIssue) return
  const hdr = doc.depth === 32
  const space = filterRGB(doc.profile || fallbackProfile('RGB'))
  if (!space) return
  // Both paths use the same white for stop conversion and paint.
  const basis = inv(space.inverse)
  const light = !hdr && filterLight(doc)
  if (light && !light.every(Boolean)) return
  function toRamp(color) {
    const rgb = hdr ? color : color.map((v, i) => sample(light[i].decode, v))
    const pos = deviceStops(mul(basis, rgb))
    return perceptual ? mul(lab, mul(lms, pos).map(q => Math.cbrt(q / word))) : pos
  }
  function fromRamp(v) {
    const p = perceptual ? mul(xyz, mul(cone, v).map(q => coneCube(q) * word)) : v
    const values = mul(space.inverse, fromLab(paintLab(p)))
    if (hdr) return values
    return values.map((x, i) => {
      const level = Math.round(F(sample(light[i].encode, clamp01(x))) * word)
      if (doc.depth === 16) return level / word
      const fixed = Math.round(level * 255 / 128)
      return dither ? fixed / 65280 : Math.round(fixed / 256) / 255
    })
  }
  return { toRamp, fromRamp }
}
