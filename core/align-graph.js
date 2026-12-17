// Establish a connected set of pairwise observations first. A file that
// does not overlap the previous one may still match a different row.
import { check } from './surface.js'
import { alignmentImage } from './align-features.js'
import { controlPair, matchImages } from './align-pair.js'
import { inverseMatrix, project } from './projective.js'
import { multiply3 } from './transform-plane.js'
import { identity, minimumPairs, refineMatrix, validTransform } from './align-fit.js'

export const projections = [
  'auto',
  'reposition',
  'collage',
  'affine',
  'perspective',
  'cylindrical',
  'spherical',
]
export const curved = (kind) => kind === 'cylindrical' || kind === 'spherical'
function entries(edge) {
  const good = edge.refined || []
  if (good.length > 25 && good.length > edge.count * 0.3) return good
  return good.concat(edge.points)
}

function components(n, edges) {
  const tags = Array.from({ length: n }, (_, i) => i)
  for (const { i, j } of edges) {
    const a = tags[i],
      b = tags[j]
    if (a === b) continue
    for (let k = 0; k < n; k++) if (tags[k] === b) tags[k] = a
  }
  return tags
}
function reference(n, edges) {
  const d = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 0 : Infinity)))
  for (const e of edges) d[e.i][e.j] = d[e.j][e.i] = e.cost
  for (let k = 0; k < n; k++)
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) d[i][j] = Math.min(d[i][j], d[i][k] + d[k][j])
  const costs = d.map(
    (row, i) => Math.max(...row) * n + row.reduce((s, v) => s + v, 0) + 1e-9 * Math.abs(i - (n - 1) / 2),
  )
  return costs.indexOf(Math.min(...costs))
}
// A shortest-path tree puts each frame in the reference system. Additional
// cycle edges enter the subsequent fit, including closure at 360 degrees.
export function poseTree(n, edges, anchor) {
  const known = new Set([anchor]),
    dist = new Float64Array(n)
  const order = []
  while (known.size < n) {
    let next,
      cost = Infinity
    for (const e of edges) {
      if (known.has(e.i) === known.has(e.j)) continue
      const inverse = known.has(e.i),
        parent = inverse ? e.i : e.j
      const d = dist[parent] + e.cost
      if (d < cost) {
        cost = d
        next = { parent, child: inverse ? e.j : e.i, edge: e, inverse }
      }
    }
    check(next, '图层之间没有形成连续的重叠区域')
    known.add(next.child)
    dist[next.child] = cost
    order.push(next)
  }
  return order
}
const normalize = (m) => m.map((v) => v / m[8])
function initialTree(g) {
  const transforms = []
  transforms[g.anchor] = identity()
  for (const { parent, child, edge, inverse } of g.tree) {
    transforms[child] = normalize(
      multiply3(transforms[parent], inverse ? inverseMatrix(edge.matrix) : edge.matrix),
    )
  }
  return transforms
}
function reprojection(g, transforms) {
  let cost = 0,
    weight = 0
  for (const e of g.edges) {
    const a = transforms[e.i],
      b = transforms[e.j]
    for (const p of e.matches) {
      const [x, y] = project(a, p.x, p.y),
        [u, v] = project(b, p.u, p.v)
      const d = (x - u) ** 2 + (y - v) ** 2
      cost += Math.min(d, 144 * g.unit * g.unit)
      weight++
    }
  }
  return Math.sqrt(cost / Math.max(1, weight))
}

export function planarPoses(g) {
  let maps = initialTree(g)
  const kinds = Object.keys(minimumPairs)
  let kind = g.kind
  if (!minimumPairs[kind]) kind = kinds[Math.max(...g.tree.map((t) => kinds.indexOf(t.edge.model)))]
  if (g.edges.length === g.tree.length || g.edges.some((e) => e.manual))
    return { maps, kind, error: reprojection(g, maps) }
  let cost = reprojection(g, maps)
  for (let pass = 0; pass < 8; pass++) {
    const trial = maps.slice()
    for (const { child: i } of g.tree) {
      const observations = []
      const collect = (x, y, u, v, m, w) => {
        const [X, Y] = project(m, u, v)
        observations.push({ x, y, u: X, v: Y, weight: w })
      }
      for (const e of g.edges) {
        if (e.i !== i && e.j !== i) continue
        const w = 1 / Math.sqrt(e.matches.length)
        for (const p of e.matches) {
          if (e.i === i) collect(p.x, p.y, p.u, p.v, trial[e.j], w)
          else collect(p.u, p.v, p.x, p.y, trial[e.i], w)
        }
      }
      if (observations.length < minimumPairs[kind] + 3) continue
      const frame = g.images[i]
      const m = refineMatrix(observations, kind, maps[i], g.unit * (pass < 3 ? 11 : 5), 3)
      if (validTransform(m, frame.width, frame.height)) trial[i] = m
    }
    const after = reprojection(g, trial)
    if (after >= cost) break
    maps = trial
    const delta = cost - after
    cost = after
    if (delta < 0.0005) break
  }
  return { maps, kind, error: cost }
}
export function graphImages(frames, options = {}) {
  const n = frames.length
  const ids = frames.map((f) => f.id)
  check(n >= 2 && n <= 64 && new Set(ids).size === n, '请选择 2 到 64 个不同的图层')
  const selected = options.reference === undefined ? null : ids.indexOf(options.reference)
  check(selected !== -1, '参考图层需要包含在所选图层内')
  const kind = options.projection || 'auto'
  check(projections.includes(kind), '请选择自动、透视、仿射、拼贴、重新定位、圆柱或球面投影')
  const precision = options.accuracy || 'normal'
  check(['quick', 'normal', 'fine'].includes(precision), '未知的对齐精度')
  const maxSide = Math.min(
    { quick: 768, normal: 1280, fine: 1960 }[precision],
    Math.floor(Math.sqrt(28e6 / n)),
  )
  const detail = Math.min({ quick: 330, normal: 840, fine: 1520 }[precision], Math.floor(20000 / n))
  const images = frames.map((f) => f.analysis || alignmentImage(f.canvas, maxSide))
  const model = curved(kind) ? 'perspective' : kind
  const unit = Math.max(...images.map((f) => Math.max(f.width / f.w, f.height / f.h)))
  const edges = [],
    tested = new Set()
  const key = (i, j) => Math.min(i, j) * n + Math.max(i, j)
  const add = (i, j, result) => {
    if (!result) return
    const matches = entries(result)
    const points =
      matches.length > 320
        ? Array.from({ length: 320 }, (_, i) => matches[Math.floor((i * matches.length) / 320)])
        : matches
    const cost = result.manual
      ? 0.01
      : 1 + 3 / Math.sqrt(Math.max(result.count, points.length, 1)) + 0.65 * (1 - (result.support || 0.5))
    edges.push({ ...result, i, j, cost, matches: points })
  }
  for (const pair of options.controls || []) {
    const i = ids.indexOf(pair.id),
      j = ids.indexOf(pair.reference)
    check(i >= 0 && j >= 0 && i !== j, '对应点需要属于两个不同的已选图层')
    check(!tested.has(key(i, j)), '同一对图层的对应点请放在一起')
    const manual = controlPair(images[i], images[j], pair.points, model)
    add(i, j, manual)
    tested.add(key(i, j))
  }
  const attempt = (i, j, retry = false) => {
    const k = key(i, j)
    if (i === j || (tested.has(k) && !retry) || edges.some((e) => key(e.i, e.j) === k)) return
    tested.add(k)
    add(i, j, matchImages(images[i], images[j], { model, detail, retry }))
  }
  const sequence =
    selected == null
      ? Array.from({ length: n }, (_, i) => i)
      : [selected, ...ids.map((_, i) => i).filter((i) => i !== selected)]
  if (n <= 7) {
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) attempt(sequence[i], sequence[j], n === 2 && precision !== 'quick')
  } else {
    for (let i = 1; i < n; i++) {
      attempt(i - 1, i)
      if (i >= 2 && (n <= 22 || i % 3 === 0)) attempt(i - 2, i)
      if (selected != null && n <= 22) attempt(i, selected)
    }
    attempt(n - 1, 0)
  }
  let tags = components(n, edges)
  let budget = n * 2
  for (let jump = 2; jump < n && new Set(tags).size > 1 && budget > 0; jump++) {
    for (let i = 0; i < n - jump && budget > 0; i++) {
      const j = i + jump
      if (tags[i] === tags[j] || tested.has(key(i, j))) continue
      budget--
      attempt(i, j)
      tags = components(n, edges)
    }
  }
  if (precision !== 'quick' && n > 2 && new Set(tags).size > 1) {
    budget = Math.min(n + 2, 10)
    for (let jump = 1; jump < n && budget > 0; jump++)
      for (let i = 0; i < n - jump && budget > 0; i++) {
        const j = i + jump
        if (tags[i] === tags[j]) continue
        budget--
        attempt(i, j, true)
        tags = components(n, edges)
      }
  }
  if (new Set(tags).size > 1) {
    const ref =
      selected ??
      tags
        .map((v, i) => ({ i, count: tags.filter((t) => t === v).length }))
        .sort((a, b) => b.count - a.count)[0].i
    const names = frames.filter((f, i) => tags[i] !== tags[ref]).map((f) => f.name || String(f.id))
    throw Error(
      '未找到可靠的重叠区域：' + names.slice(0, 5).join('、') + '。请补充对应点，或加入中间一张照片。',
    )
  }
  const anchor = selected ?? reference(n, edges)
  return { frames, images, ids, anchor, edges, tree: poseTree(n, edges, anchor), kind, unit }
}
