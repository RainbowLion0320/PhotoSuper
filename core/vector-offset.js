import { appendTurn } from './offset-curve.js'

// A solid inset on a convex polygon is rasterized between the original
// contour and the intersections of the shifted sides. Clipping strips
// after snapping their endpoints to the subpixel grid changes whole
// diagonal edges. Keep the general winding algorithm for a collapsed
// side, a curve, a concave corner or a path that winds more than once.
export function polygonInset(path, radius) {
  const n = path.knots?.length
  if (path.open || !n || n < 3 || n > 4096) return
  const sides = []
  for (let i = 0; i < n; i++) {
    const [a, b, x, y, c, d] = path.knots[i].points
    if (a !== x || b !== y || c !== x || d !== y) return
    const [, , u, v] = path.knots[(i + 1) % n].points
    const width = Math.hypot(u - x, v - y)
    if (width < 1e-7) return
    sides.push({ x, y, dx: (u - x) / width, dy: (v - y) / width })
  }
  const coords = []
  let turn = 0
  for (let i = 0; i < n; i++) {
    const a = sides.at(i - 1), b = sides[i]
    const cross = a.dx * b.dy - a.dy * b.dx
    const dot = a.dx * b.dx + a.dy * b.dy
    if (Math.abs(cross) < 1e-8 || turn * cross < 0 || 1 + dot < 1e-8) return
    turn += Math.atan2(cross, dot)
    const k = Math.sign(cross) * radius / (1 + dot)
    coords.push(b.x - k * (a.dy + b.dy), b.y + k * (a.dx + b.dx))
  }
  if (Math.abs(turn) > 3 * Math.PI) return
  for (let i = 0; i < n; i++) {
    const k = 2 * ((i + 1) % n)
    const x = coords[k] - coords[2 * i], y = coords[k + 1] - coords[2 * i + 1]
    if (x * sides[i].dx + y * sides[i].dy <= 1e-7) return
  }
  return { coords }
}

// Smooth quarter turns can be stroked directly as cubics. A polygonal
// expansion loses the native flattening phase, especially at small radii.
// Infer these turns from the current handles, not the live shape metadata:
// Photoshop, a pen path and a transformed shape may all have the same knots.
const circle = (4 * (Math.SQRT2 - 1)) / 3

// A quadrant goes from (0,b) to (a,0), with handles parallel to its axes.
// Return the point and an unscaled tangent (dx,-dy).
function at(t, a, b, k) {
  const u = 1 - t
  return [
    a * t * (3 * u * u * k + t * (3 * u + t)),
    b * u * (3 * t * t * k + u * (3 * t + u)),
    a * u * (k * u + 2 * t * (1 - k)),
    b * t * (k * t + 2 * u * (1 - k)),
  ]
}

function fit(a, b, k, d, center) {
  const w = a + d,
    h = b + d
  if (w <= 0 || h <= 0 || Math.min(a, b) ** 2 <= -d * Math.max(a, b)) return
  if (center && Math.abs(k - circle) > 0.0001) return
  if (center && Math.abs(a - b) < 0.0001) return k

  // Guard the high-curvature end before fitting. An inward offset can
  // form a cusp. Outward offsets flatten that end and instead accumulate
  // a larger sideways error near the shoulder.
  const small = Math.min(a, b)
  const spread = Math.abs(a - b) / small
  if (center && spread > 1 / 3) return
  if (d < 0 ? -d * spread >= small / 8 : d * spread ** 2 > (small + d) / 3) return

  // Locate the offset's crossing with the new diagonal. At a symmetric
  // cubic's midpoint each axis is (1/2 + 3/8 * handle) of its radius.
  // Sided stroke fixtures show a handle grid of 1/107 of each radius.
  let lo = 0,
    hi = 1,
    x
  for (let i = 0; i < 24; i++) {
    const t = (lo + hi) / 2
    const [u, v, dx, dy] = at(t, a, b, k)
    const scale = d / Math.hypot(dx, dy)
    x = u + dy * scale
    if (x * h < (v + dx * scale) * w) lo = t
    else hi = t
  }
  const midHandle = (x / w - 0.5) * (8 / 3)
  const handle = center ? midHandle : Math.round(midHandle * 107) / 107
  if (!(handle > 0 && handle < 1)) return

  // A thin ellipse can have the right midpoint but the wrong shoulder.
  // Check the intersections along normals before accepting one curve.
  for (let i = 1; i < 8; i++) {
    const [x, y, dx, dy] = at(i / 8, a, b, k)
    let t = i / 8
    for (let j = 0; j < 5; j++) {
      const [u, v, p, q] = at(t, w, h, handle)
      if (j === 4) {
        const delta = ((u - x) * dy + (v - y) * dx) / Math.hypot(dx, dy)
        // Reserve one fine grid step for rounding near the 0.1 px limit.
        if (!(Math.abs(delta - d) <= 0.098)) return
      } else {
        t += ((x - u) * dx - (y - v) * dy) / (3 * (p * dx + q * dy))
        if (!(t >= 0 && t <= 1)) return
      }
    }
  }
  return handle
}

// Only accept four smooth, convex, right-angle arcs with optional tangent
// lines. Corners, self-intersections and collapsed insets keep the general
// outline builder, which resolves joins, holes and overlaps before clipping.
function roundTurns(path, axialOnly = false) {
  const points = path.knots
  const count = points?.length
  if (path.open || !count || count < 4 || count > 8) return
  const turns = []
  let sense, prev, first
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count
    const [, , x, y, u, v] = points[i].points
    const [s, t, r, b] = points[j].points
    const len = Math.hypot(u - x, v - y)
    const end = Math.hypot(r - s, b - t)
    const straight = !len && !end
    const chord = Math.hypot(r - x, b - y)
    if (chord < 1e-5 || (!straight && (!len || !end))) return
    const dx = straight ? (r - x) / chord : (u - x) / len
    const dy = straight ? (b - y) / chord : (v - y) / len
    if (axialOnly && Math.min(Math.abs(dx), Math.abs(dy)) > 1e-5) return
    if (!first) first = [dx, dy]
    if (prev && dx * prev[0] + dy * prev[1] < 1 - 1e-9) return
    if (straight) {
      prev = [dx, dy]
      continue
    }
    const ex = (r - s) / end,
      ey = (b - t) / end
    if (Math.abs(dx * ex + dy * ey) > 1e-5) return
    const direction = Math.sign(dx * ey - dy * ex)
    if (sense && direction !== sense) return
    sense = direction
    prev = [ex, ey]
    const a = (r - x) * dx + (b - y) * dy
    const h = (r - x) * ex + (b - y) * ey
    if (a < 1e-5 || h < 1e-5 || Math.abs(len / a - end / h) > 1e-5) return
    const ratio = (len / a + end / h) / 2
    if (Math.abs(ratio - circle) > 0.01) return
    turns.push({ i, j, x, y, r, b, dx, dy, ex, ey, a, h, ratio })
  }
  if (turns.length !== 4 || first[0] * prev[0] + first[1] * prev[1] < 1 - 1e-9) return
  return turns
}

// Reserve a little space at the narrow end of an ellipse. A cubic's
// radius of curvature may dip below that of the corresponding ellipse.
export function smoothInset(path, width) {
  return roundTurns(path, true)?.every(({ a, h }) => width * Math.max(a, h) < 0.95 * Math.min(a, h) ** 2)
}

// A single inset may reverse direction at the end of a smooth turn,
// provided the stroke does not reach the opposite side of the shape.
export function foldingInset(path, width) {
  const turns = roundTurns(path, true)
  if (!turns) return false
  const x = turns.flatMap((t) => [t.x, t.r]),
    y = turns.flatMap((t) => [t.y, t.b])
  return Math.min(Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)) > 2 * width
}

export function roundOffset(path, d, center) {
  const turns = roundTurns(path)
  if (!turns) return
  const knots = path.knots.map(() => ({ points: [] }))
  const extras = []
  for (const { i, j, x, y, r, b, dx, dy, ex, ey, a, h, ratio } of turns) {
    const src = knots[i].points,
      dst = knots[j].points
    // Tilted turns can cross a horizontal or vertical extremum before
    // the next anchor. Their controls follow a different approximation.
    const axial = Math.min(Math.abs(dx), Math.abs(dy)) <= 1e-5
    const circular = center && Math.abs(a - h) < 0.0001
    const handle = fit(a, h, ratio, d, center)
    if (!center && (!axial || !handle)) {
      // Limit these fits to turns well clear of folded offsets. For
      // elongated or nearly collapsed corners, clip the general outline.
      const small = Math.min(a, h),
        large = Math.max(a, h)
      if (
        axial
          ? d > 0 || large > 2 * small || -d * large >= small ** 2 / 2
          : large > 1.5 * small || -d * large >= small ** 2
      )
        return
      const segment = []
      const distance = -d * Math.sign(dx * ey - dy * ex)
      if (
        !appendTurn(segment, { x, y, dx, dy }, { x: r, y: b, dx: ex, dy: ey }, a * ratio, h * ratio, distance)
      )
        return
      const first = segment[0],
        last = segment.at(-1)
      for (let t = 0; t < 4; t++) {
        src[t + 2] = first[t + 2]
        dst[t] = last[t]
      }
      if (segment.length > 2) extras[i] = segment.slice(1, -1).map((points) => ({ points }))
      continue
    }
    if (!handle) return
    const k = circular && !axial && d < 0 ? 0.5511 : handle
    src[2] = x - d * ex
    src[3] = y - d * ey
    src[4] = src[2] + dx * (a + d) * k
    src[5] = src[3] + dy * (a + d) * k
    dst[2] = r + d * dx
    dst[3] = b + d * dy
    dst[0] = dst[2] - ex * (h + d) * k
    dst[1] = dst[3] - ey * (h + d) * k
    // A centered circular arc has both a tangential and a radial
    // correction. Changing just the handle length pulls the shoulders
    // apart. These are fits to Photoshop's 8-bit channel coverage, in
    // the local tangent frame. Larger inner arcs use the unadjusted
    // turn once the radial displacement reaches about a third of a pixel.
    if (circular && axial && (d > 0 || a + 0.68 * d < 342)) {
      const along = d * 0.000388
      const across = d > 0 ? d * 0.000654 : (a + d) * 0.001
      if ((a + d) * k + along > 0) {
        src[4] += dx * along + ex * across
        src[5] += dy * along + ey * across
        dst[0] -= ex * along + dx * across
        dst[1] -= ey * along + dy * across
      }
    }
  }
  for (const { points: p } of knots) {
    if (!Number.isFinite(p[2] + p[3])) return
    p[0] ??= p[2]
    p[1] ??= p[3]
    p[4] ??= p[2]
    p[5] ??= p[3]
  }
  return { knots: extras.length ? knots.flatMap((k, i) => [k, ...(extras[i] || [])]) : knots }
}
