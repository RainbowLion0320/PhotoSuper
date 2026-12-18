import { cubicExtrema } from './paths.js'
import { appendOffset } from './offset-curve.js'
import { strokeBoundaries } from './vector-outlines.js'
import { unitPixels } from './units.js'

// A sided outline is a second path. Its winding follows the filled region,
// including when a hole is implicit in the original subpath's fill rule.
// Keep all cuts and temporary handles off the editable layer.
function reverse(nodes) {
  return nodes
    .slice()
    .reverse()
    .map(([a, b, x, y, c, d]) => [c, d, x, y, a, b])
}

// Split at the vertical extrema used by the outline tracer before fitting
// either side. An X extremum belongs to the later scan conversion. Splitting
// it here changes the controls, the pixel-alignment box and the edge pixels.
function splitVertical(path) {
  const nodes = []
  let previous
  for (let i = 0; i < path.knots.length; i++) {
    const a = path.knots[i].points,
      b = path.knots[(i + 1) % path.knots.length].points
    const roots = cubicExtrema(a[3], a[5], b[1], b[3])
      .filter((t) => t > 1e-7 && t < 1 - 1e-7)
      .sort((x, y) => x - y)
    const at = (t, k) => {
      const x = a[2 + k],
        y = a[4 + k],
        z = b[k],
        q = b[2 + k],
        u = 1 - t
      return [
        u * u * u * x + 3 * t * u * u * y + 3 * t * t * u * z + t * t * t * q,
        u * u * (y - x) + 2 * u * t * (z - y) + t * t * (q - z),
      ]
    }
    let t = 0
    for (const end of [...roots, 1]) {
      const dt = end - t
      if (dt < 1e-9) return
      const [x, u] = at(t, 0),
        [y, v] = at(t, 1),
        [X, U] = at(end, 0),
        [Y, V] = at(end, 1)
      nodes.push([...(previous || [0, 0]), x, y, x + u * dt, y + v * dt])
      previous = [X - U * dt, Y - V * dt]
      t = end
    }
  }
  nodes[0][0] = previous[0]
  nodes[0][1] = previous[1]
  return nodes
}

// De Casteljau split. Keep the handles on both sides for trimming
// adjoining edges without changing the curvature away from the join.
export function splitEdge(a, b, t) {
  const [, , x, y, i, j] = a,
    [c, h, p, q] = b
  const z = 1 - t
  if (x === i && y === j && c === p && h === q)
    return { x: x + t * (p - x), y: y + t * (q - y), dx: p - x, dy: q - y, line: true }
  const ex = z * x + t * i,
    ey = z * y + t * j,
    hx = z * i + t * c,
    hy = z * j + t * h,
    kx = z * c + t * p,
    ky = z * h + t * q
  const ax = z * ex + t * hx,
    ay = z * ey + t * hy,
    bx = z * hx + t * kx,
    by = z * hy + t * ky
  return {
    x: z * ax + t * bx,
    y: z * ay + t * by,
    dx: 3 * (bx - ax),
    dy: 3 * (by - ay),
    ex,
    ey,
    kx,
    ky,
    ax,
    ay,
    bx,
    by,
  }
}

// On the short side of a join, a tangent intersection gives the wrong
// endpoints even when just one edge is curved. Intersect the cubics in
// their parameter spaces. Fall back to clipping for a fold or a lost side.
function trim(left, right) {
  const n = left.length,
    u = left[n - 2],
    v = left[n - 1],
    r = right[0],
    s = right[1]
  let ta = 1,
    tb = 0
  for (let i = 0; i < 12; i++) {
    const a = splitEdge(u, v, ta),
      b = splitEdge(r, s, tb)
    const dx = b.x - a.x,
      dy = b.y - a.y
    if (Math.hypot(dx, dy) < 1e-9) {
      if (!(ta > 0 && ta <= 1 && tb >= 0 && tb < 1)) return false
      const { x, y } = a
      if (!a.line) {
        u[4] = a.ex
        u[5] = a.ey
      }
      if (!b.line) {
        s[0] = b.kx
        s[1] = b.ky
      }
      left[n - 1] = right[0] = [
        a.line ? x : a.ax,
        a.line ? y : a.ay,
        x,
        y,
        b.line ? x : b.bx,
        b.line ? y : b.by,
      ]
      return true
    }
    const det = a.dx * b.dy - b.dx * a.dy
    if (Math.abs(det) < 1e-12) return false
    ta += (dx * b.dy - dy * b.dx) / det
    tb += (dx * a.dy - dy * a.dx) / det
    if (ta <= 0 && tb >= 0 && tb < 1) return 'previous'
    if (tb >= 1 && ta > 0 && ta <= 1) return 'next'
    if (!(ta > 0 && ta <= 1.01 && tb >= -0.01 && tb < 1)) return false
  }
  return false
}

function parallel(start, end, distance) {
  const [, , x, y, h, k] = start,
    [g, w, t, u] = end
  const l = Math.hypot(h - x, k - y),
    r = Math.hypot(t - g, u - w),
    line = Math.hypot(t - x, u - y)
  if (line < 1e-6 || (l === 0) !== (r === 0)) return
  const a = { x, y, dx: l ? (h - x) / l : (t - x) / line, dy: l ? (k - y) / l : (u - y) / line }
  const b = { x: t, y: u, dx: r ? (t - g) / r : (t - x) / line, dy: r ? (u - w) / r : (u - y) / line }
  const nodes = []
  // Turns beyond 90 degrees need two fits. Retain the sign of the
  // unnormalized dot product, even for nearly perpendicular handles.
  if ((h - x) * (t - g) + (k - y) * (u - w) < 0) {
    const m = {
      x: (x + 3 * h + 3 * g + t) / 8,
      y: (y + 3 * k + 3 * w + u) / 8,
      dx: (t - x + g - h) / 4,
      dy: (u - y + w - k) / 4,
    }
    const s = Math.hypot(m.dx, m.dy)
    if (s < 1e-7) return
    m.dx /= s
    m.dy /= s
    if (
      !appendOffset(nodes, a, m, l / 2, s / 2, distance) ||
      !appendOffset(nodes, m, b, s / 2, r / 2, distance)
    )
      return
  } else if (!appendOffset(nodes, a, b, l, r, distance)) return
  return { nodes, a, b }
}

function continuous(b, a) {
  return b.dx * a.dx + b.dy * a.dy > 0 && Math.abs(b.dx * a.dy - b.dy * a.dx) < 1e-4
}

// A vertical extremum can be closer to a corner than the stroke width.
// Treat adjoining smooth curves as one chain. The intersection may lie
// beyond the first or last temporary split on either chain.
function chains(edges) {
  const start = edges.findIndex((edge, i) => !continuous(edges.at(i - 1).b, edge.a))
  if (start < 0) return edges
  const result = []
  for (let k = 0; k < edges.length; k++) {
    const edge = edges[(start + k) % edges.length],
      prev = result.at(-1)
    if (prev && continuous(prev.b, edge.a)) {
      const left = prev.nodes.pop(),
        right = edge.nodes[0]
      prev.nodes.push([left[0], left[1], ...right.slice(2)], ...edge.nodes.slice(1))
      prev.b = edge.b
    } else result.push(edge)
  }
  return result
}

function trimJoin(left, right) {
  for (let step = 0; step < 8; step++) {
    const result = trim(left, right)
    if (result === true) return true
    if (result === 'next' && right.length > 2) right.shift()
    else if (result === 'previous' && left.length > 2) left.pop()
    else return false
  }
  return false
}

function offset(path, d, stroke) {
  const segments = path.map((p, i) => parallel(p, path[(i + 1) % path.length], d))
  if (!segments.every(Boolean)) return
  const edges = chains(segments)
  if (edges.length < 2) return
  for (let i = 0; i < edges.length; i++) {
    const prev = edges.at(i - 1),
      edge = edges[i],
      b = prev.b,
      a = edge.a
    const turn = b.dx * a.dy - b.dy * a.dx,
      dot = b.dx * a.dx + b.dy * a.dy
    if (continuous(b, a)) continue
    if (1 + dot < 1e-7) return
    if (d * turn > 0) {
      if (!trimJoin(prev.nodes, edge.nodes)) return
    } else {
      const join = stroke.lineJoinType || 'miter'
      if (join === 'round') return
      edge.corner = []
      if (join === 'miter' && 2 <= (1 + dot) * (stroke.miterLimit ?? 100) ** 2) {
        const x = a.x - (d * (a.dy + b.dy)) / (1 + dot),
          y = a.y + (d * (a.dx + b.dx)) / (1 + dot)
        edge.corner.push([x, y, x, y, x, y])
      }
    }
  }
  const result = []
  for (let i = 0; i < edges.length; i++) {
    const { nodes, corner } = edges[i],
      left = edges.at(i - 1).nodes.at(-1),
      right = nodes[0]
    if (corner) result.push(left, ...corner, right)
    else result.push([left[0], left[1], right[2], right[3], right[4], right[5]])
    result.push(...nodes.slice(1, -1))
  }
  return result
}

function signedArea(nodes) {
  let area = 0
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i],
      b = nodes[(i + 1) % nodes.length]
    area += a[2] * b[3] - a[3] * b[2]
  }
  return area
}

function trace(paths, rings, s, width) {
  const inside = s.lineAlignment === 'inside'
  const result = [],
    used = new Set()
  for (const ring of rings) {
    const component = ring.points[0]?.component
    // Intersecting paths can exchange segments. Never offset a complete
    // original path when only a fragment of it is on the filled boundary.
    if (
      component == null ||
      used.has(component) ||
      ring.points.some((p) => p.component !== component || p.cut)
    )
      return
    used.add(component)
    const nodes = splitVertical(paths[component])
    if (!nodes) return
    const area = signedArea(nodes)
    if (Math.abs(area) < 1e-6) return
    const base = (area < 0) === ring.hole ? nodes : reverse(nodes)
    const edge = offset(base, inside ? width : -width, s)
    if (!edge || !(signedArea(base) * signedArea(edge) > 0)) return
    const a = inside ? base : edge,
      b = inside ? edge : base
    const knot = (points) => ({ points })
    result.push(
      { knots: a.map(knot), operation: 'combine', fillRule: 'non-zero' },
      { knots: reverse(b).map(knot), fillRule: 'non-zero' },
    )
  }
  return result
}

function tilted({ points: [a, b, x, y, u, v] }) {
  return (a !== x && b !== y) || (u !== x && v !== y)
}

const traced = new WeakMap()
export function curvedStroke(layer, doc) {
  const s = layer.vectorStroke,
    mask = layer.vectorMask,
    paths = mask?.paths
  if (
    !s?.strokeEnabled ||
    s.lineDashSet?.length ||
    !['inside', 'outside'].includes(s.lineAlignment) ||
    !paths?.length ||
    mask.disable ||
    mask.invert ||
    layer.mask?.vectorMaskFeather ||
    (layer.mask?.vectorMaskDensity ?? 1) !== 1 ||
    paths.length > 32 ||
    paths.some((p) => p.open || p.knots.length < 3 || p.knots.length > 128) ||
    !paths.some((p) => p.knots.some(tilted))
  )
    return
  const width = unitPixels(s.lineWidth, doc)
  if (!(width > 0 && Number.isFinite(width))) return
  const rings = strokeBoundaries(paths, false)
  if (!rings || rings.length !== paths.length) return
  // The boundary cache validates every editable knot, including in-place
  // edits. Reuse its result across rendering tiles, keeping no layer data.
  const key = [width, s.lineAlignment, s.lineJoinType, s.miterLimit].join('/')
  const cached = traced.get(rings)
  if (cached?.key === key) return cached.border
  const border = trace(paths, rings, s, width)
  traced.set(rings, { key, border })
  return border
}
