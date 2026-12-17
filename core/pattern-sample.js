import { rotatedPattern } from './pattern-rotate.js'
import { encodeLinear } from './precision.js'
import { patternMax } from './pattern-native.js'

// Reuse one mip chain for each immutable source, independently of the
// destination and tile size. The exact repeat interval is retained even
// for patterns with an odd width or height.
const mipmaps = new WeakMap()

// Photoshop extends visible color through transparent areas before filtering
// RGB and alpha independently. Two 1-D distance transforms give the closest
// texel by Manhattan distance. Resolve ties to the right, then down. Neither
// the embedded pattern record nor the caller's RGBA array is modified.
function extendedColors({ samples, data: preview, bounds: { w, h } }) {
  const data = samples || preview
  let first = 3
  while (first < data.length && data[first]) first += 4
  if (first >= data.length) return data
  const colors = data.BYTES_PER_ELEMENT === 1 ? new Uint8Array(data) : data.slice()
  const distance = w + h < 65535 ? new Uint16Array(w * h) : new Uint32Array(w * h)
  const far = w + h
  function take(i, j) {
    if (distance[i] <= distance[j]) return
    distance[i] = distance[j] + 1
    for (let k = 0; k < 3; k++) colors[i * 4 + k] = colors[j * 4 + k]
  }
  for (let y = 0; y < h; y++) {
    const start = y * w,
      end = start + w
    for (let i = start; i < end; i++) {
      if (data[4 * i + 3]) continue
      distance[i] = far
      if (i !== start) take(i, i - 1)
    }
    for (let i = end - 2; i >= start; i--) take(i, i + 1)
  }
  for (let i = w; i < distance.length; i++) take(i, i - w)
  for (let i = distance.length - 1 - w; i >= 0; i--) take(i, i + w)
  return colors
}
function half({ data, w, h, step, max }) {
  // With odd periods the next pair straddles the repeat seam. Its first
  // sample is the last column, its second is the first. Continue with the
  // even/odd phase swapped, instead of stretching the last texel.
  const width = w % 2 ? w : w / 2,
    height = h % 2 ? h : h / 2
  const Type = max === 1 ? Float32Array : max === 32768 ? Uint16Array : Uint8Array
  const result = new Type(width * height * 4)
  for (let y = 0, i = 0; y < height; y++) {
    const v = (y * 2) % h,
      next = (v + 1) % h
    for (let x = 0; x < width; x++, i += 4) {
      const u = (x * 2) % w,
        right = (u + 1) % w
      const p = 4 * (v * w + u),
        q = 4 * (v * w + right)
      const r = 4 * (next * w + u),
        s = 4 * (next * w + right)
      for (let k = 0; k < 4; k++) {
        const value = (data[p + k] + data[q + k] + data[r + k] + data[s + k]) / 4
        result[i + k] = max === 1 ? value : Math.round(value)
      }
    }
  }
  return { data: result, w: width, h: height, max, step: step * 2 }
}
// Keep the true repeat for odd dimensions. Unlike a thumbnail, the next
// sample across the seam belongs to the next repeat of the original tile.
export function reducedPattern(pattern, steps) {
  const { w, h } = pattern.bounds
  const data = extendedColors(pattern)
  let level = { data, w, h, step: 1, max: patternMax(data) }
  for (let i = 0; i < steps; i++) level = half(level)
  return level
}
function mip(pattern, scale, legacy) {
  let levels = mipmaps.get(pattern)
  if (!levels) {
    const data = extendedColors(pattern)
    levels = [{ data, max: patternMax(data), w: pattern.bounds.w, h: pattern.bounds.h, step: 1 }]
    mipmaps.set(pattern, levels)
  }
  for (let i = 0; ; i++, scale *= 2) {
    const src = levels[i]
    // Older unrotated paints shrink the source until the final pass
    // enlarges it. Use the same levels as an explicit smooth conversion.
    const done = legacy ? scale >= 1 || i === 7 : scale > 0.5 || i === 3
    if (done || (src.w === 1 && src.h === 1)) return src
    levels[i + 1] ??= half(src)
  }
}
export function tiledPattern(pattern, scale, angle, ox, oy, depth = 16, legacy = false) {
  scale = Math.max(1, Math.round(scale * 100)) / 100
  // Whole turns still activate the rotated (resize then shear) sampler.
  const degree = angle
  // Reduce first. Odd dimensions can retain a whole extra repeat in a
  // level, which changes the origin of the subsequent rotation.
  const level = mip(pattern, scale, legacy && !degree)
  const { data, w, h, step, max } = level
  // Native placement snaps the combined layer origin and phase only for
  // direct tile copies and the rotation pass. Resampled unrotated tiles
  // retain the subpixel offset. Never quantize the saved phase or fxrp.
  if (degree || scale * step === 1) {
    ox = Math.round(ox)
    oy = Math.round(oy)
  }
  if (degree) return rotatedPattern(level, scale * step, degree, ox, oy)
  const theta = (angle * Math.PI) / 180,
    cos = Math.cos(theta) / scale,
    sin = Math.sin(theta) / scale
  const sx = 1 / step,
    sy = 1 / step
  // The float path maps the full range of the 8-bit interpolation index
  // onto [0, 1]. Integer documents use a fixed-point fraction instead.
  const divisor = depth === 32 ? 255 : 256
  return (x, y, out, i = 0) => {
    const dx = x - ox,
      dy = y - oy
    const px = (dx * cos - dy * sin) * sx,
      py = (dx * sin + dy * cos) * sy
    const u = Math.floor(px),
      v = Math.floor(py)
    const a = Math.min(1, Math.floor((px - u) * 256 + 1e-7) / divisor),
      b = Math.min(1, Math.floor((py - v) * 256 + 1e-7) / divisor)
    const x0 = ((u % w) + w) % w,
      x1 = (x0 + 1) % w,
      y0 = ((v % h) + h) % h,
      y1 = (y0 + 1) % h
    const p = 4 * (y0 * w + x0),
      q = 4 * (y0 * w + x1),
      r = 4 * (y1 * w + x0),
      s = 4 * (y1 * w + x1)
    const f0 = (1 - a) * (1 - b),
      f1 = a * (1 - b),
      f2 = (1 - a) * b,
      f3 = a * b
    for (let k = 0; k < 4; k++) {
      const value = f0 * data[p + k] + f1 * data[q + k] + f2 * data[r + k] + f3 * data[s + k]
      out[i + k] = k === 3 ? value / max : value * (255 / max)
    }
    return out
  }
}

// Fill descriptors and brush callbacks provide display values. Photoshop
// interprets a pattern in a float document in linear light. Convert to the
// caller's convention once, leaving coverage independent of the color curve.
export function documentPattern(doc, pattern, scale, angle, ox, oy, legacy = false) {
  const sample = tiledPattern(pattern, scale, angle, ox, oy, doc.depth, legacy)
  if (doc.depth === 32)
    return (x, y, out, i = 0) => {
      sample(x, y, out, i)
      for (let k = 0; k < 3; k++) out[i + k] = 255 * encodeLinear(out[i + k] / 255)
      return out
    }
  if (doc.depth !== 8 && !pattern.samples) return sample
  return (x, y, out, i = 0) => {
    sample(x, y, out, i)
    for (let k = 0; k < 3; k++)
      out[i + k] =
        doc.depth === 8
          ? Math.min(255, Math.max(0, Math.round(out[i + k])))
          : Math.min(255, Math.max(0, out[i + k]))
    if (doc.depth === 8) out[i + 3] = Math.round(out[i + 3] * 255) / 255
    return out
  }
}
