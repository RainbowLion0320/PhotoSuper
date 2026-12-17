// Ratios in linear light preserve hue until the destination gamut clips.
// Local adaptation separates log luminance into a guided base and detail.
import { check, number } from './surface.js'
import { clamp01 } from './blend.js'

function box(a, work, w, h, r) {
  const pass = (src, dst, n, m, s, t) => {
    for (let j = 0; j < m; j++) {
      const start = j * t
      let sum = 0,
        lo = 0,
        hi = 0
      for (let i = 0; i < n; i++) {
        while (hi < n && hi <= i + r) sum += src[start + s * hi++]
        while (lo < i - r) sum -= src[start + s * lo++]
        dst[start + s * i] = sum / (hi - lo)
      }
    }
  }
  pass(a, work, w, h, 1, w)
  pass(work, a, h, w, w, 1)
}
export function toneMapper(w, h, options, lum) {
  const method = options.toning ?? 'exposure'
  if (method === 'exposure') return () => 1
  const strength = number(options.strength ?? 1, 0, 4)
  if (method === 'compress') return (_, y) => 1 / (1 + Math.max(0, y) * strength)
  const n = w * h
  if (method === 'equalize') {
    const bins = 8192,
      cdf = new Float64Array(bins)
    const bin = (y) => Math.floor(clamp01((Math.log2(Math.max(2 ** -32, y)) + 32) / 64) * (bins - 1))
    let sum = 0
    for (let i = 0; i < n; i++) {
      const y = lum(i)
      if (y > 0) {
        cdf[bin(y)]++
        sum++
      }
    }
    if (!sum) return () => 1
    let base = 0
    for (let i = 0; i < bins; i++) {
      const count = cdf[i]
      cdf[i] = (base + 0.5 * count) / sum
      base += count
    }
    return (_, y) =>
      y > 0 ? 1 - Math.min(strength, 1) + (Math.min(strength, 1) * cdf[bin(y)] ** 2.2) / y : 1
  }
  check(method === 'local', '无法识别 HDR 色调映射方法')
  const radius = number(options.radius ?? 32, 1, 500, true),
    detail = number(options.detail ?? 1, 0, 4)
  const mean = new Float32Array(n),
    slope = new Float32Array(n),
    tmp = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    // A soft toe keeps fully black neighbours from dominating the local mean.
    const v = Math.log2(1 + Math.max(0, lum(i)) * 64)
    mean[i] = v
    slope[i] = v * v
  }
  box(mean, tmp, w, h, radius)
  box(slope, tmp, w, h, radius)
  for (let i = 0; i < n; i++) {
    const variance = Math.max(0, slope[i] - mean[i] * mean[i])
    slope[i] = variance / (variance + 0.25)
    mean[i] *= 1 - slope[i]
  }
  box(slope, tmp, w, h, radius)
  box(mean, tmp, w, h, radius)
  return (i, y) => {
    if (y <= 0) return 1
    const v = Math.log2(1 + 64 * y),
      b = slope[i] * v + mean[i],
      base = (2 ** b - 1) / 64
    const target = base / (1 + strength * base)
    return Math.max(0, ((1 + 64 * target) * 2 ** ((v - b) * detail) - 1) / (64 * y))
  }
}
