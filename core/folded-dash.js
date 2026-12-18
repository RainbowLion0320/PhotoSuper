// The parallel of a round corner can collapse or reverse direction.
// Split the curve at those cusps before deciding whether to keep an
// offset. Dropping every folded strip can erase the beginning of a dash.

const roots = new WeakMap()
export function cuspTimes(curve, radius) {
  const cache = roots.get(curve)
  if (cache?.radius === radius) return cache.times
  // A parallel turns around where its width equals the local radius of
  // curvature. Use the actual cubic, including the small curvature changes
  // within a nominally circular quarter turn. Only convex quarters reach here.
  const [a, b, c, d, e, f] = curve
  function sign(t) {
    const u = 1 - t,
      x = a * u * u + 2 * c * t * u + e * t * t,
      y = b * u * u + 2 * d * t * u + f * t * t
    const dx = (c - a) * u + (e - c) * t,
      dy = (d - b) * u + (f - d) * t
    return 3 * Math.hypot(x, y) ** 3 < 2 * radius * Math.abs(x * dy - y * dx)
  }
  const times = []
  let prev = sign(0)
  for (let i = 1; i <= 64; i++) {
    let hi = i / 64
    const hit = sign(hi)
    if (hit === prev) continue
    let lo = (i - 1) / 64
    for (let j = 0; j < 32; j++) {
      const t = (lo + hi) / 2
      if (sign(t) === prev) lo = t
      else hi = t
    }
    times.push((lo + hi) / 2)
    prev = hit
  }
  roots.set(curve, { radius, times })
  return times
}

export function cuspPoint(start, curve, t, direction) {
  const [a, b, c, d, e, f] = curve
  const u = 1 - t
  const vx = a * u * u + 2 * c * t * u + e * t * t,
    vy = b * u * u + 2 * d * t * u + f * t * t
  const speed = Math.hypot(vx, vy)
  const v = start.t,
    q = t * t + t * v + v * v
  function delta(a, c, e) {
    return (t - v) * (3 * a + 3 * (c - a) * (t + v) + (a - 2 * c + e) * q)
  }
  return {
    x: start.x + delta(a, c, e),
    y: start.y + delta(b, d, f),
    dx: (direction * vx) / speed,
    dy: (direction * vy) / speed,
    t,
    speed,
  }
}
