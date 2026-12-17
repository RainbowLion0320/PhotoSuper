import { check } from './surface.js'
import { rawLocalControls } from './raw-options.js'

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)
export function smooth(t) {
  t = clamp01(t)
  return t * t * (3 - 2 * t)
}
function brushStrip(m, w, h, first, end, budget) {
  const a = new Float32Array(w * (end - first))
  const tmp = (budget.scratch ??= new Float32Array(w * Math.min(h, 64)))
  for (const stroke of m.strokes ?? []) {
    const r = Math.max(0.5, stroke.radius * Math.min(w, h))
    const soft = Math.max(0.5, (stroke.feather ?? m.feather ?? 0.5) * r)
    const k = stroke.flow ?? 1

    let lo = tmp.length,
      hi = 0
    for (let i = 0; i < stroke.points.length; i++) {
      const p = stroke.points[Math.max(0, i - 1)],
        q = stroke.points[i]
      const x = p[0] * w,
        y = p[1] * h,
        dx = (q[0] - p[0]) * w,
        dy = (q[1] - p[1]) * h
      const start = Math.max(first, Math.floor(Math.min(y, y + dy) - r)),
        stop = Math.min(end, Math.ceil(Math.max(y, y + dy) + r))
      if (stop <= start) continue
      const len = dx * dx + dy * dy
      for (let row = start; row < stop; row++) {
        const v = row + 0.5 - y
        let x0 = Math.min(x, x + dx) - r,
          x1 = Math.max(x, x + dx) + r
        if (Math.abs(dy) > 0.1) {
          const cx = x + (dx * v) / dy,
            extra = (r * Math.sqrt(len)) / Math.abs(dy)
          x0 = Math.max(x0, cx - extra)
          x1 = Math.min(x1, cx + extra)
        }
        const left = Math.max(0, Math.floor(x0)),
          right = Math.min(w, Math.ceil(x1))
        budget.remaining -= Math.max(0, right - left)
        check(budget.remaining >= 0, '显影画笔覆盖量过大，请减少重复笔触')
        let j = (row - first) * w + left
        for (let col = left; col < right; col++, j++) {
          const u = col + 0.5 - x
          const f = len ? clamp01((u * dx + v * dy) / len) : 0
          const xx = u - dx * f,
            yy = v - dy * f,
            t = xx * xx + yy * yy
          if (t > r * r) continue
          const strength = k * smooth((r - Math.sqrt(t)) / soft)
          if (strength > tmp[j]) {
            tmp[j] = strength
            lo = Math.min(lo, j)
            hi = Math.max(hi, j)
          }
        }
      }
    }
    for (let i = lo; i <= hi; i++)
      if (tmp[i]) {
        a[i] = stroke.erase ? a[i] * (1 - tmp[i]) : a[i] + tmp[i] * (1 - a[i])
        tmp[i] = 0
      }
  }
  return a
}
function field(m, w, h) {
  const soft = m.feather ?? 0.5
  if (m.type === 'linear') {
    const [x, y, u, v] = m.line || [0.5, 0.25, 0.5, 0.65],
      dx = (u - x) * w,
      dy = (v - y) * h
    const inv = 1 / Math.max(1e-8, dx * dx + dy * dy)
    return (xx, yy) => {
      const pos = ((xx - x) * w * dx + (yy - y) * h * dy) * inv
      return smooth(0.5 + (0.5 - pos) / Math.max(0.0001, soft * 2))
    }
  }
  if (m.type === 'radial') {
    const [x, y, rx, ry] = m.ellipse || [0.5, 0.5, 0.27, 0.33]
    const ang = ((m.angle || 0) * Math.PI) / 180,
      cos = Math.cos(ang),
      sin = Math.sin(ang)
    return (xx, yy) => {
      const p = (xx - x) * w,
        q = (yy - y) * h
      const u = (p * cos + q * sin) / (w * rx),
        v = (q * cos - p * sin) / (h * ry)
      return smooth((1 - Math.sqrt(u * u + v * v)) / Math.max(0.0001, soft))
    }
  }
  if (m.type === 'luminance') {
    const [lo, hi] = m.range || [0.2, 0.65],
      edge = Math.max(0.0001, soft * 0.35)
    return (x, y, r, g, b) => {
      const v = r * 0.2126 + g * 0.7152 + b * 0.0722
      return smooth((v - lo) / edge + 1) * smooth((hi - v) / edge + 1)
    }
  }
  if (m.type === 'color') {
    const c = parseInt((m.color || '#cd7c57').slice(1), 16),
      pr = (c >> 16) / 255,
      pg = ((c >> 8) & 255) / 255,
      pb = (c & 255) / 255
    const tol = Math.max(0.0005, m.tolerance ?? 0.22)
    return (x, y, r, g, b) => {
      const d = Math.sqrt((r - pr) ** 2 * 0.35 + (g - pg) ** 2 * 0.45 + (b - pb) ** 2 * 0.2)
      return smooth((tol - d) / Math.max(0.0001, tol * soft))
    }
  }
}
export function zoneWriters(list, width, height, previewIndex = -1) {
  const budget = { remaining: Math.min(950e6, Math.max(36e6, width * height * 160)) }
  const zones = list
    .map((m, i) => {
      const fields = rawLocalControls.filter((k) => m[k])
      if (m.enabled === false || (!fields.length && i !== previewIndex)) return
      return { m, fields, at: field(m, width, height), show: i === previewIndex }
    })
    .filter(Boolean)
  if (!zones.length) return
  const overlay = previewIndex >= 0 ? new Uint8Array(width * height) : null
  let start = 0
  function prepare(first, end) {
    start = first * width
    for (const z of zones) {
      if (z.m.type === 'brush') z.data = brushStrip(z.m, width, height, first, end, budget)
    }
  }
  function adjust(n, x, y, r, g, b, active, original) {
    for (const k of rawLocalControls) active[k] = original[k]
    for (const z of zones) {
      const v = z.data ? z.data[n - start] : z.at(x, y, r, g, b)
      const a = (z.m.invert ? 1 - v : v) * (z.m.opacity ?? 1)
      if (z.show && overlay) overlay[n] = Math.round(a * 255)
      if (a <= 0) continue
      for (const k of z.fields) active[k] += z.m[k] * a
    }
  }
  return { prepare, adjust, overlay }
}
