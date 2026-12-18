import { appendCubic, appendOffset } from './offset-curve.js'
import { dashEndpoint } from './vector-dash.js'
import { splitDashOutlines } from './dash-intersections.js'
import { vectorCoverage } from './vector-raster.js'

// Keep the entire rim, even the gaps. A dash that reaches across a
// sharp corner can cover the other edge in a nominal gap. Clip against
// the cut path, then union the result with the uncut fill below.
function corner(b, a, radius, stroke) {
  const turn = b.dx * a.dy - b.dy * a.dx
  if (turn >= -1e-6) return
  const dot = b.dx * a.dx + b.dy * a.dy
  const points = [
    [a.x, a.y],
    [a.x - radius * b.dy, a.y + radius * b.dx],
  ]
  if (stroke.lineJoinType !== 'bevel' && 1 + dot > 1e-8 && 2 <= (1 + dot) * (stroke.miterLimit ?? 100) ** 2) {
    const k = -radius / (1 + dot)
    points.push([a.x + k * (a.dy + b.dy), a.y - k * (a.dx + b.dx)])
  }
  points.push([a.x - radius * a.dy, a.y + radius * a.dx])
  return points.reverse().map(([x, y]) => [x, y, x, y, x, y])
}
function outlines(parts, radius, stroke) {
  const rim = [],
    marks = []
  let previous
  for (const { first, last, curve, draw } of parts) {
    const a = dashEndpoint(first, true, curve),
      b = dashEndpoint(last, false, curve)
    if (!a || !b) return
    const span = Math.abs(a.t - b.t)
    const l = span * a.speed,
      k = span * b.speed
    if (!appendCubic(rim, a, b, l, k)) return
    if (!draw) {
      previous = null
      continue
    }
    if (previous) {
      const wedge = corner(previous, a, radius, stroke)
      if (wedge) marks.push(wedge)
    }
    previous = b
    const strip = [],
      offset = []
    if (!appendCubic(strip, a, b, l, k) || !appendOffset(offset, a, b, l, k, radius)) return
    for (let i = offset.length - 1; i >= 0; i--) {
      const [x, y, u, v, s, t] = offset[i]
      strip.push([s, t, u, v, x, y])
    }
    marks.push(strip)
  }
  if (!marks.length || rim.length <= 3) return
  const last = rim.pop()
  if (Math.hypot(last[2] - rim[0][2], last[3] - rim[0][3]) > 1e-5) return
  rim[0][0] = last[0]
  rim[0][1] = last[1]
  const paths = splitDashOutlines([rim, ...marks])
  if (!paths) return
  paths[1].operation = 'intersect'
  return paths
}

const memo = new WeakMap()
export function cornerDashes(shapes, stroke, radius, sizes, offset) {
  const points = shapes[0]?.points
  if (
    shapes.length !== 1 ||
    stroke.lineJoinType === 'round' ||
    !points?.some((p) => p.curve) ||
    points.some((p) => p.cut)
  )
    return
  // strokeBoundaries rechecks all source controls on every visit. Keep
  // only temporary outlines for the most recent dash settings on a ring.
  const key = [radius, stroke.lineJoinType, stroke.miterLimit, offset, ...sizes].join('/')
  const saved = memo.get(shapes)
  let parts = saved?.key === key ? null : []
  return {
    add(from, to, x, y, dx, dy, size, start, end, draw) {
      if (!parts) return
      const curve = from.curve || to.curve
      const s = { x: x + dx * start, y: y + dy * start, u: x + dx * end, v: y + dy * end, dx, dy }
      const current = { s, from, to, left: start / size, right: end / size }
      const prev = parts.at(-1)
      if (curve && prev?.curve === curve && prev.draw === draw) prev.last = current
      else if (parts.length >= 512) parts = null
      else parts.push({ first: current, last: current, curve, draw })
    },
    coverage(paths, box) {
      let contours
      if (saved?.key === key) contours = saved.contours
      else {
        contours = parts && outlines(parts, radius, stroke)
        memo.set(shapes, { key, contours })
      }
      if (!contours) return
      const plane = vectorCoverage(contours, box)
      const silhouette = plane && vectorCoverage(contours.concat({ ...paths[0], operation: 'combine' }), box)
      if (!silhouette) return
      plane.silhouette = silhouette
      return plane
    },
  }
}
