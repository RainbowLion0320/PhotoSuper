// Resolve the boundary of a compound shape before creating a sided
// stroke. Each retained piece has paint on its right in screen space.
// Coordinates here are a drawing copy. Editable Béziers stay untouched.
import { tracePath } from './planes.js'
const fuzz = 1e-7
const cross = (x, y, u, v) => x * v - y * u
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y)
const same = (a, b) => Math.abs(a.x - b.x) < fuzz && Math.abs(a.y - b.y) < fuzz
const key = (p) => Math.round(p.x / fuzz) + ',' + Math.round(p.y / fuzz)
function flattenPath(path, component) {
  const points = []
  let bad = false
  const add = (x, y, curve, t) => {
    if (!Number.isFinite(x + y)) {
      bad = true
      return
    }
    const p = curve ? { x, y, curve, t, component } : { x, y, component }
    if (!points.length || !same(points.at(-1), p)) points.push(p)
    // After an 8.24 path round trip a root can land a fraction of an
    // ulp short of the anchor. Keep the shared knot, or the following
    // edge would belong to the previous cubic and reverse its tangent.
    else if (!curve) points[points.length - 1] = p
  }
  tracePath(
    {
      moveTo: add,
      lineTo: add,
      curvePoint: add,
      closePath() {},
      bezierCurveTo() {
        bad = true
      },
    },
    path,
    true,
  )
  if (bad) return null
  if (points.length > 1 && same(points[0], points.at(-1))) points.pop()
  return points
}
function cut(e, t) {
  if (t > fuzz && t < 1 - fuzz) e.cuts.push(t)
}
function divide(a, b) {
  const x = b.p.x - a.p.x,
    y = b.p.y - a.p.y
  const d = cross(a.dx, a.dy, b.dx, b.dy)
  if (Math.abs(d) > 1e-11) {
    const t = cross(x, y, b.dx, b.dy) / d,
      u = cross(x, y, a.dx, a.dy) / d
    if (t >= -fuzz && t <= 1 + fuzz && u >= -fuzz && u <= 1 + fuzz) {
      cut(a, t)
      cut(b, u)
    }
    return
  }
  // Collinear portions can coincide partially. Split both at the overlap.
  if (Math.abs(cross(x, y, a.dx, a.dy)) > fuzz * a.length) return
  const dim = Math.abs(a.dx) > Math.abs(a.dy) ? 'x' : 'y'
  const len = a.q[dim] - a.p[dim],
    wid = b.q[dim] - b.p[dim]
  if (!len || !wid) return
  cut(a, (b.p[dim] - a.p[dim]) / len)
  cut(a, (b.q[dim] - a.p[dim]) / len)
  cut(b, (a.p[dim] - b.p[dim]) / wid)
  cut(b, (a.q[dim] - b.p[dim]) / wid)
}
function contains(groups, x, y) {
  let prior = false
  for (const g of groups) {
    let winding = 0
    for (const e of g.edges) {
      if (e.p.y > y === e.q.y > y) continue
      if (e.p.x + ((y - e.p.y) * e.dx) / e.dy > x) winding += e.dy > 0 ? 1 : -1
    }
    const hit = g.even ? !!(winding % 2) : !!winding
    prior =
      g.op === 'subtract'
        ? prior && !hit
        : g.op === 'intersect'
          ? prior && hit
          : g.op === 'exclude'
            ? prior !== hit
            : prior || hit
  }
  return prior
}
const at = (e, t) =>
  t === 0 ? e.p : t === 1 ? e.q : { x: e.p.x + e.dx * t, y: e.p.y + e.dy * t, cut: true }
function pieces(edges, groups) {
  const out = new Map()
  let cost = 0
  for (const e of edges) {
    const list = e.cuts.sort((a, b) => a - b)
    for (let i = 1; i < list.length; i++) {
      const t = list[i - 1],
        u = list[i]
      if (u - t < fuzz) continue
      cost += edges.length
      if (cost > 18e6) return
      const midpoint = at(e, (t + u) * 0.5)
      const f = Math.min(1e-5 / e.length, (u - t) / 16)
      const dx = e.dy * f,
        dy = -e.dx * f
      const left = contains(groups, midpoint.x + dx, midpoint.y + dy)
      const right = contains(groups, midpoint.x - dx, midpoint.y - dy)
      if (left === right) continue
      const p = at(e, left ? u : t),
        q = at(e, left ? t : u)
      const start = key(p),
        end = key(q)
      if (start === end) continue
      out.set(start + ';' + end, { p, q, start, end, used: false, dx: q.x - p.x, dy: q.y - p.y })
    }
  }
  return [...out.values()]
}
function stitch(edges) {
  const starts = new Map()
  for (const e of edges) {
    if (!starts.has(e.start)) starts.set(e.start, [])
    starts.get(e.start).push(e)
  }
  const contours = []
  for (const first of edges) {
    if (first.used) continue
    const ring = []
    let e = first
    for (;;) {
      e.used = true
      ring.push(e.p)
      if (e.end === first.start) break
      let best = -Infinity,
        next
      for (const q of starts.get(e.end) || []) {
        if (q.used) continue
        const angle = Math.atan2(cross(e.dx, e.dy, q.dx, q.dy), e.dx * q.dx + e.dy * q.dy)
        if (angle > best) {
          best = angle
          next = q
        }
      }
      if (!next) return
      e = next
    }
    if (ring.length >= 3) contours.push(ring)
  }
  return contours
}
function resolve(paths) {
  let segments = 0
  const rings = [],
    groups = [],
    edges = []
  for (const [component, path] of paths.entries()) {
    const points = flattenPath(path, component)
    if (!points) return
    segments += points.length
    if (segments > 50000) return
    if (!groups.length || path.operation != null)
      groups.push({ op: path.operation, even: path.fillRule === 'even-odd', edges: [] })
    if (points.length < 3) continue
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity
    for (const p of points) {
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
    }
    rings.push({ points, minX, maxX, minY, maxY, group: groups.at(-1) })
  }
  if (rings.length === 1 && ['intersect', 'subtract'].includes(groups[0].op)) return []
  // Nonintersecting components retain their own outlines, including an
  // abutting boundary between two shapes merely touching at their edges.
  const independent =
    groups.every((g) => !g.op || g.op === 'combine') &&
    rings.length < 1000 &&
    rings.every((a, i) =>
      rings.every(
        (b, j) => j >= i || a.maxX <= b.minX || b.maxX <= a.minX || a.maxY <= b.minY || b.maxY <= a.minY,
      ),
    )
  for (const r of rings) {
    for (let i = 0; i < r.points.length; i++) {
      const p = r.points[i],
        q = r.points[(i + 1) % r.points.length]
      const e = {
        p,
        q,
        ring: r,
        dx: q.x - p.x,
        dy: q.y - p.y,
        length: distance(p, q),
        lo: Math.min(p.x, q.x),
        hi: Math.max(p.x, q.x),
        cuts: [0, 1],
      }
      if (e.length <= fuzz) continue
      edges.push(e)
      r.group.edges.push(e)
    }
  }
  if (!independent && edges.length > 4200) return
  const byX = edges.slice().sort((a, b) => a.lo - b.lo)
  let intersections = 0,
    visits = 0
  for (let i = 0; i < byX.length; i++) {
    const e = byX[i]
    const lo = Math.min(e.p.y, e.q.y),
      hi = Math.max(e.p.y, e.q.y)
    for (let j = i + 1; j < byX.length && byX[j].lo <= e.hi + fuzz; j++) {
      if (++visits > 4e6) return
      const other = byX[j]
      if (Math.min(other.p.y, other.q.y) > hi + fuzz || Math.max(other.p.y, other.q.y) < lo - fuzz) continue
      if (independent && rings.length > 1 && e.ring !== other.ring) continue
      const before = e.cuts.length + other.cuts.length
      divide(e, other)
      intersections += e.cuts.length + other.cuts.length - before
      if (intersections > 65536) return
    }
  }
  if (independent && !intersections)
    return rings.map(({ points }) => {
      let area = 0
      for (let i = 0, j = points.length - 1; i < points.length; j = i++)
        area += cross(points[j].x, points[j].y, points[i].x, points[i].y)
      return area < 0 ? points.reverse() : points
    })
  const result = pieces(edges, groups)
  return result && stitch(result)
}
function startPoint(points, center) {
  let area = 0,
    top = Infinity,
    bottom = -Infinity,
    right = -Infinity
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i],
      b = points[j]
    area += cross(b.x, b.y, a.x, a.y)
    bottom = Math.max(bottom, a.y)
    top = Math.min(top, a.y)
    right = Math.max(right, a.x)
  }
  const hole = area < 0
  let start = -1
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    if (Math.abs(p.y - (!center && hole ? top : bottom)) > fuzz) continue
    if (start < 0 || (center || hole ? p.x < points[start].x : p.x > points[start].x)) start = i
  }
  return { points: points.slice(start).concat(points.slice(0, start)), bottom, right, hole }
}
function boundaries(paths, center) {
  const rings = resolve(paths)
  if (!rings) return null
  return rings.map((pts) => startPoint(pts, center)).sort((a, b) => b.bottom - a.bottom || b.right - a.right)
}

// Tile rendering visits the same outline many times. Knot arrays can be
// edited in place, so path identity alone is not a cache key. Retain only
// the most recent resolution per first contour, with no reference to its
// document, canvas, or undo history.
const resolved = new WeakMap()
export function strokeBoundaries(paths, center) {
  if (!paths.length || paths.some((p) => p.open)) return paths
  if (center && paths.length === 1 && !['subtract', 'intersect'].includes(paths[0].operation)) return paths
  const first = paths[0]
  const memo = resolved.get(first)
  let index = 0
  let same = !!memo && memo.center === center
  if (same) {
    for (const p of paths) {
      if (
        p.operation !== memo.key[index++] ||
        p.fillRule !== memo.key[index++] ||
        p.knots.length !== memo.key[index++]
      ) {
        same = false
        break
      }
      for (const k of p.knots) {
        for (let i = 0; i < 6; i++)
          if (k.points[i] !== memo.key[index++]) {
            same = false
            break
          }
        if (!same) break
      }
      if (!same) break
    }
    if (same && index === memo.key.length) return memo.rings
  }
  const rings = boundaries(paths, center)
  if (rings && paths.length <= 2048) {
    const key = []
    for (const p of paths) {
      key.push(p.operation, p.fillRule, p.knots.length)
      for (const k of p.knots) for (let i = 0; i < 6; i++) key.push(k.points[i])
    }
    resolved.set(first, { center, key, rings })
  }
  return rings
}
