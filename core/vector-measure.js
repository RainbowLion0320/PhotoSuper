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

// The distance used for laying out sided dashes is independent of the
// tolerance for resolving a boundary. For a cubic, the chord error bound
// is 3/4 of its largest second difference divided by the squared count.
// A limit of one part in 4096 of the dominant axis gives 65 or 66 chords
// on a quarter ellipse. Keep single precision in the accumulated length,
// including the order of traversal, as on the native layer rasters.
const tables = new WeakMap()
function cumulative(curve, reverse) {
  const [a, b, c, d, e, f] = curve
  const span = Math.max(Math.abs(a + c + e), Math.abs(b + d + f))
  const bend = Math.max(Math.hypot(c - a, d - b), Math.hypot(e - c, f - d))
  if (!(span > 1e-8 && bend > 0)) return
  const n = Math.max(2, Math.min(256, Math.ceil(96 * Math.sqrt(bend / span))))
  const lengths = new Float32Array(n + 1)
  const u = a - 2 * c + e,
    v = b - 2 * d + f
  const dx = reverse ? e : a,
    dy = reverse ? f : b
  let x = 0,
    y = 0
  for (let i = 1; i <= n; i++) {
    const t = i / n
    const p = t * (3 * dx + t * (3 * (c - dx) + u * t))
    const q = t * (3 * dy + t * (3 * (d - dy) + v * t))
    lengths[i] = lengths[i - 1] + Math.fround(Math.hypot(p - x, q - y))
    x = p
    y = q
  }
  if (Number.isFinite(lengths[n]) && lengths[n] > 0) return lengths
}

function arcPosition(lengths, t) {
  const u = t * (lengths.length - 1)
  const i = Math.min(lengths.length - 2, Math.floor(u))
  return lengths[i] + (u - i) * (lengths[i + 1] - lengths[i])
}

export function sidedMeasure(from, to) {
  const curve = from.curve || to.curve
  if (!curve || (from.curve && to.curve && from.curve !== to.curve)) return
  const p = from.curve ? from.t : to.t > 0.5 ? 1 : 0
  const q = to.curve ? to.t : from.t > 0.5 ? 1 : 0
  const reverse = p > q
  let cache = tables.get(curve)
  if (!cache) {
    cache = {}
    tables.set(curve, cache)
  }
  const key = reverse ? 'back' : 'front'
  if (!(key in cache)) cache[key] = cumulative(curve, reverse)
  const lengths = cache[key]
  if (!lengths) return
  const start = reverse ? 1 - p : p
  const span = Math.abs(q - p)
  const left = arcPosition(lengths, start)
  const size = arcPosition(lengths, start + span) - left
  if (!(size > 1e-8)) return
  return {
    size,
    fraction(f) {
      if (!(f > 0 && f < 1)) return f
      const target = left + size * f
      let low = 0,
        high = lengths.length - 1
      while (low + 1 < high) {
        const mid = (low + high) >>> 1
        if (lengths[mid] > target) high = mid
        else low = mid
      }
      const unit = lengths[high] - lengths[low]
      if (!unit) return f
      const t = (low + (target - lengths[low]) / unit) / (lengths.length - 1)
      return Math.min(1, Math.max(0, (t - start) / span))
    },
  }
}
