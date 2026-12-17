import { roundOffset, smoothInset } from './vector-offset.js'
import { vectorCoverage } from './vector-raster.js'

// A disconnected island or cutout can keep its cubic offset as long as
// the painted regions cannot touch. The control hull bounds the original
// path. Chords between anchors and half-curve points lie inside the convex
// turns accepted by smoothInset, in either winding direction.
function footprint(path) {
  const polygon = []
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (let i = 0; i < path.knots.length; i++) {
    const p = path.knots[i].points
    const q = path.knots[(i + 1) % path.knots.length].points
    for (let j = 0; j < 6; j += 2) {
      left = Math.min(left, p[j])
      right = Math.max(right, p[j])
      top = Math.min(top, p[j + 1])
      bottom = Math.max(bottom, p[j + 1])
    }
    polygon.push([p[2], p[3]])
    polygon.push([(p[2] + 3 * (p[4] + q[0]) + q[2]) / 8, (p[3] + 3 * (p[5] + q[1]) + q[3]) / 8])
  }
  return { left, right, top, bottom, polygon, hole: path.operation === 'subtract' }
}
function surrounds(outer, inner, gap) {
  let sign
  let [x, y] = outer.polygon.at(-1)
  for (const [u, v] of outer.polygon) {
    const dx = u - x,
      dy = v - y
    const margin = gap * Math.hypot(dx, dy)
    for (const a of [inner.left, inner.right]) {
      for (const b of [inner.top, inner.bottom]) {
        const side = dx * (b - y) - dy * (a - x)
        if (!(Math.abs(side) > margin)) return false
        if (sign === undefined) sign = Math.sign(side)
        if (side * sign <= 0) return false
      }
    }
    x = u
    y = v
  }
  return true
}
export function independentContours(paths, radius) {
  if (!paths.length || paths.length > 32 || !paths.every((p) => smoothInset(p, radius))) return false
  // Keep single-contour dash semantics. Boolean groups without an explicit
  // operation can depend on winding and must use the clipped outline.
  if (paths.length === 1) return true
  const gap = radius * 2 + 0.25
  const boxes = []
  for (const p of paths) {
    if (
      p.operation !== 'combine' &&
      p.operation !== 'subtract' &&
      !(boxes.length === 0 && p.operation == null)
    )
      return false
    const b = footprint(p)
    let enclosed = false
    for (const a of boxes) {
      if (
        a.right + gap < b.left ||
        b.right + gap < a.left ||
        a.bottom + gap < b.top ||
        b.bottom + gap < a.top
      )
        continue
      if (!b.hole || a.hole || enclosed || !surrounds(a, b, gap)) return false
      enclosed = true
    }
    if (b.hole && !enclosed) return false
    boxes.push(b)
  }
  return true
}

function offsetCoverage(paths, box, distance, center) {
  const outlines = []
  for (const p of paths) {
    const path = roundOffset(p, p.operation === 'subtract' ? -distance : distance, center)
    if (!path) return
    outlines.push({ ...path, operation: p.operation })
  }
  return vectorCoverage(outlines, box)
}

export function compoundRing(paths, box, radius, center, inside, mask) {
  if (!independentContours(paths, radius)) return
  // An inset contracts an outer edge and expands the hole it bounds.
  // Subtract coverage only after both complete silhouettes are resolved.
  const inner = center || inside ? offsetCoverage(paths, box, -radius, center) : mask
  if (!inner) return
  const outer = center || !inside ? offsetCoverage(paths, box, radius, center) : mask
  if (!outer) return
  const ring = new Float32Array(mask.length)
  for (let i = 0; i < ring.length; i++) ring[i] = Math.max(0, outer[i] - inner[i])
  if (center) ring.silhouette = outer
  return ring
}
