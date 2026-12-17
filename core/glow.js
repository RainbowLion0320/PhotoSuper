import { clamp01, noise } from './blend.js'
import { glowField } from './style-distance.js'
import { contourFunction } from './style-contour.js'
import { gradientSamples } from './fills.js'

// A glow samples the 256 bands of a reduced gradient, including in floating
// point documents. The colors are discrete. Opacity is interpolated between
// bands, except for the default fade which follows the contour itself.
const bands = new WeakMap()
function reducedGradient(lut, gradient, size) {
  const radius = size ? Math.max(1, Math.floor(256 / size)) * 16 : 16
  const cached = bands.get(lut)
  if (cached?.radius === radius) return cached.ramp
  const ramp = new Float32Array(256 * 4)
  // Multi-stop ramps average a wider interval for narrow glows. A
  // prefix sum keeps the work independent of that footprint. Opacity
  // and color can have different stop counts and thus different radii.
  const sums = new Float64Array(4097)
  for (let k = 0; k < 4; k++) {
    const multiple = radius > 16 && (k === 3 ? gradient.opacityStops : gradient.colorStops)?.length > 2
    const r = multiple ? radius : 8
    for (let s = 1; s <= 4096; s++) sums[s] = sums[s - 1] + clamp01(lut[s * 4 + k])
    for (let i = 0; i < 256; i++) {
      const center = i * 16 + (multiple ? 16 : 8)
      const start = Math.max(0, center - r),
        end = Math.min(4096, center + r)
      ramp[4 * i + k] = (sums[end] - sums[start]) / (end - start)
    }
  }
  bands.set(lut, { ramp, radius })
  return ramp
}
function glowSampler(e, doc, b, size) {
  const lut = reducedGradient(gradientSamples(e, doc, 'glow'), e.gradient, size)
  const a = e.gradient.opacityStops
  const fade =
    a?.length === 2 && a[0].location === 0 && a[1].location === 1 && a[0].opacity === 1 && a[1].opacity === 0
  return (pixels, i, depth, limit, cap) => {
    let t = 1 - depth
    if (e.jitter) t = clamp01(t + (noise(b.x + (i % b.w), b.y + Math.floor(i / b.w), 87) - 0.5) * e.jitter)
    const pos = t * 255,
      offset = 4 * (255 - Math.round((1 - t) * 255 + 1e-9))
    const k = i * 4
    for (let j = 0; j < 3; j++) {
      const value = lut[offset + j]
      pixels[k + j] = doc.depth === 8 ? Math.round(value * 255) / 255 : value
    }
    const u = Math.floor(pos),
      j = u * 4 + 3
    const coverage = u === 255 ? lut[j] : lut[j] + (lut[j + 4] - lut[j]) * (pos - u)
    pixels[k + 3] = fade ? Math.min(1 - t, cap) : Math.min(coverage, limit)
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

// Apply each satin ramp before subtracting the two displaced silhouettes.
// A descending contour has the same absolute difference as an ascending
// one. Applying the ramp to the difference would brighten the entire layer.
export function satinShape(e, b, a, sample, margin, width) {
  const map = contourFunction(e.contour)
  const aa = e.antialiased && map !== clamp01 && margin > 0
  const raw = glowField(a, sample.w, sample.h, width, 0, false, false, aa)
  const transfer = (amount) => map(aa && amount < 256 ? 0 : amount / 65280)
  const alpha = new Float32Array(b.w * b.h)
  for (let y = 0, i = 0; y < b.h; y++)
    for (let x = 0; x < b.w; x++, i++) {
      const j = (y + margin) * sample.w + x + margin
      alpha[i] = aa ? antialias(raw, j, sample.w, transfer) : transfer(raw[j])
    }
  return { alpha }
}

export function glowShape(e, b, doc, a, sample, margin, width, spread, inner) {
  const range = Math.max(1, Math.round((e.range ?? 0.5) * 255))
  const center = inner && e.source === 'center'
  const map = contourFunction(e.contour)
  const aa = e.antialiased && (range < 255 || map !== clamp01) && margin > 0
  const raw = glowField(a, sample.w, sample.h, width, spread, inner, e.technique === 'precise', aa)
  // Truncate the reciprocal to 15 fractional bits before indexing the
  // color bands. Exact division moves stops near a boundary.
  const power = Math.floor((255 * 32768) / range) / 32768
  const span = Math.round((2 * width * range) / 255)
  const transfer = (amount) => {
    if (center && !amount) return map(1)
    const x = center ? Math.max(0, range * 256 - amount) : amount
    const u = Math.min(65280, Math.floor(x * power))
    const level = (range < 255 || map !== clamp01) && u < 256 ? 0 : u / 65280
    return map(level)
  }
  const color = e.gradient && glowSampler(e, doc, b, span)
  const capFade = !inner && map(0) > 0
  const alpha = new Float32Array(b.w * b.h)
  const pixels = color ? new Float32Array(4 * alpha.length) : undefined
  for (let y = 0, i = 0; y < b.h; y++)
    for (let x = 0; x < b.w; x++, i++) {
      const j = (y + margin) * sample.w + x + margin
      let v = aa ? antialias(raw, j, sample.w, transfer) : transfer(raw[j])
      if (e.noise) v = clamp01(v + (noise(x + b.x, y + b.y, 142) - 0.5) * e.noise * v)
      // At an opaque gradient endpoint the inner color continues into
      // the center. On the outside an unshaped falloff caps that opacity.
      const limit = inner ? 1 : raw[j] / (65280 * 0.12)
      const cap = capFade ? limit : 1
      if (color) {
        color(pixels, i, v, limit, cap)
        alpha[i] = 1
      } else alpha[i] = Math.min(v, cap)
    }
  return { alpha, pixels }
}
