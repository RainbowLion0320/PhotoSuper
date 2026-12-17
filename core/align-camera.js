// A rotating camera maps each observed pixel to a unit bearing. Fit all
// rotations and, where possible, one shared angular field of view to the
// correspondences. A fixed reference removes the global rotation ambiguity.
import { check, number } from './surface.js'
import { identity, linearSolution } from './align-fit.js'
import { inverseMatrix } from './projective.js'
import { multiply3 } from './transform-plane.js'

const longest = (f) => Math.max(f.width, f.height)
const between = (x, l, h) => Math.max(l, Math.min(h, x))
const transpose = ([a, b, c, d, e, f, g, h, i]) => [a, d, g, b, e, h, c, f, i]
function turn(x, y, z) {
  const theta = Math.hypot(x, y, z)
  if (theta < 1e-12) return identity()
  const s = Math.sin(theta) / theta,
    t = (1 - Math.cos(theta)) / (theta * theta)
  return [
    1 - t * (y * y + z * z),
    x * y * t - z * s,
    x * z * t + y * s,
    y * x * t + z * s,
    1 - t * (x * x + z * z),
    y * z * t - x * s,
    z * x * t - y * s,
    z * y * t + x * s,
    1 - t * (x * x + y * y),
  ]
}
const shift = (x, y) => [1, 0, x, 0, 1, y, 0, 0, 1]
// With the principal points at the frame centers, the first two columns
// of K2^-1 H K1 are orthogonal and have equal norm for a pure rotation.
function focalHint(a, b, m, out) {
  const h = multiply3(shift(-b.width / 2, -b.height / 2), multiply3(m, shift(a.width / 2, a.height / 2)))
  const x = h[0],
    y = h[1],
    u = h[3],
    v = h[4],
    p = h[6],
    q = h[7]
  const f1 = (x * y + u * v) / (-p * q)
  const f2 = (x * x + u * u - y * y - v * v) / (q * q - p * p)
  function add(f) {
    const scale = Math.sqrt(f) / longest(b)
    if (scale > 0.2 && scale < 6) out.push(scale)
  }
  if (Math.abs(p * q) * longest(b) ** 2 > 0.001) add(f1)
  if (Math.abs(p * p - q * q) * longest(b) ** 2 > 0.001) add(f2)
}
export function focalGuess(g) {
  const list = []
  for (const e of g.edges) {
    const a = g.images[e.i],
      b = g.images[e.j]
    focalHint(a, b, e.matrix, list)
    focalHint(b, a, inverseMatrix(e.matrix), list)
  }
  list.sort((a, b) => a - b)
  return list.length ? list[list.length >> 1] : 1.3
}
function bearing(out, rot, x, y, f) {
  const s = 1 / Math.sqrt(x * x + y * y + f * f)
  for (let k = 0; k < 3; k++) {
    const d = (rot[k * 3] * x + rot[k * 3 + 1] * y + rot[k * 3 + 2] * f) * s
    out[k] = d
    out[k + 3] = f * s * (rot[k * 3 + 2] - f * s * d)
  }
}
const crosses = (a, k) => (k === 0 ? [0, a[2], -a[1]] : k === 1 ? [-a[2], 0, a[0]] : [a[1], -a[0], 0])
function observations(g, e) {
  const a = g.images[e.i],
    b = g.images[e.j]
  return {
    i: e.i,
    j: e.j,
    manual: e.manual,
    weight: Math.min(1, 90 / e.matches.length),
    pairs: e.matches.map((p) => [
      p.x - a.width / 2,
      p.y - a.height / 2,
      p.u - b.width / 2,
      p.v - b.height / 2,
      p.weight || 1,
    ]),
  }
}
function solve(g, rows, rotations, initial, free, anchor, changing, steps, coarse) {
  const indexes = new Map()
  free.forEach((node, i) => indexes.set(node, i * 3))
  const n = 3 * free.length + Number(changing),
    a = new Float64Array(6),
    b = new Float64Array(6)
  const J = new Float64Array(7),
    cols = new Int32Array(7)
  let ratio = initial
  for (let iter = 0; iter < steps; iter++) {
    const matrix = new Float64Array(n * (n + 1))
    const threshold = coarse ? 0.2 / (iter + 1) : Math.max(0.002, 0.035 / (1 + iter * iter * 0.4))
    for (const row of rows) {
      const { i, j, pairs } = row
      const fa = ratio * longest(g.images[i]),
        fb = ratio * longest(g.images[j])
      const ia = indexes.get(i),
        ib = indexes.get(j)
      let m = 0
      if (i !== anchor) for (let u = 0; u < 3; u++) cols[m++] = ia + u
      if (j !== anchor) for (let u = 0; u < 3; u++) cols[m++] = ib + u
      if (changing) cols[m++] = n - 1
      for (const [x, y, u, v, confidence] of pairs) {
        bearing(a, rotations[i], x, y, fa)
        bearing(b, rotations[j], u, v, fb)
        const norm = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
        const w = row.manual ? 10 : (row.weight * confidence) / Math.sqrt(1 + norm / (threshold * threshold))
        for (let k = 0; k < 3; k++) {
          let q = 0
          if (i !== anchor) for (const d of crosses(a, k)) J[q++] = d
          if (j !== anchor) for (const d of crosses(b, k)) J[q++] = -d
          if (changing) J[q] = a[k + 3] - b[k + 3]
          const err = b[k] - a[k]
          for (let r = 0; r < m; r++) {
            const base = cols[r] * (n + 1),
              wr = w * J[r]
            if (!wr) continue
            for (let c = 0; c < m; c++) matrix[base + cols[c]] += wr * J[c]
            matrix[base + n] += wr * err
          }
        }
      }
    }
    for (let k = 0; k < n; k++) matrix[k * (n + 2)] += changing && k === n - 1 ? 0.00015 : 0.000001
    const d = linearSolution(matrix, n)
    if (!d) break
    const step = changing ? Math.min(1, 0.17 / Math.max(0.001, Math.abs(d[n - 1]))) : 1
    for (const node of free) {
      const q = indexes.get(node)
      rotations[node] = multiply3(turn(step * d[q], step * d[q + 1], step * d[q + 2]), rotations[node])
    }
    if (changing) ratio = between(ratio * Math.exp(d[n - 1] * step), 0.23, 5.5)
    if (d.every((v) => Math.abs(v) < 1e-7)) break
  }
  return ratio
}

export function cameraFit(graph, options = {}) {
  const { anchor, images } = graph
  const view = options.fov
  if (view != null) number(view, 10, 155)
  const ratio =
    view == null
      ? focalGuess(graph)
      : images[anchor].width / (2 * Math.tan((view * Math.PI) / 360) * longest(images[anchor]))
  const rotations = images.map(identity)
  const rows = graph.edges.map((e) => observations(graph, e))
  for (const { parent, child, edge } of graph.tree) {
    rotations[child] = rotations[parent]
    solve(graph, [rows[graph.edges.indexOf(edge)]], rotations, ratio, [child], parent, false, 14, true)
  }
  const free = graph.tree.map((t) => t.child)
  const optimize = view == null && rows.some((r) => r.pairs.length >= 6)
  const final = solve(graph, rows, rotations, ratio, free, anchor, optimize, 18, false)
  if (optimize) solve(graph, rows, rotations, final, free, anchor, false, 9, false)
  const f = final * longest(images[anchor])
  const field = (2 * Math.atan((0.5 * images[anchor].width) / f) * 180) / Math.PI
  const cameras = images.map(({ width, height }, i) => {
    const m = rotations[i]
    const yaw = Math.atan2(m[2], m[8])
    return { width, height, yaw, f: final * Math.max(width, height), rotation: m, inverse: transpose(m) }
  })
  for (const { parent, child } of graph.tree) {
    const offset = Math.round((cameras[parent].yaw - cameras[child].yaw) / (2 * Math.PI))
    cameras[child].yaw += 2 * Math.PI * offset
  }
  const a = new Float64Array(6),
    b = new Float64Array(6)
  let sum = 0,
    count = 0
  for (const { i, j, pairs } of rows)
    for (const [x, y, u, v] of pairs) {
      bearing(a, rotations[i], x, y, cameras[i].f)
      bearing(b, rotations[j], u, v, cameras[j].f)
      sum += Math.min(
        (12 * graph.unit) ** 2,
        f * f * ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2),
      )
      count++
    }
  check(f > 0 && Number.isFinite(f) && count > 0, '相机位置估算失败，请尝试重新定位')
  return { f, fov: field, cameras, error: Math.sqrt(sum / count), initial: ratio }
}
const full = Math.PI * 2
export function cameraPoint(camera, x, y, f, sphere) {
  const m = camera.rotation
  x -= camera.width / 2
  y -= camera.height / 2
  const X = m[0] * x + m[1] * y + m[2] * camera.f,
    Y = m[3] * x + m[4] * y + m[5] * camera.f,
    Z = m[6] * x + m[7] * y + m[8] * camera.f
  const theta = Math.atan2(X, Z)
  const yaw = theta + full * Math.round((camera.yaw - theta) / full)
  const t = Y / Math.hypot(X, Z)
  return [yaw * f, (sphere ? Math.atan(t) : t) * f]
}
export function cameraInverse(camera, x, y, f, sphere, point = [0, 0]) {
  const m = camera.inverse
  const theta = x / f,
    X = Math.sin(theta),
    Y = sphere ? Math.tan(y / f) : y / f,
    Z = Math.cos(theta)
  const z = m[6] * X + m[7] * Y + m[8] * Z
  if (z <= 1e-8) return null
  const k = camera.f / z
  point[0] = (m[0] * X + m[1] * Y + m[2] * Z) * k + camera.width / 2
  point[1] = (m[3] * X + m[4] * Y + m[5] * Z) * k + camera.height / 2
  return point
}
