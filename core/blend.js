// Normalized, straight RGBA on both sides of the blend. Coverage, layer
// opacity, and Fill enter separately. See docs/compositing.md for references.
export const blendNames = Object.freeze({
  normal: '正常',
  dissolve: '溶解',
  darken: '变暗',
  multiply: '正片叠底',
  'color burn': '颜色加深',
  'linear burn': '线性加深',
  'darker color': '深色',
  lighten: '变亮',
  screen: '滤色',
  'color dodge': '颜色减淡',
  'linear dodge': '线性减淡（添加）',
  'lighter color': '浅色',
  overlay: '叠加',
  'soft light': '柔光',
  'hard light': '强光',
  'vivid light': '亮光',
  'linear light': '线性光',
  'pin light': '点光',
  'hard mix': '实色混合',
  difference: '差值',
  exclusion: '排除',
  subtract: '减去',
  divide: '划分',
  hue: '色相',
  saturation: '饱和度',
  color: '颜色',
  luminosity: '明度',
})
export const blendModes = Object.freeze(Object.keys(blendNames))
export const clamp01 = (n) => (n < 0 ? 0 : n > 1 ? 1 : n)
export const lum = (r, g, b) => r * 0.3 + g * 0.59 + b * 0.11
const chroma = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b)
const burn = (b, s) => (b === 1 ? 1 : s <= 0 ? 0 : Math.max(0, 1 - (1 - b) / s))
const dodge = (b, s) => (b === 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s)))
const hardLight = (b, s) => (s <= 0.5 ? 2 * b * s : 1 - 2 * (1 - s) * (1 - b))
const softLight = (b, s) =>
  s <= 0.5
    ? b - (1 - 2 * s) * b * (1 - b)
    : b + (2 * s - 1) * ((b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b)) - b)
const binary = (b, s) => (b + s > 1 + 1e-7 || (Math.abs(b + s - 1) <= 1e-7 && b > 0.5) ? 1 : 0)

const separable = Object.freeze({
  darken: Math.min,
  multiply: (b, s) => b * s,
  'color burn': burn,
  'linear burn': (b, s) => Math.max(0, b + s - 1),
  lighten: Math.max,
  screen: (b, s) => b + s - b * s,
  'color dodge': dodge,
  'linear dodge': (b, s) => Math.min(1, b + s),
  overlay: (b, s) => hardLight(s, b),
  'soft light': softLight,
  'hard light': hardLight,
  'vivid light': (b, s) => (s <= 0 ? 0 : s >= 1 ? 1 : s < 0.5 ? burn(b, 2 * s) : dodge(b, 2 * s - 1)),
  'linear light': (b, s) => clamp01(b + 2 * s - 1),
  'pin light': (b, s) => (s < 0.5 ? Math.min(b, s * 2) : Math.max(b, 2 * s - 1)),
  'hard mix': binary,
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * b * s,
  subtract: (b, s) => Math.max(0, b - s),
  divide: (b, s) => (b === 0 ? 0 : s === 0 ? 1 : Math.min(1, b / s)),
})
const neutral = Object.freeze({
  'color burn': 1,
  'linear burn': 1,
  'color dodge': 0,
  'linear dodge': 0,
  'vivid light': 0.5,
  'linear light': 0.5,
  difference: 0,
})
export const usesBlendFill = (mode) => Object.hasOwn(neutral, mode) || mode === 'hard mix'
function setLight(out, r, g, b, target, linear) {
  const l = lum(r, g, b)
  const lo = Math.min(r, g, b) - l,
    hi = Math.max(r, g, b) - l
  const factor = linear ? 1 : target + lo < 0 ? -target / lo : target + hi > 1 ? (1 - target) / hi : 1
  out[0] = target + (r - l) * factor
  out[1] = target + (g - l) * factor
  out[2] = target + (b - l) * factor
  return out
}
// Integer Lighter/Darker Color compare rounded luminance. The fixed
// coefficients matter at a tie, where the backdrop must win unchanged.
export function integerLum(r, g, b, max) {
  return (4915 * Math.round(max * r) + 9667 * Math.round(max * g) + 1802 * Math.round(max * b) + 8192) >> 14
}

// Work in the channel's native scale. When a shift clips, Photoshop
// rounds the divider bias down and divides signed differences toward
// zero. Rounding the final color instead can darken an entire edge.
export function restoreLuminosity(out, r, g, b, target, max) {
  const light = integerLum(r, g, b, max)
  const x = Math.round(max * r) - light
  const y = Math.round(max * g) - light
  const z = Math.round(max * b) - light
  return applyChroma(out, x, y, z, target, max)
}
export function applyChroma(out, x, y, z, target, max) {
  const low = -Math.min(x, y, z)
  const high = Math.max(x, y, z)
  if (low <= target && high <= max - target) {
    out[0] = (target + x) / max
    out[1] = (target + y) / max
    out[2] = (target + z) / max
  } else {
    const den = low > target ? low : high
    const num = low > target ? target : max - target
    const half = den >> 1
    out[0] = (target + Math.trunc((x * num + half) / den)) / max
    out[1] = (target + Math.trunc((y * num + half) / den)) / max
    out[2] = (target + Math.trunc((z * num + half) / den)) / max
  }
  return out
}
function integerChroma(out, r, g, b, span, target, max) {
  r = Math.round(r * max)
  g = Math.round(g * max)
  b = Math.round(b * max)
  const low = Math.min(r, g, b)
  const width = Math.max(r, g, b) - low
  if (!width) return restoreLuminosity(out, 0, 0, 0, target, max)
  const x = Math.round(((r - low) * span) / width) / max
  const y = Math.round(((g - low) * span) / width) / max
  const z = Math.round(((b - low) * span) / width) / max
  return restoreLuminosity(out, x, y, z, target, max)
}

const redWeight = Math.fround(0.3),
  greenWeight = Math.fround(0.59),
  blueWeight = Math.fround(0.11)
function linearLuminance(r, g, b) {
  // Linear-light color comparisons are single precision. Preserve the
  // multiply-add order at near-ties, where a one-bit change swaps colors.
  const red = Math.fround(redWeight * r)
  return Math.fround(Math.fround(red + blueWeight * b) + greenWeight * g)
}

function nonseparable(mode, out, r, g, b, x, y, z, depth) {
  const max = depth === 8 ? 255 : depth === 16 ? 32768 : 0
  const linear = depth === 32
  const light = linear ? linearLuminance : lum
  const a = max ? integerLum(r, g, b, max) : light(r, g, b)
  const c = max ? integerLum(x, y, z, max) : light(x, y, z)
  if (mode === 'luminosity')
    return max ? restoreLuminosity(out, r, g, b, c, max) : setLight(out, r, g, b, c, linear)
  if (mode === 'color')
    return max ? restoreLuminosity(out, x, y, z, a, max) : setLight(out, x, y, z, a, linear)
  if (mode === 'hue' || mode === 'saturation') {
    const useBase = mode === 'saturation'
    if (max) {
      const hi = useBase ? Math.max(x, y, z) : Math.max(r, g, b)
      const lo = useBase ? Math.min(x, y, z) : Math.min(r, g, b)
      const span = Math.round(max * hi) - Math.round(max * lo)
      return useBase ? integerChroma(out, r, g, b, span, a, max) : integerChroma(out, x, y, z, span, a, max)
    }
    const span = useBase ? chroma(x, y, z) : chroma(r, g, b)
    const src = useBase ? chroma(r, g, b) : chroma(x, y, z)
    const f = src > 0 ? span / src : 0
    return useBase
      ? setLight(out, r * f, g * f, b * f, a, linear)
      : setLight(out, x * f, y * f, z * f, a, linear)
  }
  const use = (mode === 'darker color' && c < a) || (mode === 'lighter color' && c > a)
  out[0] = use ? x : r
  out[1] = use ? y : g
  out[2] = use ? z : b
  return out
}

// Photoshop scales the source toward the mode's neutral color for Fill on
// special modes. Undo scaling of the overlap delta since coverage includes
// Fill too. Values can extend outside [0,1] until Porter-Duff compositing.
export function makeBlend(mode, fill = 1, transparencyShapesLayer = true, depth) {
  if (
    !mode ||
    mode === 'normal' ||
    mode === 'pass through' ||
    mode === 'dissolve' ||
    !Object.hasOwn(blendNames, mode)
  )
    return null
  const fn = separable[mode]
  if (!fn) return (out, r, g, b, x, y, z) => nonseparable(mode, out, r, g, b, x, y, z, depth)
  const pivot = neutral[mode]
  if ((pivot != null || mode === 'hard mix') && (fill < 1 || !transparencyShapesLayer)) {
    const part = (b, s, t) => {
      if (t >= 1) return fn(b, s)
      if (t <= 0) return b
      const v =
        mode === 'hard mix' ? clamp01(b + (t * (b + s - 1)) / (1 - t)) : fn(b, pivot + t * (s - pivot))
      return b + (v - b) / t
    }
    return (out, r, g, b, x, y, z, alpha = 1) => {
      const t = transparencyShapesLayer ? fill : fill * alpha
      out[0] = part(r, x, t)
      out[1] = part(g, y, t)
      out[2] = part(b, z, t)
      return out
    }
  }
  return (out, r, g, b, x, y, z) => {
    out[0] = fn(r, x)
    out[1] = fn(g, y)
    out[2] = fn(b, z)
    return out
  }
}

// Separable modes act on each of the four plates. Hue, Saturation and
// Color retain the backdrop K. Luminosity transfers the source K.
export function processBlend(mode, fill = 1, shape = true, depth) {
  const blend = makeBlend(mode, fill, shape, depth)
  if (!blend) return null
  const tmp = [0, 0, 0]
  const choose = mode === 'darker color' || mode === 'lighter color'
  const transfer = mode === 'luminosity'
  const individual = !!separable[mode]
  return (out, r, g, b, x, y, z, alpha = 1, k, s) => {
    if (choose) {
      const a = lum(r, g, b) * k,
        c = lum(x, y, z) * s
      const use = mode === 'darker color' ? c < a : c > a
      out[0] = use ? x : r
      out[1] = use ? y : g
      out[2] = use ? z : b
      out[3] = use ? s : k
    } else {
      blend(out, r, g, b, x, y, z, alpha)
      out[3] = individual ? blend(tmp, k, k, k, s, s, s, alpha)[0] : transfer ? s : k
    }
    return out
  }
}

// Blend If splits the black and white handles into two independent ramps.
// ag-psd exposes the exact four channel bytes in file order.
function ramp(p) {
  if (!p || p.length !== 4 || (p[0] === 0 && p[1] === 0 && p[2] === 255 && p[3] === 255)) return null
  const [lo, start, stop, hi] = p.map((n) => n / 255)
  return (x) =>
    x < lo || x > hi ? 0 : x < start ? (x - lo) / (start - lo) : x > stop ? (hi - x) / (hi - stop) : 1
}
export function blendIf(ranges, linear = false, process = false) {
  if (!ranges) return null
  const pairs = [
    [ramp(ranges.compositeGrayBlendSource), ramp(ranges.compositeGraphBlendDestinationRange)],
    ...(ranges.ranges || []).slice(0, process ? 4 : 3).map((p) => [ramp(p.sourceRange), ramp(p.destRange)]),
  ]
  if (!pairs.some(([s, d]) => s || d)) return null
  // Split handles are specified on the 0..255 brightness scale. The
  // coverage they choose is applied in the document's compositing space.
  const component = linear ? (v) => clamp01(v) ** (1 / 2.2) : (v) => v
  const read = (samples, i, k) =>
    k === 4
      ? samples.black[i / 4]
      : k
        ? component(samples[i + k - 1])
        : lum(component(samples[i]), component(samples[i + 1]), component(samples[i + 2])) *
          (process ? samples.black[i / 4] : 1)
  return (src, back, i) => {
    let a = 1
    for (let k = 0; k < pairs.length; k++) {
      const [s, d] = pairs[k]
      if (s) a = Math.min(a, s(read(src, i, k)))
      if (d && back[i + 3] > 0) a = Math.min(a, d(read(back, i, k)))
    }
    return a
  }
}

// Stateless noise avoids seams between tiles and remains stable on repeated
// exports. Photoshop's internal seed sequence is not part of the PSD format.
export function noise(x, y, seed = 0) {
  let v = Math.imul(x + 1, 0x1f123bb5) ^ Math.imul(y + 1, 0x5f356495) ^ Math.imul(seed, 0x6c8e9cf5)
  v = Math.imul(v ^ (v >>> 16), 0x7feb352d)
  v = Math.imul(v ^ (v >>> 15), 0x846ca68b)
  return ((v ^ (v >>> 16)) >>> 0) / 4294967296
}

// Document coordinates choose the same grain across layers and tiles.
// These parameters were derived from uniform opacity ramps and repeated
// periods along both axes. Generate the thresholds once with Park–Miller.
const grain = (() => {
  let state = 1 << 17
  const next = () => (state = (state * 16807) % 2147483647)
  next()
  next()
  return Uint8Array.from({ length: 1 << 14 }, () => next() >>> 23)
})()
function coordinate(v) {
  return (Math.imul(v, 1103515245) + 12345) >>> 3
}
function threshold(x, y, alpha) {
  if (!(alpha > 0)) return 0
  if (alpha >= 1) return 1
  const index = coordinate(x ^ coordinate(y)) & (grain.length - 1)
  return Math.round(alpha * 255) >= grain[index] ? 1 : 0
}
// Pixel coverage (including masks), layer opacity and fill are sampled
// independently. Blend If then attenuates the selected pixels continuously.
export function dissolved(x, y, opacity, coverage = 1, depth = 8) {
  if (coverage < 1 && depth !== 32) {
    const max = depth === 16 ? 32768 : 255
    coverage = Math.round(coverage * max) / max
  }
  return threshold(x + 181, y + 43, opacity) && threshold(x + 37, y + 193, coverage)
}
export function dissolvedFill(x, y, fill) {
  return threshold(x, y, fill)
}

// Gradient maps perturb the *input* table index. Use document coordinates
// even when the preview is cropped or rendered in smaller independent tiles.
export function mapDither(x, y, doc) {
  const w = doc.width
  const stride = w * doc.height > 1024 * 1024 ? Math.min(1024, w - Math.floor(x / 1024) * 1024) : w
  const offset = (x + y * stride) % 12281
  // 16-bit hosts can start at a new phase on each open. Use a stable phase
  // for edits to avoid flicker between preview, export and subsequent saves.
  return (grain[offset < 0 ? offset + 12281 : offset] & 31) - 16
}
