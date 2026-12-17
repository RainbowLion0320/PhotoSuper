// In Photoshop's Smooth interpolation the midpoint is an extra knot,
// not a remapping of the input to the ordinary gradient curve. A
// nonuniform Catmull-Rom spline passes through all of these knots in
// (location, color) space. Parameter steps are fifth roots of the
// distances in each (4096-unit location, channel value) plane.
function handle(prev, base, next) {
  const vectors = base.slice(1).map((v, k) => {
    const a = base[0] - prev[0],
      b = next[0] - base[0]
    const da = v - prev[k + 1],
      db = next[k + 1] - v
    const ratio = (Math.hypot(4096 * a, da) / Math.hypot(4096 * b, db)) ** 0.2
    if (!ratio) return [base[0], v]
    return [
      base[0] + (a / ratio + b * ratio) / (3 * (1 + ratio)),
      v + (da / ratio + db * ratio) / (3 * (1 + ratio)),
    ]
  })
  return vectors
}

function cubic(a, b, c, d, t) {
  const u = 1 - t
  return (a * u + 3 * b * t) * u * u + (3 * c * u + d * t) * t * t
}

function segment(prev, a, d, next) {
  if (!prev) prev = [-d[0] * 0.5, ...a.slice(1)]
  if (!next) next = [d[0] + (d[0] - a[0]) * 0.5, ...d.slice(1)]
  const b = handle(prev, a, d),
    c = handle(next, d, a)
  // Each span is traced with two uniform parameter steps per table
  // interval. In dense clusters x can turn back on itself. The scan
  // uses the first crossing, walking forward without sorting the trace.
  const steps = 2 * 4096 * (d[0] - a[0])
  const samplers = b.map(([bx, by], j) => {
    const [cx, cy] = c[j],
      first = a[j + 1],
      last = d[j + 1]
    const lo = Math.min(first, last),
      hi = Math.max(first, last)
    let x0 = a[0],
      x1 = x0,
      y0 = first,
      y1 = first,
      i = 0
    return (x) => {
      while (x1 < x && i < steps) {
        x0 = x1
        y0 = y1
        const t = ++i / steps
        x1 = cubic(a[0], bx, cx, d[0], t)
        y1 = cubic(first, by, cy, last, t)
      }
      const v = x0 === x1 ? y1 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
      return Math.max(lo, Math.min(hi, v))
    }
  })
  return (x) => samplers.map((s) => s(x))
}
export function smoothRamp(stops, values) {
  const knots = []
  for (let i = 0; i < stops.length; i++) {
    const x = stops[i].location
    if (i) {
      const start = stops[i - 1].location
      const mid = stops[i].midpoint
      const knot = Math.round((start + (x - start) * mid) * 4096) / 4096
      knots.push([knot, ...values[i].map((v, k) => (v + values[i - 1][k]) * 0.5)])
    }
    knots.push([x, ...values[i]])
  }
  const pieces = knots.map((a, i) =>
    i + 1 === knots.length || a[0] === knots[i + 1][0]
      ? null
      : segment(knots[i - 1], a, knots[i + 1], knots[i + 2]),
  )
  // Tables are built in ascending order.
  let j = 0
  return (t) => {
    if (t < knots[0][0]) return values[0]
    while (j + 1 < knots.length && knots[j + 1][0] <= t) j++
    return pieces[j] ? pieces[j](t) : values.at(-1)
  }
}
