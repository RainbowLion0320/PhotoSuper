// Robust planar registration. Coordinates are local to the two surfaces,
// with x,y in the moving frame and u,v in the reference frame.
import { multiply3 } from './transform-plane.js'

export const minimumPairs = { reposition: 1, collage: 2, affine: 3, perspective: 4 }
export const identity = () => [1, 0, 0, 0, 1, 0, 0, 0, 1]

export function linearSolution(a, n) {
  const w = n + 1
  for (let i = 0; i < n; i++) {
    let pivot = i
    for (let j = i + 1; j < n; j++) if (Math.abs(a[j * w + i]) > Math.abs(a[pivot * w + i])) pivot = j
    if (Math.abs(a[pivot * w + i]) < 1e-10) return
    if (pivot !== i)
      for (let j = i; j <= n; j++) {
        const t = a[i * w + j]
        a[i * w + j] = a[pivot * w + j]
        a[pivot * w + j] = t
      }
    const div = a[i * w + i]
    for (let j = i + 1; j <= n; j++) a[i * w + j] /= div
    for (let k = 0; k < n; k++)
      if (k !== i) {
        const f = a[k * w + i]
        if (f) for (let j = i + 1; j <= n; j++) a[k * w + j] -= a[i * w + j] * f
      }
  }
  return Array.from({ length: n }, (_, i) => a[i * w + n])
}
function equation(a, n, row, weight) {
  for (let i = 0, p = 0; i < n; i++, p += n + 1) {
    const v = row[i] * weight
    if (v) for (let k = 0; k <= n; k++) a[p + k] += v * row[k]
  }
}

export function fitMatrix(points, model = 'perspective', weights = null) {
  if (points.length < minimumPairs[model]) return
  let x = 0,
    y = 0,
    u = 0,
    v = 0,
    total = 0
  for (let i = 0; i < points.length; i++) {
    const w = weights ? weights[i] : 1,
      p = points[i]
    x += p.x * w
    y += p.y * w
    u += p.u * w
    v += p.v * w
    total += w
  }
  if (total < 1e-8) return
  x /= total
  y /= total
  u /= total
  v /= total
  if (model === 'reposition') return [1, 0, u - x, 0, 1, v - y, 0, 0, 1]
  if (model === 'collage') {
    let a = 0,
      b = 0,
      q = 0
    for (let i = 0; i < points.length; i++) {
      const w = weights ? weights[i] : 1,
        p = points[i],
        X = p.x - x,
        Y = p.y - y,
        U = p.u - u,
        V = p.v - v
      a += w * (X * U + Y * V)
      b += w * (X * V - Y * U)
      q += w * (X * X + Y * Y)
    }
    if (q < 1e-7) return
    a /= q
    b /= q
    return [a, -b, u - a * x + b * y, b, a, v - b * x - a * y, 0, 0, 1]
  }
  let sum = 0,
    target = 0
  for (let i = 0; i < points.length; i++) {
    const w = weights ? weights[i] : 1,
      p = points[i]
    sum += w * ((p.x - x) ** 2 + (p.y - y) ** 2)
    target += w * ((p.u - u) ** 2 + (p.v - v) ** 2)
  }
  const s = Math.sqrt(sum / total),
    k = Math.sqrt(target / total)
  if (s < 0.01 || k < 0.01) return
  const flat = model === 'affine',
    n = flat ? 6 : 8
  const a = new Float64Array(n * (n + 1))
  for (let i = 0; i < points.length; i++) {
    const w = weights ? weights[i] : 1,
      p = points[i]
    const X = (p.x - x) / s,
      Y = (p.y - y) / s,
      U = (p.u - u) / k,
      V = (p.v - v) / k
    equation(a, n, flat ? [X, Y, 1, 0, 0, 0, U] : [X, Y, 1, 0, 0, 0, -X * U, -Y * U, U], w)
    equation(a, n, flat ? [0, 0, 0, X, Y, 1, V] : [0, 0, 0, X, Y, 1, -X * V, -Y * V, V], w)
  }
  const h = linearSolution(a, n)
  if (!h) return
  if (flat) h.push(0, 0)
  h.push(1)
  const m = multiply3(
    [k, 0, u, 0, k, v, 0, 0, 1],
    multiply3(h, [1 / s, 0, -x / s, 0, 1 / s, -y / s, 0, 0, 1]),
  )
  if (Math.abs(m[8]) < 1e-10) return
  return m.map((z) => z / m[8])
}

export function squaredError(m, { x, y, u, v }) {
  const z = m[6] * x + m[7] * y + m[8]
  const dx = (m[0] * x + m[1] * y + m[2]) / z - u,
    dy = (m[3] * x + m[4] * y + m[5]) / z - v
  return dx * dx + dy * dy
}
function determinant(m) {
  return (
    m[0] * (m[4] * m[8] - m[5] * m[7]) +
    m[1] * (m[5] * m[6] - m[3] * m[8]) +
    m[2] * (m[3] * m[7] - m[4] * m[6])
  )
}
export function validTransform(m, width, height) {
  if (!m || !m.every(Number.isFinite)) return false
  const z = m[8],
    x = m[6] * width,
    y = m[7] * height
  const low = Math.min(z, z + x, z + y, z + x + y),
    high = Math.max(z, z + x, z + y, z + x + y)
  if (low <= 0 || low * 24 < high) return false
  const scale = determinant(m) / ((low + high) * 0.5) ** 3
  return scale > 0.0125 && scale < 80
}
function rate(m, pairs, t) {
  let score = 0,
    count = 0
  const threshold = t * t
  for (let i = 0; i < pairs.length; i++) {
    const d = squaredError(m, pairs[i])
    if (d < threshold) {
      score += 1 - (0.72 * d) / threshold
      count++
    }
  }
  return { score, count }
}

// Iteratively reduce influence of near-outliers. Divide by the projective
// denominator so the residual measures pixels rather than homogeneous units.
export function refineMatrix(points, model, start, t, passes = 6) {
  let m = start
  const w = new Float64Array(points.length)
  for (let k = 0; k < passes; k++) {
    let active = 0
    for (let i = 0; i < points.length; i++) {
      const p = points[i],
        d = squaredError(m, p) / (t * t),
        z = m[6] * p.x + m[7] * p.y + m[8]
      if (d >= 1 || !(z > 0)) {
        w[i] = 0
        continue
      }
      active++
      w[i] = (p.weight ?? 1) / (z * z * (1 + 5 * d))
    }
    if (active <= minimumPairs[model]) break
    const next = fitMatrix(points, model, w)
    if (!next) break
    m = next
  }
  return m
}

function robust(pairs, model, frame, t, minimum) {
  const n = minimumPairs[model]
  if (pairs.length < minimum) return
  let seed = 0x1ca3901
  const random = () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) / 4294967296
  }
  const trials = [0, Math.min(pairs.length, 150), 180, 560, 1350]
  let bestScore = 0,
    best,
    rounds = trials[n]
  for (let k = 0; k < rounds; k++) {
    const sample = []
    if (n === 1) sample.push(pairs[k])
    else {
      // Progressive samples favour distinctive correspondences without
      // restricting the final trials to the top of the sorted list.
      const limit = k % 6 === 5 ? pairs.length : Math.min(pairs.length, Math.max(7, n + Math.floor(k * 0.33)))
      while (sample.length < n) {
        const item = pairs[Math.floor(random() * limit)]
        if (!sample.includes(item)) sample.push(item)
      }
    }
    const m = fitMatrix(sample, model)
    if (!validTransform(m, frame.width, frame.height)) continue
    const { score, count } = rate(m, pairs, t)
    if (score <= bestScore || count < minimum) continue
    bestScore = score
    best = m
    if (n > 1 && count > minimum) {
      const p = (count / pairs.length) ** n
      rounds = Math.min(rounds, Math.max(44, Math.ceil(Math.log(1e-5) / Math.log(1 - p))))
    }
  }
  if (!best) return
  const matrix = refineMatrix(pairs, model, best, t)
  if (!validTransform(matrix, frame.width, frame.height)) return
  const { score, count } = rate(matrix, pairs, t)
  if (count < minimum) return
  const points = pairs.filter((p) => squaredError(matrix, p) < t * t)
  const error = Math.sqrt(points.reduce((s, p) => s + squaredError(matrix, p), 0) / count)
  return { matrix, model, score, count, points, error }
}
export function pairFit(pairs, frame, model = 'auto', tolerance = 4) {
  const models = model === 'auto' ? ['reposition', 'collage', 'affine', 'perspective'] : [model]
  let best
  for (const kind of models) {
    const n = minimumPairs[kind]
    const result = robust(pairs, kind, frame, tolerance, [0, 3, 4, 5, 7][n])
    if (!result) continue
    const penalized = result.score - (n - 1) * 1.45
    if (best && penalized <= best.value * 1.013) continue
    best = { ...result, value: penalized }
    if (result.count >= pairs.length * 0.98 && result.error < tolerance * 0.12) break
  }
  return best
}
