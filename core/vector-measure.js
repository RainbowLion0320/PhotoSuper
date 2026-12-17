// Centered dashes are laid out on the original cubic. Subdividing it into
// visually flat chords first changes the phase for every subsequent dash.
// The working metric below is calibrated against native PS layer channels.
const intervals = 16

function extrema(out, a, b, c) {
  // Solve the derivative without subtracting nearly equal roots.
  const start = b - a,
    delta = c - b - start
  const disc = start * start - delta * a
  if (disc <= 0) return
  const k = -start - (start >= 0 ? 1 : -1) * Math.sqrt(disc)
  const u = k / delta,
    v = a / k
  if (u > 0 && u < 1) out.push(u)
  if (v > 0 && v < 1) out.push(v)
}

export function traceDashCurve(lineTo, x, y, a, b, c, d, u, v, limit = 256) {
  if (!Number.isFinite(x + y + a + b + c + d + u + v)) return null
  const x0 = a - x,
    x1 = c - a,
    x2 = u - c
  const y0 = b - y,
    y1 = d - b,
    y2 = v - d
  const stops = [0, 1]
  extrema(stops, x0, x1, x2)
  extrema(stops, y0, y1, y2)
  stops.sort((a, b) => a - b)
  const curvature = Math.max(Math.hypot(x1 - x0, y1 - y0), Math.hypot(x2 - x1, y2 - y1))
  const count = Math.min(limit, Math.max(16, Math.ceil(Math.sqrt(100 * curvature))))
  const speed = new Float64Array(intervals + 1),
    distance = new Float64Array(intervals + 1)
  let total = 0
  for (let j = 1; j < stops.length; j++) {
    const start = stops[j - 1],
      end = stops[j],
      span = end - start
    if (span <= 0) continue
    // Integrate the speed on each monotone piece independently. Its
    // cumulative length is separate from the tessellation tolerance.
    const h = span / intervals
    for (let i = 0; i <= intervals; i++) {
      const t = start + i * h,
        s = 1 - t
      const dx = s * s * x0 + 2 * s * t * x1 + t * t * x2
      const dy = s * s * y0 + 2 * s * t * y1 + t * t * y2
      speed[i] = 3 * Math.hypot(dx, dy)
      if (i) distance[i] = distance[i - 1] + h * 0.5 * (speed[i - 1] + speed[i])
    }
    if (!Number.isFinite(distance[intervals])) return null
    const n = Math.max(2, Math.ceil(count * span))
    let prev = 0
    for (let i = 1; i <= n; i++) {
      // Denser near stationary points to retain the cap direction.
      const fraction = (1 - Math.cos((Math.PI * i) / n)) / 2
      const t = i === n ? end : start + fraction * span,
        s = 1 - t
      const p = s * s * s,
        q = 3 * t * s * s,
        r = 3 * t * t * s,
        w = t * t * t
      const pos = fraction * intervals
      const k = Math.min(intervals - 1, Math.floor(pos)),
        z = pos - k
      const length =
        i === n ? distance[intervals] : distance[k] + h * z * (speed[k] + z * (speed[k + 1] - speed[k]) * 0.5)
      if (
        lineTo(p * x + q * a + r * c + w * u, p * y + q * b + r * d + w * v, length - prev, t < 1) === false
      )
        return null
      prev = length
    }
    total += distance[intervals]
  }
  return total
}
