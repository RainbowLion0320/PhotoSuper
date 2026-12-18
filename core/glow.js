import { clamp01, noise, styleNoise } from './blend.js'
import { glowField } from './style-distance.js'
import { contourFunction, contourKnots } from './style-contour.js'
import { gradientSamples } from './fills.js'

// A glow samples the 256 bands of a reduced gradient, including in floating
// point documents. The colors are discrete. Opacity is interpolated between
// bands, except for the default fade which follows the contour itself.
const bands = new WeakMap()
export function reducedGradient(lut, gradient, size, reverse = false) {
  const radius = size ? Math.max(1, Math.floor(256 / size)) * 16 : 16
  const cached = bands.get(lut)
  if (cached?.radius === radius && cached.reverse === reverse) return cached.ramp
  const ramp = new Float32Array(256 * 4)
  // Multi-stop ramps average a wider interval for narrow glows. A
  // prefix sum keeps the work independent of that footprint. Opacity
  // and color can have different stop counts and thus different radii.
  const sums = new Float64Array(4097)
  for (let k = 0; k < 4; k++) {
    const multiple = radius > 16 && (k === 3 ? gradient.opacityStops : gradient.colorStops)?.length > 2
    if (lut.fixedGlow) {
      // First round the 16 samples in each band. Only then box-filter
      // the bands of a multistop ramp, truncating that second average.
      // A single average of the full footprint can shift the result.
      for (let s = 0; s < 256; s++) {
        let sum = 0
        for (let j = 1; j <= 16; j++) sum += Math.round(lut[4 * (16 * s + j) + k] * 65280)
        sums[s + 1] = sums[s] + Math.round(sum / 16)
      }
      for (let i = 0; i < 256; i++) {
        const from = multiple ? Math.max(0, i + 1 - radius / 16) : i
        const to = multiple ? Math.min(256, i + 1 + radius / 16) : i + 1
        ramp[4 * i + k] = Math.floor((sums[to] - sums[from]) / (to - from)) / 65280
      }
      continue
    }
    const r = multiple ? radius : 8
    for (let s = 1; s <= 4096; s++) {
      const index = reverse ? 4096 - s : s
      sums[s] = sums[s - 1] + clamp01(lut[index * 4 + k])
    }
    for (let i = 0; i < 256; i++) {
      const center = i * 16 + (multiple ? 16 : 8)
      const start = Math.max(0, center - r),
        end = Math.min(4096, center + r)
      ramp[4 * i + k] = (sums[end] - sums[start]) / (end - start)
    }
  }
  bands.set(lut, { ramp, radius, reverse })
  return ramp
}
function glowSampler(e, doc, b, size) {
  const samples = gradientSamples(e, doc, 'glow')
  const lut = reducedGradient(samples, e.gradient, size)
  const fixed = samples.fixedGlow
  const a = e.gradient.opacityStops
  const fade =
    a?.length === 2 && a[0].location === 0 && a[1].location === 1 && a[0].opacity === 1 && a[1].opacity === 0
  return (pixels, i, depth, limit, cap) => {
    let t = 1 - depth
    if (e.jitter) t = clamp01(t + (noise(b.x + (i % b.w), b.y + Math.floor(i / b.w), 87) - 0.5) * e.jitter)
    const pos = fixed ? Math.round(t * 65280) / 256 : t * 255,
      offset = 4 * (255 - Math.round((1 - t) * 255 + 1e-9))
    const k = i * 4
    for (let j = 0; j < 3; j++) {
      const value = lut[offset + j]
      pixels[k + j] = doc.depth === 8 ? Math.round(Math.fround(value * 255)) / 255
        : fixed ? Math.round(value * 32768) / 32768 : value
    }
    const u = Math.floor(pos),
      j = u * 4 + 3
    let coverage = lut[j]
    if (u < 255) {
      if (fixed) {
        const first = Math.round(coverage * 65280)
        const last = Math.round(lut[j + 4] * 65280)
        coverage = (first + Math.round((last - first) * (pos - u))) / 65280
      } else coverage += (lut[j + 4] - coverage) * (pos - u)
    }
    const opacity = fade ? Math.min(1 - t, cap) : Math.min(coverage, limit)
    pixels[k + 3] = fixed && doc.depth === 16 ? Math.round(opacity * 32768) / 32768 : opacity
  }
}

// Apply the transfer to a 3 x 3 grid before averaging. Photoshop uses
// offsets 0, .33 and .66 from the current sample, including at tile edges.
function antialias(raw, i, row, map) {
  const a = raw[i],
    b = raw[i + 1],
    c = raw[i + row],
    d = raw[i + row + 1]
  if (a === b && a === c && a === d) return map(a)
  let sum = 0
  for (let j = 0; j < 3; j++) {
    const left = a + (c - a) * (0.33 * j)
    const right = b + (d - b) * (0.33 * j)
    for (let k = 0; k < 3; k++) sum += map(Math.floor(left + (right - left) * (0.33 * k)))
  }
  return Math.floor((sum * 65280) / 9) / 65280
}

function contourSample(knots, amount, aa) {
  if (!knots) return amount
  const index = amount >> 8
  if (index === 255 || (aa && !index)) return knots[index]
  const delta = ((knots[index + 1] - knots[index]) * (amount & 255)) / 256
  return knots[index] + (aa ? Math.trunc(delta + 0.5) : Math.round(delta))
}

// Satin maps each displaced silhouette before subtraction. Shadow uses
// the same transfer, with spread applied before the two tent passes.
export function contourShape(e, b, a, sample, margin, width, spread = 0, inner = false, shadow = false) {
  const knots = contourKnots(e.contour)
  const aa = e.antialiased && !!knots && margin > 0
  const raw = glowField(a, sample.w, sample.h, width, spread, inner, false, aa)
  const transfer = (amount) => contourSample(knots, amount, aa)
  const alpha = new Float32Array(b.w * b.h)
  for (let y = 0, i = 0; y < b.h; y++)
    for (let x = 0; x < b.w; x++, i++) {
      const j = (y + margin) * sample.w + x + margin
      if (shadow && !raw[j] && !aa) continue
      let v = (aa ? contourAverage(raw, j, sample.w, transfer) : transfer(raw[j])) / 65280
      if (shadow && e.noise && raw[j] > 0) {
        v = clamp01(v + styleNoise(b.x + x, b.y + y, e.noise))
        if (!inner) v = Math.min(v, raw[j] / (65280 * 0.12))
      }
      alpha[i] = v
    }
  return { alpha }
}

// Interpolate the first and third rows of the 3x3 grid in fixed point.
// The middle row is their integer midpoint, before the contour is applied.
// Sampling y=.33 independently can move a steep stop by an entire band.
function contourAverage(raw, j, w, transfer) {
  const step = 21627 / 65536
  const a = raw[j], b = raw[j + 1], c = raw[j + w], d = raw[j + w + 1]
  if (a === b && a === c && a === d) return transfer(a)
  const l = Math.floor(a + (c - a) * 2 * step)
  const r = Math.floor(b + (d - b) * 2 * step)
  let total = 0
  for (let x = 0; x < 3; x++) {
    const upper = Math.floor(a + (b - a) * x * step)
    const lower = Math.floor(l + (r - l) * x * step)
    total += transfer(upper) + transfer((upper + lower) >> 1) + transfer(lower)
  }
  return Math.floor(total / 9)
}

export function glowShape(e, b, doc, a, sample, margin, width, spread, inner) {
  const range = Math.max(1, Math.round((e.range ?? 0.5) * 255))
  const center = inner && e.source === 'center'
  const map = contourFunction(e.contour)
  const aa = e.antialiased && (range < 255 || map !== clamp01) && margin > 0
  const fixed = doc.depth !== 32 && e.technique !== 'precise'
  const knots = fixed && contourKnots(e.contour)
  const raw = glowField(a, sample.w, sample.h, width, spread, inner, e.technique === 'precise', aa)
  // Truncate the reciprocal to 15 fractional bits before indexing the
  // color bands. Exact division moves stops near a boundary.
  const power = Math.floor((255 * 32768) / range) / 32768
  const span = Math.round((2 * width * range) / 255)
  const transfer = (amount) => {
    if (center && !amount) return fixed ? contourSample(knots, 65280, aa) : map(1)
    const x = center ? Math.max(0, range * 256 - amount) : amount
    const u = Math.min(65280, Math.floor(x * power))
    const level = (range < 255 || map !== clamp01) && u < 256 ? 0 : u
    return fixed ? contourSample(knots, level, aa) : map(level / 65280)
  }
  const color = e.gradient && glowSampler(e, doc, b, span)
  const capFade = !inner && map(0) > 0
  const capScale = Math.floor((65280 * 65536) / Math.floor(65280 * 0.12)) / 65536
  const alpha = new Float32Array(b.w * b.h)
  const pixels = color ? new Float32Array(4 * alpha.length) : undefined
  for (let y = 0, i = 0; y < b.h; y++)
    for (let x = 0; x < b.w; x++, i++) {
      const j = (y + margin) * sample.w + x + margin
      let v = aa ? (fixed ? contourAverage : antialias)(raw, j, sample.w, transfer) : transfer(raw[j])
      if (fixed) v /= 65280
      if (e.noise && v > 0) v = clamp01(v + styleNoise(x + b.x, y + b.y, e.noise))
      // At an opaque gradient endpoint the inner color continues into
      // the center. On the outside an unshaped falloff caps that opacity.
      const limit = inner ? 1 : fixed ? Math.floor(raw[j] * capScale) / 65280 : raw[j] / (65280 * 0.12)
      const cap = capFade || e.noise ? limit : 1
      if (color) {
        color(pixels, i, v, limit, cap)
        alpha[i] = 1
      } else alpha[i] = Math.min(v, cap)
    }
  return { alpha, pixels }
}
