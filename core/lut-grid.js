// Internal order is triplets of RGB with the red input changing fastest.
// Table entries stay floating-point and unclipped, including in the shaper.
import { clamp01 } from './blend.js'
import { check, number } from './surface.js'

export const unitRange = () => [
  [0, 0, 0],
  [1, 1, 1],
]
export const axes = (n) => [n, n, n]
export function validRange([lo, hi]) {
  check(
    Array.isArray(lo) &&
      Array.isArray(hi) &&
      lo.length === 3 &&
      hi.length === 3 &&
      lo.every((x, i) => Number.isFinite(x) && Number.isFinite(hi[i]) && x < hi[i]),
    'LUT 输入范围需要逐通道递增',
  )
  return [lo, hi]
}
export function sampleCount(shape) {
  check(shape.length === 3, '需要 RGB 三个网格尺寸')
  return shape.reduce((n, v) => n * number(v, 2, 256, true), 1)
}
export function scaleValue(v, i, range) {
  return range ? clamp01((v - range[0][i]) / (range[1][i] - range[0][i])) : clamp01(v)
}
export function linearRow(data, n, stride, channel, value) {
  const x = clamp01(value) * (n - 1),
    i = Math.min(n - 2, Math.floor(x)),
    q = i * stride + channel
  const d = x - i
  return data[q] * (1 - d) + data[q + stride] * d
}
export function table1D(data, range) {
  if (range) validRange(range)
  const n = data.length / 3
  number(n, 2, 1048576, true)
  return (v, c) => linearRow(data, n, 3, c, scaleValue(v, c, range))
}
export function scalarTable(fn) {
  return (out, r, g, b) => {
    out[0] = fn(r, 0)
    out[1] = fn(g, 1)
    out[2] = fn(b, 2)
  }
}
// A tetrahedron joins opposite cube corners via the two vertices on
// the path ordered by decreasing fractional coordinates.
function simplex(out, data, i, s1, s2, far, a, b, c) {
  const p = i + s1,
    q = p + s2,
    t = i + far
  for (let k = 0; k < 3; k++)
    out[k] = data[i + k] * (1 - a) + data[p + k] * (a - b) + data[q + k] * (b - c) + data[t + k] * c
}
export function gridSampler(data, shape, method = 'linear', range) {
  const [nx, ny, nz] = shape
  check(data.length === sampleCount(shape) * 3, '三维 LUT 样本数量不符')
  check(['linear', 'tetrahedral', 'nearest'].includes(method), '不支持的 LUT 插值')
  if (range) validRange(range)
  const sy = nx * 3,
    sz = sy * ny,
    far = 3 + sy + sz
  return (out, r, g, b) => {
    const X = scaleValue(r, 0, range) * (nx - 1),
      Y = scaleValue(g, 1, range) * (ny - 1),
      Z = scaleValue(b, 2, range) * (nz - 1)
    if (method === 'nearest') {
      const base = Math.round(X) * 3 + Math.round(Y) * sy + Math.round(Z) * sz
      for (let i = 0; i < 3; i++) out[i] = data[base + i]
      return
    }
    const u = Math.min(nx - 2, Math.floor(X)),
      v = Math.min(ny - 2, Math.floor(Y)),
      w = Math.min(nz - 2, Math.floor(Z))
    const start = u * 3 + v * sy + w * sz,
      x = X - u,
      y = Y - v,
      z = Z - w
    if (method === 'tetrahedral') {
      if (x >= y) {
        if (y >= z) return simplex(out, data, start, 3, sy, far, x, y, z)
        if (x >= z) return simplex(out, data, start, 3, sz, far, x, z, y)
        return simplex(out, data, start, sz, 3, far, z, x, y)
      }
      if (x >= z) return simplex(out, data, start, sy, 3, far, y, x, z)
      if (y >= z) return simplex(out, data, start, sy, sz, far, y, z, x)
      return simplex(out, data, start, sz, sy, far, z, y, x)
    }
    for (let k = 0; k < 3; k++) {
      const a = start + k,
        b = a + sz
      const front =
        (data[a] * (1 - x) + data[a + 3] * x) * (1 - y) + (data[a + sy] * (1 - x) + data[a + sy + 3] * x) * y
      const back =
        (data[b] * (1 - x) + data[b + 3] * x) * (1 - y) + (data[b + sy] * (1 - x) + data[b + sy + 3] * x) * y
      out[k] = front * (1 - z) + back * z
    }
  }
}
export function lutTable({ shape, data, pre, range, shaper = 0, ...extra }, settings = {}) {
  check(shape || pre, '查找表为空')
  const grid = shape && gridSampler(data, shape, settings.interpolation, range)
  const apply =
    grid && pre ? (out, r, g, b) => grid(out, pre(r, 0), pre(g, 1), pre(b, 2)) : grid || scalarTable(pre)
  return { ...extra, kind: grid ? '3d' : '1d', shape, shaper, range, apply }
}
// cineSpace uses a nonuniform cubic Hermite curve with a quadratic first
// and last interval. Interpolate by the input knots, never their indices.
export function preCurve(x, y) {
  const n = x.length
  check(n >= 2 && n === y.length && x.every((v, i) => !i || v > x[i - 1]), 'CSP 预曲线位置需要严格递增')
  if (n === 2) return (value) => y[0] + clamp01((value - x[0]) / (x[1] - x[0])) * (y[1] - y[0])
  const slopes = new Float64Array(n)
  for (let i = 1; i < n - 1; i++) slopes[i] = (y[i + 1] - y[i - 1]) / (x[i + 1] - x[i - 1])
  slopes[0] = (2 * (y[1] - y[0])) / (x[1] - x[0]) - slopes[1]
  slopes[n - 1] = (2 * (y[n - 1] - y[n - 2])) / (x[n - 1] - x[n - 2]) - slopes[n - 2]
  return (value) => {
    if (value <= x[0]) return y[0]
    if (value >= x[n - 1]) return y[n - 1]
    let lo = 0,
      hi = n - 1
    while (hi > lo + 1) {
      const i = (lo + hi) >>> 1
      if (value < x[i]) hi = i
      else lo = i
    }
    const width = x[hi] - x[lo],
      t = (value - x[lo]) / width
    return (
      y[lo] +
      (y[hi] - y[lo]) * t * t * (3 - 2 * t) +
      width * t * (1 - t) * ((1 - t) * slopes[lo] - t * slopes[hi])
    )
  }
}
export function reorderGrid(trips, n) {
  const result = new Float32Array(trips.length)
  for (let r = 0, p = 0; r < n; r++)
    for (let g = 0; g < n; g++)
      for (let b = 0; b < n; b++) {
        const q = 3 * ((b * n + g) * n + r)
        for (let i = 0; i < 3; i++) result[q + i] = trips[p++]
      }
  return result
}
