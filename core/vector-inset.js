// Offset a dashed boundary only after it has been split at the dash ends.
// The inner edge can stop or reverse while the original cubic keeps going.
function angle([a, b, c, d, e, f], t) {
  const u = 1 - t
  const x = u * u * a + 2 * u * t * c + t * t * e,
    y = u * u * b + 2 * u * t * d + t * t * f
  return Math.hypot(x, y) > 1e-8 ? Math.atan2(y, x) : null
}

function insetLength(edge, curve, length, radius) {
  const { from, to, left, right } = edge
  const p = from.curve ? from.t : to.t > 0.5 ? 1 : 0
  const q = to.curve ? to.t : from.t > 0.5 ? 1 : 0
  const a = angle(curve, p + (q - p) * left),
    b = angle(curve, p + (q - p) * right)
  if (a === null || b === null) return length
  // The signed distance of a parallel curve is arc length minus
  // the turning angle times the offset. Preserve the sign at a cusp.
  return length - radius * Math.atan2(Math.sin(b - a), Math.cos(b - a))
}

function cut(coords, x, y, dx, dy, d, append) {
  const inside = [],
    outside = []
  for (let i = 0, j = coords.length - 2; i < coords.length; j = i, i += 2) {
    const a = coords[j],
      b = coords[j + 1],
      u = coords[i],
      v = coords[i + 1]
    const l = (a - x) * dx + (b - y) * dy - d,
      r = (u - x) * dx + (v - y) * dy - d
    if (l > 0 !== r > 0) {
      const t = l / (l - r),
        px = a + t * (u - a),
        py = b + t * (v - b)
      inside.push(px, py)
      outside.push(px, py)
    }
    const dst = r > 0 ? outside : inside
    dst.push(u, v)
  }
  if (outside.length >= 6) append(outside)
  return inside
}

// Clip only the folded part of this dash. A global knockout here would
// erase overlapping parts of the path and other dashes in the same loop.
function trim(run, index, step, cap, radius, append) {
  const p = run[index].s
  const x = (step === 1 ? p.x : p.u) - p.a / 2,
    y = (step === 1 ? p.y : p.v) - p.b / 2
  const n = cap === 'round' ? Math.max(8, Math.min(32, Math.ceil(Math.PI * Math.sqrt(radius * 2)))) : 1
  const size = radius * 0.5
  for (let i = index; run[i]?.fold; i += step) {
    const strip = run[i].s.strip
    let c = strip.coords
    strip.coords = []
    for (let j = 0; j < n && c.length >= 6; j++) {
      const a = Math.PI * ((j + 0.5) / n - 0.5)
      const u = step * Math.cos(a),
        v = step * Math.sin(a)
      c = cut(
        c,
        x,
        y,
        u * p.dx - v * p.dy,
        u * p.dy + v * p.dx,
        size * (n === 1 ? 1 : Math.cos(Math.PI / (2 * n))),
        append,
      )
    }
  }
}

export function insetDash(run, radius, cap, end, append) {
  // At a right-angle turn a very short outgoing edge can lie entirely
  // within the inset. Extending a second cap there paints a spurious
  // perpendicular bar. Keep the incoming cap clipped by the shape.
  if (
    run.length === 2 &&
    (cap === 'square' || cap === 'round') &&
    run.every((e) => !e.from.curve && !e.to.curve)
  ) {
    const a = run[0].s,
      b = run[1].s
    if (a.dx * b.dy - a.dy * b.dx > 1 - 1e-8 && Math.hypot(b.x - b.u, b.y - b.v) <= 0.1 + 1e-7) {
      b.strip.coords = []
      end(a, true)
      return
    }
  }
  let span,
    length = 0
  const spans = []
  for (let i = 0; i < run.length; i++) {
    const edge = run[i],
      { from, to, s } = edge
    const size = Math.hypot(s.x - s.u, s.y - s.v)
    length += size
    const curve = from.curve || to.curve
    if (!curve || (from.curve && to.curve && from.curve !== to.curve)) {
      span = null
      continue
    }
    const delta = insetLength(edge, curve, size, radius)
    const fold = delta < 0
    if (!span || span.curve !== curve || span.fold !== fold) {
      span = { curve, fold, first: i, last: i, total: 0, original: 0 }
      spans.push(span)
    }
    span.last = i
    span.total += delta
    span.original += size
  }
  let first = 0,
    last = run.length - 1
  // Very short marks may represent dots. Keep both of their caps.
  if (length > 0.2) {
    for (const span of spans) {
      // A nearly collapsed offset has no useful direction for a cap.
      const drop = Math.abs(span.total) < 0.1 && span.total < span.original * 0.85
      for (let i = span.first; i <= span.last; i++) {
        run[i].drop = drop
        run[i].fold = span.fold && !drop
      }
    }
    while (first <= last && run[first].drop) first++
    while (last >= first && run[last].drop) last--
    if (first > last) {
      first = 0
      last = run.length - 1
    } else for (const edge of run) if (edge.drop) edge.s.strip.coords = []
  }
  for (const start of [true, false]) {
    const i = start ? first : last
    if (run[i].fold && (cap === 'round' || cap === 'square'))
      trim(run, i, start ? 1 : -1, cap, radius, append)
    else end(run[i].s, start)
  }
}
