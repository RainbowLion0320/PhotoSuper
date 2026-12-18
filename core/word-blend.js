// RGB, grayscale and CMYK 16-bit rasters use a 0..32768 working range.
// The sign of a half-step matters. For example Linear Burn subtracts
// the rounded positive change instead of rounding the final sum.
import { workingLevel16, photoshopWord } from './precision-word.js'

const white = 32768
const half = 16384
const sample = value => workingLevel16(Math.max(0, Math.min(1, value)))
const output = v => (2 * v - (v > half ? 1 : 0)) / 65535
// The two single-precision operations turn 254 into 32639.5 before
// rounding. All 256 steps are exercised for both opacity and Fill.
const step = Math.fround(white / 255)
const strength = v => Math.round(Math.fround(v * step))
const mul = (x, y) => (x * y + half) >>> 15
const mix = (a, b, t) => (a * (white - t) + b * t + half) >>> 15
const divide = (a, b) => a === 0 ? 0 : a >= b ? white : Math.floor((a * white + (b >> 1)) / b)
const clip = x => Math.max(0, Math.min(white, x))

function hardLight(a, b) {
  return b < half ? mul(a, 2 * b) : white - mul(white - a, 2 * (white - b))
}

function softLight(a, b) {
  if (b < half) return a - mul(mul(a, white - a), white - 2 * b)
  const high = a < 8192
    ? ((16 * a / white - 12) * a / white + 4) * a
    : Math.sqrt(a * white)
  return a + mul(Math.round(high) - a, 2 * b - white)
}

const ordinary = Object.freeze({
  normal: (a, b) => b,
  multiply: mul,
  screen: (a, b) => white - mul(white - a, white - b),
  darken: Math.min,
  lighten: Math.max,
  subtract: (a, b) => Math.max(0, a - b),
  divide,
  exclusion: (a, b) => a + b - 2 * mul(a, b),
  overlay: (a, b) => hardLight(b, a),
  'hard light': hardLight,
  'soft light': softLight,
  'pin light': (a, b) => b < half ? Math.min(a, 2 * b) : Math.max(a, 2 * b - white),
})

const scaled = Object.freeze({
  'linear burn': (a, b, f) => Math.max(0, a - mul(white - b, f)),
  'linear dodge': (a, b, f) => Math.min(white, a + mul(b, f)),
  'color burn': (a, b, f) => white - divide(white - a, white - mul(white - b, f)),
  'color dodge': (a, b, f) => divide(a, white - mul(b, f)),
  'linear light': (a, b, f) => clip(b < half ? a - mul(white - 2 * b, f) : a + mul(2 * b - white, f)),
  'vivid light': (a, b, f) => {
    if (f === white && (!b || b === white)) return b
    return b < half
      ? white - divide(white - a, white - mul(white - 2 * b, f))
      : divide(a, white - mul(2 * b - white, f))
  },
  'hard mix': (a, b, f) => {
    if (f === white) return a + b > white || (a + b === white && a > half) ? white : 0
    const t = mul(white - 1, f)
    return divide(Math.max(0, a - mul(white - b, t)), white - t)
  },
  // On the word path Difference scales the distance, including the
  // original backdrop, before the layer's coverage is applied.
  difference: (a, b, f) => mix(a, Math.abs(a - b), f),
})

// Disjoint and overlapping contributions round at different stages.
// The extra black plate follows the same computation as each RGB channel.
export function compositeWords(back, src, layer, mask, combine, tmp) {
  const mode = layer.blendMode
  const special = Object.hasOwn(scaled, mode)
  const color = !special && !Object.hasOwn(ordinary, mode)
  if (color && !combine) return false
  const blend = special ? scaled[mode] : ordinary[mode]
  const shapes = layer.transparencyShapesLayer !== false
  const f = Math.round(255 * (layer.fillOpacity ?? 1))
  const o = Math.round(255 * (layer.opacity ?? 1))
  const fill = strength(f)
  const opacity = strength(o)
  const amount = strength(Math.round(f * o / 255))
  const normal = mode === 'normal'
  const signed = mode === 'soft light' || mode === 'exclusion'
  const channels = back.black ? 4 : 3
  for (let i = 0, j = 0; i < src.length; i += 4, j++) {
    // A direct transfer does no channel math. Preserve every source bit,
    // including noncanonical 16-bit PNG samples and process plates.
    if (normal && amount === white && (!mask || mask[j] === 1) &&
        src[i + 3] > 0 && (!back[i + 3] || src[i + 3] === 1)) {
      for (let k = i; k < i + 4; k++) back[k] = src[k]
      if (back.black) back.black[j] = src.black[j]
      continue
    }
    const s = sample(src[i + 3])
    if (!s) continue
    const d = sample(back[i + 3])
    const cut = mask ? sample(mask[j]) : white
    let overlap, share, ratio, alpha
    if (special) {
      const paint = shapes ? fill : mul(s, fill)
      const coverage = mul(shapes ? mul(s, cut) : cut, opacity)
      if (!paint || !coverage) continue
      const painted = d + paint - mul(d, paint)
      const front = mul(coverage, painted)
      alpha = shapes && f === 255
        ? d + coverage - mul(d, coverage)
        : mul(white - coverage, d) + front
      overlap = paint
      share = divide(painted - d, painted)
      ratio = divide(front, alpha)
    } else {
      const coverage = mul(mul(s, cut), amount)
      if (!coverage) continue
      alpha = d + coverage - mul(d, coverage)
      overlap = coverage
      share = divide(normal ? coverage : alpha - d, alpha)
    }
    if (color)
      combine(tmp, sample(back[i]) / white, sample(back[i + 1]) / white, sample(back[i + 2]) / white,
        sample(src[i]) / white, sample(src[i + 1]) / white, sample(src[i + 2]) / white,
        1, back.black && sample(back.black[j]) / white, src.black && sample(src.black[j]) / white)
    for (let k = 0; k < channels; k++) {
      const a = sample(k === 3 ? back.black[j] : back[i + k])
      const b = sample(k === 3 ? src.black[j] : src[i + k])
      let result
      if (special) {
        const value = blend(a, b, overlap)
        result = mix(a, mix(value, b, share), ratio)
      } else if (normal) result = mix(a, b, share)
      else {
        const value = color ? Math.round(tmp[k] * white) : blend(a, b)
        const middle = signed && value < a ? a - mul(a - value, overlap) : mix(a, value, overlap)
        result = mix(middle, b, share)
      }
      if (k === 3) back.black[j] = output(result)
      else back[i + k] = output(result)
    }
    back[i + 3] = output(alpha)
  }
  return true
}

// A new translucent composite is stored over white. Only project stable
// Photoshop samples. Leave arbitrary 16-bit source data at full precision.
export function paperWord(value, alpha) {
  if (value !== photoshopWord(value) || alpha !== photoshopWord(alpha))
    return Math.round(65535 - (65535 - value) * (alpha / 65535))
  const background = white - mul(white - ((value + 1) >>> 1), (alpha + 1) >>> 1)
  return 2 * background - (background > half ? 1 : 0)
}

export function writeWordMatte(bytes, scan, pixels) {
  const { width, height, composite, channels, mode } = scan
  const n = mode === 3 ? 3 : mode === 1 ? 1 : 0
  const size = width * height
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (!n || channels !== n + 1 || scan.depth !== 16 || data.getUint16(composite) !== 0 ||
      composite + 2 + 2 * size * channels !== bytes.length ||
      width !== pixels.width || height !== pixels.height || !(pixels.data instanceof Uint16Array)) return
  for (let i = 0; i < size; i++) {
    const alpha = pixels.data[4 * i + 3]
    if (!alpha || alpha === 65535) continue
    for (let k = 0; k < n; k++) {
      const value = pixels.data[4 * i + k]
      data.setUint16(composite + 2 + (i + k * size) * 2, paperWord(value, alpha))
    }
  }
}
