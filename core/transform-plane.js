// Resample a scalar field (masks, selections, alpha and spot channels)
// in document coordinates. Samples refer to pixel centers, not corners.
import { check, dimensions } from './surface.js'
import { sampleType, maxSample } from './channel-bytes.js'
import { homography, inverseMatrix, project, rectangleQuad, quadBounds } from './projective.js'

export function multiply3(a, b) {
  const m = []
  for (let r = 0; r < 9; r += 3)
    for (let j = 0; j < 3; j++) m.push(a[r] * b[j] + a[r + 1] * b[j + 3] + a[r + 2] * b[j + 6])
  return m
}
export function changeMatrix(before, after) {
  return multiply3(homography(after), inverseMatrix(homography(before)))
}
export function translatedBy(m) {
  const [a, b, x, c, d, y, e, f, g] = m
  if (!g) return
  const dx = Math.round(x / g),
    dy = Math.round(y / g)
  if (
    [a / g - 1, b / g, x / g - dx, c / g, d / g - 1, y / g - dy, e / g, f / g].every(
      (n) => Math.abs(n) < 1e-9,
    )
  )
    return [dx, dy]
}
function stable(v) {
  return Math.abs(v - Math.round(v)) < 1e-7 ? Math.round(v) : v
}
export function transformedBounds(src, m) {
  const q = rectangleQuad(src.left, src.top, src.right - src.left, src.bottom - src.top)
  let sign
  const points = [0, 2, 4, 6].flatMap((i) => {
    const z = m[6] * q[i] + m[7] * q[i + 1] + m[8]
    check(Math.abs(z) > 1e-10 && (sign == null || sign * z > 0), '蒙版跨过了透视消失线，无法保留完整范围')
    sign = z
    return project(m, q[i], q[i + 1])
  })
  const { x, y, width, height } = quadBounds(points)
  const left = Math.floor(stable(x)),
    top = Math.floor(stable(y)),
    right = Math.ceil(stable(x + width)),
    bottom = Math.ceil(stable(y + height))
  dimensions(right - left, bottom - top)
  return { left, top, right, bottom }
}
// Catmull-Rom with a constant extension outside the selection.
function cubicRow(get, x, y, t) {
  const a = get(x - 1, y),
    b = get(x, y),
    c = get(x + 1, y),
    d = get(x + 2, y)
  return cubicValue(a, b, c, d, t)
}
function cubicValue(a, b, c, d, t) {
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
}
export function resamplePlane(src, samples, m, bounds, background = 0, mode = 'bilinear') {
  const { depth } = src,
    scale = maxSample(depth)
  const { left, top, right, bottom } = bounds
  const sw = src.right - src.left,
    sh = src.bottom - src.top,
    w = right - left,
    h = bottom - top
  dimensions(sw, sh)
  dimensions(w, h)
  check(samples.length === sw * sh, '灰度通道的尺寸不一致')
  const out = new (sampleType(depth))(w * h)
  const [a, b, c, d, e, f, g, u, v] = inverseMatrix(m)
  const get = (x, y) => (x >= 0 && y >= 0 && x < sw && y < sh ? samples[y * sw + x] : background)
  for (let y = top, i = 0; y < bottom; y++) {
    const ty = y + 0.5
    for (let x = left; x < right; x++, i++) {
      const tx = x + 0.5,
        t = g * tx + u * ty + v
      if (Math.abs(t) < 1e-10) {
        out[i] = background
        continue
      }
      const X = (a * tx + b * ty + c) / t - src.left,
        Y = (d * tx + e * ty + f) / t - src.top
      if (mode === 'nearest') {
        out[i] = get(Math.floor(X), Math.floor(Y))
        continue
      }
      const ix = Math.floor(X - 0.5),
        iy = Math.floor(Y - 0.5),
        fx = X - 0.5 - ix,
        fy = Y - 0.5 - iy
      const val =
        mode === 'bicubic'
          ? cubicValue(
              cubicRow(get, ix, iy - 1, fx),
              cubicRow(get, ix, iy, fx),
              cubicRow(get, ix, iy + 1, fx),
              cubicRow(get, ix, iy + 2, fx),
              fy,
            )
          : (get(ix, iy) * (1 - fx) + get(ix + 1, iy) * fx) * (1 - fy) +
            (get(ix, iy + 1) * (1 - fx) + get(ix + 1, iy + 1) * fx) * fy
      out[i] = depth === 32 ? val : Math.min(scale, Math.max(0, Math.round(val)))
    }
  }
  return out
}
