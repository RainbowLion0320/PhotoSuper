// In a sided dash pattern the fitted parallel of one segment may cut
// another mark (or its cap) before the next corner. Split the actual
// Béziers there before antialiasing. Doing the intersection only after
// converting both curves to chords changes which edge pixels are covered.
import { splitEdge } from './bezier-stroke.js'

function edge(a, b) {
  const minX = Math.min(a[2], a[4], b[0], b[2])
  const maxX = Math.max(a[2], a[4], b[0], b[2])
  const minY = Math.min(a[3], a[5], b[1], b[3])
  const maxY = Math.max(a[3], a[5], b[1], b[3])
  const at = (t) => splitEdge(a, b, t)
  const grid = [at(0)]
  // The chords only seed the solve. At a grazing contact or a fold the
  // final scan converter still resolves the winding of the full curve.
  if (!grid[0].line) for (let i = 1; i < 8; i++) grid.push(at(i / 8))
  grid.push(at(1))
  return { a, b, minX, maxX, minY, maxY, at, grid, cuts: [] }
}
const cross = (x, y, u, v) => x * v - y * u
function locate(a, b, s, t) {
  for (let i = 0; i < 10; i++) {
    const A = a.at(s),
      B = b.at(t)
    const dx = B.x - A.x,
      dy = B.y - A.y
    if (Math.hypot(dx, dy) < 1e-9) {
      if (s > 1e-7 && s < 1 - 1e-7) a.cuts.push(s)
      if (t > 1e-7 && t < 1 - 1e-7) b.cuts.push(t)
      return
    }
    const den = cross(A.dx, A.dy, B.dx, B.dy)
    if (Math.abs(den) < 1e-10) return
    s += cross(dx, dy, B.dx, B.dy) / den
    t += cross(dx, dy, A.dx, A.dy) / den
    if (!(s >= -1e-6 && s <= 1 + 1e-6 && t >= -1e-6 && t <= 1 + 1e-6)) return
  }
}
function intersect(a, b) {
  // A mark and its clip share the original rim. Superimposed curves
  // have no unique intersection. Never turn every seed into a knot.
  if (
    a.a[2] === b.a[2] &&
    a.a[3] === b.a[3] &&
    a.b[2] === b.b[2] &&
    a.b[3] === b.b[3] &&
    a.a[4] === b.a[4] &&
    a.a[5] === b.a[5] &&
    a.b[0] === b.b[0] &&
    a.b[1] === b.b[1]
  )
    return
  const u = a.grid,
    v = b.grid
  for (let i = 1; i < u.length; i++)
    for (let j = 1; j < v.length; j++) {
      const p = u[i - 1],
        q = u[i],
        m = v[j - 1],
        n = v[j]
      const x = q.x - p.x,
        y = q.y - p.y,
        f = n.x - m.x,
        g = n.y - m.y
      const den = cross(x, y, f, g)
      if (Math.abs(den) < 1e-9) continue
      const s = cross(m.x - p.x, m.y - p.y, f, g) / den
      const t = cross(m.x - p.x, m.y - p.y, x, y) / den
      if (s < -1e-6 || t < -1e-6 || s > 1 + 1e-6 || t > 1 + 1e-6) continue
      locate(a, b, (i - 1 + s) / (u.length - 1), (j - 1 + t) / (v.length - 1))
    }
}
function join(edges) {
  const nodes = []
  let handle
  for (const e of edges) {
    let p = 0,
      a = e.at(0)
    for (const t of e.cuts.sort((a, b) => a - b).concat(1)) {
      if (t - p <= 1e-7) continue
      const b = e.at(t),
        step = a.line ? 0 : (t - p) / 3
      nodes.push([...(handle || [0, 0]), a.x, a.y, a.x + step * a.dx, a.y + step * a.dy])
      handle = [b.x - step * b.dx, b.y - step * b.dy]
      p = t
      a = b
    }
  }
  nodes[0][0] = handle[0]
  nodes[0][1] = handle[1]
  return { fillRule: 'non-zero', knots: nodes.map((points) => ({ points })) }
}

export function splitDashOutlines(paths) {
  // Keep the worst case bounded on very fine dashes and hostile records.
  // The strip renderer handles paths outside these work limits.
  if (paths.reduce((n, p) => n + p.length, 0) > 1024) return
  const sets = paths.map((nodes) => nodes.map((a, i) => edge(a, nodes[(i + 1) % nodes.length])))
  let work = 0
  for (let i = 1; i < sets.length; i++) {
    for (const a of sets[i])
      for (let j = 0; j < i; j++)
        for (const b of sets[j]) {
          if (a.maxX < b.minX || a.maxY < b.minY || a.minX > b.maxX || a.minY > b.maxY) continue
          work += (a.grid.length - 1) * (b.grid.length - 1)
          if (work > 65536) return
          intersect(a, b)
        }
  }
  return sets.map(join)
}
