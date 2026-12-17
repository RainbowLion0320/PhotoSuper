// Backwards resampling of a free-form coordinate field. Color planes are
// unassociated at storage boundaries and associated during interpolation.
// Exactly addressed samples (including hidden RGB) survive byte for byte.
const cubic = (x) => (x < 1 ? 1 + x * x * (1.5 * x - 2.5) : x < 2 ? 2 + x * (-4 + x * (2.5 - 0.5 * x)) : 0)
const limit = (v, n) => (v < 0 ? 0 : v > n ? n : v)
const at = (x, n, edge) =>
  x >= 0 && x < n ? x : edge === 'wrap' ? ((x % n) + n) % n : edge === 'transparent' ? -1 : x < 0 ? 0 : n - 1
export const warpInterpolations = ['nearest', 'bilinear', 'bicubic']
export function sampleField(src, width, height, coordinate, mode = 'bilinear', edge = 'extend') {
  const { data, width: w, height: h } = src
  const Point = data.constructor
  const result = new Point(width * height * 4)
  const float = data instanceof Float32Array || data instanceof Float64Array
  const max = float ? 1 : data instanceof Uint16Array ? 65535 : 255
  const point = [0, 0]
  const near = mode === 'nearest',
    smooth = mode === 'bicubic'
  const lo = smooth ? -1 : 0,
    hi = smooth ? 2 : 1
  const xs = new Int32Array(4),
    wx = new Float64Array(4)
  for (let y = 0, j = 0; y < height; y++)
    for (let x = 0; x < width; x++, j += 4) {
      coordinate(x, y, point)
      const u = point[0],
        v = point[1]
      if (!Number.isFinite(u) || !Number.isFinite(v)) throw Error('坐标变换超出范围')
      const a = Math.round(u),
        b = Math.round(v)
      if (near || Math.abs(a - u) + Math.abs(b - v) < 1e-7) {
        const i = at(a, w, edge),
          k = at(b, h, edge)
        if (i < 0 || k < 0) continue
        const s = (k * w + i) * 4
        result[j] = data[s]
        result[j + 1] = data[s + 1]
        result[j + 2] = data[s + 2]
        result[j + 3] = data[s + 3]
        continue
      }
      const x0 = Math.floor(u),
        y0 = Math.floor(v)
      let r = 0,
        g = 0,
        blue = 0,
        alpha = 0
      for (let i = lo; i <= hi; i++) {
        const dx = Math.abs(x0 + i - u),
          pos = at(x0 + i, w, edge)
        wx[i - lo] = pos < 0 ? 0 : smooth ? cubic(dx) : 1 - dx
        xs[i - lo] = pos * 4
      }
      for (let k = lo; k <= hi; k++) {
        const row = at(y0 + k, h, edge)
        if (row < 0) continue
        const dy = Math.abs(y0 + k - v),
          weight = smooth ? cubic(dy) : 1 - dy
        const start = row * w * 4
        for (let i = 0; i <= hi - lo; i++) {
          const ix = xs[i]
          if (ix < 0) continue
          const p = start + ix
          const z = data[p + 3] * weight * wx[i]
          alpha += z
          r += z * data[p]
          g += z * data[p + 1]
          blue += z * data[p + 2]
        }
      }
      if (alpha <= 0) continue
      const inv = 1 / alpha
      if (float) {
        result[j] = r * inv
        result[j + 1] = g * inv
        result[j + 2] = blue * inv
        result[j + 3] = Math.min(1, alpha)
      } else {
        result[j] = Math.round(limit(r * inv, max))
        result[j + 1] = Math.round(limit(g * inv, max))
        result[j + 2] = Math.round(limit(blue * inv, max))
        result[j + 3] = Math.min(max, Math.round(alpha))
      }
    }
  return { width, height, data: result }
}
