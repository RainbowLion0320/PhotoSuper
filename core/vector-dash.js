// A smooth inset dash has two curved edges. Its start and end come from
// the measured path, but its controls must follow the original tangents.
// Never bake the temporary outline into the editable vector mask.
import { appendCubic, appendOffset } from './offset-curve.js'
import { cuspTimes, cuspPoint } from './folded-dash.js'

export function dashEndpoint(edge, start, curve) {
  const { from, to, left, right, s } = edge
  const f = start ? left : right
  let x = start ? s.x : s.u
  let y = start ? s.y : s.v
  if (!curve) return { x, y, dx: s.dx, dy: s.dy, speed: 0, t: 0 }
  const p = from.curve ? from.t : to.t > 0.5 ? 1 : 0
  const q = to.curve ? to.t : from.t > 0.5 ? 1 : 0
  const t = p + (q - p) * f,
    u = 1 - t
  const [a, b, c, d, e, h] = curve
  const vx = u * u * a + 2 * u * t * c + t * t * e
  const vy = u * u * b + 2 * u * t * d + t * t * h
  const speed = Math.hypot(vx, vy)
  if (speed < 1e-8 || p === q) return
  // Exact difference between the cubic and its chord from p to q.
  const error = (t - p) * (t - q)
  x += error * (3 * (c - a) + (a - 2 * c + e) * (t + p + q))
  y += error * (3 * (d - b) + (b - 2 * d + h) * (t + p + q))
  const factor = Math.sign(q - p) / speed
  return { x, y, dx: vx * factor, dy: vy * factor, speed, t }
}

// A dash that leaves or reaches a smooth knot shares only part of its
// outside edge with the fill. A full quarter and an isolated slice between
// two cuts have different rasterization. Keep those as original cubics.
// Refine just the shoulder, leaving both cap tangents and the parallel
// inside edge intact. For a circular arc the chord error is approximately
// 3 * handle * turn / (8 * count²). Target about 1/96 px, with a hard cap.
function appendRim(chain, a, b, l, k) {
  const start = a.t === 0 || a.t === 1
  const end = b.t === 0 || b.t === 1
  if (start === end || !l || !k) return appendCubic(chain, a, b, l, k)
  const turn = Math.hypot(a.dx - b.dx, a.dy - b.dy)
  const count = Math.min(128, Math.ceil(6 * Math.sqrt(Math.max(l, k) * turn)))
  if (count < 2) return appendCubic(chain, a, b, l, k)
  let prev = a
  for (let i = 1; i < count; i++) {
    const t = i / count,
      u = 1 - t
    const s = t * t * (3 - 2 * t),
      r = 3 * u * u * t * l,
      q = 3 * u * t * t * k
    const p = {
      x: a.x + (b.x - a.x) * s + r * a.dx - q * b.dx,
      y: a.y + (b.y - a.y) * s + r * a.dy - q * b.dy,
      dx: 0, dy: 0,
    }
    if (!appendCubic(chain, prev, p, 0, 0)) return false
    prev = p
  }
  return appendCubic(chain, prev, b, 0, 0)
}

function inset(p, d) {
  return { ...p, x: p.x - p.dy * d, y: p.y + p.dx * d }
}

function extend(chain, part) {
  if (!chain.length) chain.push(part[0])
  else chain.at(-1).splice(4, 2, part[0][4], part[0][5])
  for (let i = 1; i < part.length; i++) chain.push(part[i])
}

// Build each continuous piece in traversal order. A reverse offset
// can overlap the other pieces with opposite winding, so its silhouette
// is a union, not a hole in an adjoining straight dash.
export function insetMark(run, radius, canFold) {
  const result = []
  const outer = [],
    inner = []
  let previous
  function close() {
    if (!outer.length) return
    for (let i = inner.length - 1; i >= 0; i--) {
      const [a, b, x, y, c, d] = inner[i]
      outer.push([c, d, x, y, a, b])
    }
    result.push({ folded: previous, knots: outer.map((points) => ({ points })) })
    outer.length = inner.length = 0
  }
  function part(a, b) {
    const A = inset(a, radius),
      B = inset(b, radius)
    const x = B.x - A.x,
      y = B.y - A.y
    // A collapsed inner curve consumes distance, but does not insert
    // another knot. The first fragment sets the cap and has a lower cutoff.
    const span = Math.abs(b.t - a.t)
    if (span && Math.hypot(x, y) < (outer.length ? 0.1 : 0.001)) return
    const fold = x * a.dx + y * a.dy < 0
    if (fold !== previous) close()
    previous = fold
    const l = span * a.speed,
      k = span * b.speed
    const outside = [],
      inside = []
    if (canFold) appendCubic(outside, a, b, l, k)
    else appendRim(outside, a, b, l, k)
    if (!appendOffset(inside, a, b, l, k, radius, fold)) {
      inside.length = 0
      appendCubic(inside, A, B, 0, 0)
    }
    extend(outer, outside)
    extend(inner, inside)
  }
  for (let i = 0; i < run.length; i++) {
    const first = run[i]
    const curve = first.from.curve || first.to.curve
    if (curve) while (i + 1 < run.length && (run[i + 1].from.curve || run[i + 1].to.curve) === curve) i++
    const a = dashEndpoint(first, true, curve),
      b = dashEndpoint(run[i], false, curve)
    if (!a || !b) return
    let start = a
    if (canFold && curve) {
      const cuts = cuspTimes(curve, radius)
      const direction = b.t > a.t ? 1 : -1
      for (const t of direction > 0 ? cuts : [...cuts].reverse()) {
        if (t <= Math.min(a.t, b.t) || t >= Math.max(a.t, b.t)) continue
        const q = cuspPoint(a, curve, t, direction)
        part(start, q)
        start = q
      }
    }
    part(start, b)
  }
  close()
  return result
}
