// Refine sparse correspondences against actual image patches. For each
// window solve two displacement components, eliminating the best local gain
// and bias at each iteration. This keeps exposure brackets comparable.
import { refineMatrix, squaredError, validTransform } from './align-fit.js'
import { multiply3 } from './transform-plane.js'
import { project } from './projective.js'

function sample(g, p, w, x, y) {
  return (g[p] + (g[p + 1] - g[p]) * x) * (1 - y) + (g[p + w] + (g[p + w + 1] - g[p + w]) * x) * y
}
function flow(a, b, m, x, y, buf, limit) {
  const { w, h, gray: g, mask } = b
  const radius = Math.min(7, Math.max(3, Math.floor(Math.min(a.w, a.h) / 29)))
  let n = 0,
    mean = 0
  for (let j = y - radius; j <= y + radius; j++)
    for (let i = x - radius; i <= x + radius; i++) {
      const index = j * a.w + i
      if (a.mask?.[index]) continue
      const dx = i + 0.5,
        dy = j + 0.5,
        z = m[6] * dx + m[7] * dy + m[8]
      const u = (m[0] * dx + m[1] * dy + m[2]) / z - 0.5
      const v = (m[3] * dx + m[4] * dy + m[5]) / z - 0.5
      if (u < 2 || v < 2 || u >= w - 3 || v >= h - 3) continue
      const s = a.gray[index]
      mean += s
      buf[n++] = s
      buf[n++] = u
      buf[n++] = v
    }
  if (n < 3 * (radius * 2 + 1) ** 2 * 0.75) return
  mean /= n / 3
  let variance = 0
  for (let i = 0; i < n; i += 3) {
    buf[i] -= mean
    variance += buf[i] * buf[i]
  }
  if (variance < 2 * n) return
  let du = 0,
    dv = 0,
    corr = 0
  for (let pass = 0; pass < 9; pass++) {
    let count = 0,
      xx = 0,
      xy = 0,
      yy = 0,
      fx = 0,
      fy = 0,
      gx = 0,
      gy = 0,
      fg = 0,
      gg = 0,
      ff = 0,
      f1 = 0,
      g1 = 0,
      x1 = 0,
      y1 = 0
    for (let i = 0; i < n; i += 3) {
      const f = buf[i],
        X = buf[i + 1] + du,
        Y = buf[i + 2] + dv
      if (X < 1 || Y < 1 || X >= w - 2 || Y >= h - 2) continue
      const ix = Math.floor(X),
        iy = Math.floor(Y),
        p = ix + iy * w,
        u = X - ix,
        v = Y - iy
      if (mask && (mask[p] || mask[p + 1] || mask[p + w] || mask[p + w + 1])) continue
      const val = sample(g, p, w, u, v)
      const a = 0.5 * (sample(g, p + 1, w, u, v) - sample(g, p - 1, w, u, v))
      const b = 0.5 * (sample(g, p + w, w, u, v) - sample(g, p - w, w, u, v))
      xx += a * a
      xy += a * b
      yy += b * b
      fx += f * a
      fy += f * b
      gx += val * a
      gy += val * b
      fg += f * val
      gg += val * val
      ff += f * f
      x1 += a
      y1 += b
      f1 += f
      g1 += val
      count++
    }
    if (count < n * 0.24) return
    const k = 1 / count
    ff -= k * f1 * f1
    gg -= k * g1 * g1
    fg -= k * f1 * g1
    if (ff < count * 2 || gg < count * 2) return
    corr = fg / Math.sqrt(ff * gg)
    if (corr < 0.04) return
    fx -= k * f1 * x1
    fy -= k * f1 * y1
    xx -= k * x1 * x1 + (fx * fx) / ff
    yy -= k * y1 * y1 + (fy * fy) / ff
    xy -= k * x1 * y1 + (fx * fy) / ff
    gx -= k * x1 * g1 + (fx * fg) / ff
    gy -= k * y1 * g1 + (fy * fg) / ff
    const det = xx * yy - xy * xy
    if (det < 0.015 * (xx + yy) ** 2 || det < count * count * 0.04) return
    if (pass === 8) break
    const dx = (gy * xy - gx * yy) / det,
      dy = (gx * xy - gy * xx) / det
    const length = Math.sqrt(dx * dx + dy * dy)
    const pace = Math.min(0.87, 1.3 / (length + 0.001))
    du += dx * pace
    dv += dy * pace
    if (du * du + dv * dv > limit * limit) return
    if (length < 0.012) break
  }
  if (corr < 0.83 || !Number.isFinite(corr)) return
  const [u, v] = project(m, x + 0.5, y + 0.5)
  return {
    x: ((x + 0.5) * a.width) / a.w,
    y: ((y + 0.5) * a.height) / a.h,
    u: ((u + du) * b.width) / w,
    v: ((v + dv) * b.height) / h,
    weight: corr ** 5,
    corr,
  }
}
const scale = (a, b) => [a, 0, 0, 0, b, 0, 0, 0, 1]
export function gridFlow(a, b, original, limit = 4.5, density = 22) {
  const m = multiply3(
    scale(b.w / b.width, b.h / b.height),
    multiply3(original, scale(a.width / a.w, a.height / a.h)),
  )
  const buffer = new Float64Array(3 * 15 * 15)
  const step = Math.max(7, Math.round(Math.max(a.w, a.h) / density)),
    margin = 8
  const matches = []
  for (let y = margin + Math.floor(step * 0.4); y < a.h - margin; y += step)
    for (let x = margin + Math.floor(step * 0.4); x < a.w - margin; x += step) {
      const p = flow(a, b, m, x, y, buffer, limit)
      if (p) matches.push(p)
    }
  return matches
}
function deviation(before, after, a) {
  let error = 0
  for (const x of [0, a.width * 0.5, a.width])
    for (const y of [0, a.height * 0.5, a.height]) {
      const [u, v] = project(before, x, y)
      error = Math.max(error, squaredError(after, { x, y, u, v }))
    }
  return Math.sqrt(error)
}
export function refinePair(a, b, fit, allowSimpler = false) {
  const unit = Math.max(b.width / b.w, b.height / b.h)
  const points = gridFlow(a, b, fit.matrix, 5, 24)
  const horizon = fit.model === 'perspective' || fit.model === 'affine'
  const initial = fit.matrix
  let m = initial,
    model = fit.model
  if (points.length >= (horizon ? 12 : 6)) {
    const refined = refineMatrix(points, model, m, unit * 4.5)
    const final = refineMatrix(points, model, refined, unit * 1.8)
    if (validTransform(final, a.width, a.height) && deviation(m, final, a) < 25 * unit) m = final
    if (allowSimpler && model !== 'reposition') {
      for (const kind of ['reposition', 'collage', 'affine']) {
        if (kind === model) break
        const simpler = refineMatrix(points, kind, m, unit * 1.7)
        if (simpler !== m && deviation(m, simpler, a) < 0.38 * unit) {
          model = kind
          m = simpler
          break
        }
      }
    }
  }
  if (model === 'reposition') {
    const x = Math.round(m[2]),
      y = Math.round(m[5])
    if (Math.abs(x - m[2]) < 0.04 && Math.abs(y - m[5]) < 0.04) m = [1, 0, x, 0, 1, y, 0, 0, 1]
  }
  const close = points.filter((p) => squaredError(m, p) < 4 * unit * unit)
  const residual = close.length
    ? Math.sqrt(close.reduce((s, p) => s + squaredError(m, p), 0) / close.length)
    : null
  return { ...fit, matrix: m, model, refined: close, precision: residual }
}
