import { check, number } from './surface.js'
import { colorTable } from './color-table.js'
import { parseHex } from './colors.js'
import { noise } from './blend.js'
import { screenThreshold, diffusion } from './mode-screen.js'

const code = (r, g, b) => (r << 16) | (g << 8) | b
const key = (c) => code(c.r, c.g, c.b)
const decode = (n) => ({ r: n >>> 16, g: (n >>> 8) & 255, b: n & 255 })
const clip = (v) => Math.min(255, Math.max(0, Math.round(v)))
const fields = ['r', 'g', 'b']
const scale = [2, 4, 1]
const swatch = (r, g, b) => ({ r: Math.round(r), g: Math.round(g), b: Math.round(b) })
export const paletteMethods = [
  'adaptive',
  'perceptual',
  'selective',
  'exact',
  'uniform',
  'web',
  'gray',
  'custom',
]

function binsOf([r, g, b], clear, pinned) {
  const count = new Uint32Array(32768),
    sum = [new Float64Array(32768), new Float64Array(32768), new Float64Array(32768)]
  const exact = new Map()
  for (let i = 0; i < r.length; i++) {
    if (clear?.[i]) continue
    const k = code(r[i], g[i], b[i])
    if (pinned.has(k)) continue
    if (exact.size <= 256) exact.set(k, (exact.get(k) ?? 0) + 1)
    const j = (r[i] >> 3) * 1024 + (g[i] >> 3) * 32 + (b[i] >> 3)
    count[j]++
    sum[0][j] += r[i]
    sum[1][j] += g[i]
    sum[2][j] += b[i]
  }
  if (exact.size <= 256) return { list: Array.from(exact, ([k, n]) => ({ ...decode(k), n })), exact: true }
  const list = []
  for (let j = 0; j < count.length; j++)
    if (count[j])
      list.push({ ...swatch(sum[0][j] / count[j], sum[1][j] / count[j], sum[2][j] / count[j]), n: count[j] })
  return { list, exact: false }
}
// Split the current highest-variance color box at its weighted median.
// Limit the histogram to 5 bits per component, retaining the true 8-bit
// means. Sparse graphics with <=256 distinct colors bypass this reduction.
function adaptive(list, limit, method) {
  if (!limit || !list.length) return []
  if (list.length <= limit) return list.map(({ r, g, b }) => ({ r, g, b }))
  for (const p of list) {
    const saturation = (Math.max(p.r, p.g, p.b) - Math.min(p.r, p.g, p.b)) / 255
    p.weight =
      method === 'selective'
        ? p.n ** 0.72 * (1 + saturation * 1.8)
        : method === 'perceptual'
          ? Math.sqrt(p.n)
          : p.n
  }
  function box(rows) {
    let mass = 0
    const sums = [0, 0, 0],
      squares = [0, 0, 0]
    for (const p of rows) {
      mass += p.weight
      for (let c = 0; c < 3; c++) {
        const v = p[fields[c]]
        sums[c] += p.weight * v
        squares[c] += p.weight * v * v
      }
    }
    let score = -1,
      axis = 0
    for (let c = 0; c < 3; c++) {
      const q = (squares[c] - sums[c] ** 2 / mass) * scale[c]
      if (q > score) {
        score = q
        axis = c
      }
    }
    return {
      rows,
      score: rows.length === 1 ? -1 : score,
      mass,
      axis: fields[axis],
      color: swatch(...sums.map((v) => v / mass)),
    }
  }
  const boxes = [box(list)]
  while (boxes.length < limit) {
    let index = 0
    for (let i = 1; i < boxes.length; i++) if (boxes[i].score > boxes[index].score) index = i
    const { rows, mass, axis } = boxes[index]
    if (rows.length < 2) break
    rows.sort((a, b) => a[axis] - b[axis])
    let p = 0,
      t = 0
    while (t < mass / 2 && p < rows.length - 1) t += rows[p++].weight
    boxes.splice(index, 1, box(rows.slice(0, p)), box(rows.slice(p)))
  }
  return boxes.map((q) => q.color)
}

function regular(limit, method) {
  if (method === 'gray' || limit < 4)
    return Array.from({ length: limit }, (_, i) => {
      const v = (255 * i) / Math.max(1, limit - 1)
      return swatch(v, v, v)
    })
  const cube = method === 'web' ? 6 : Math.max(1, Math.floor(Math.cbrt(limit) + 1e-8))
  const dims = [cube, cube, cube]
  if (method !== 'web')
    for (const i of [1, 0, 2])
      if ((dims.reduce((n, v) => n * v, 1) / dims[i]) * (dims[i] + 1) <= limit) dims[i]++
  const out = []
  for (let r = 0; r < dims[0]; r++)
    for (let g = 0; g < dims[1]; g++)
      for (let b = 0; b < dims[2]; b++) {
        const f = (i, n) => (n === 1 ? 128 : (255 * i) / (n - 1))
        out.push(swatch(f(r, dims[0]), f(g, dims[1]), f(b, dims[2])))
      }
  return out
}

// Weighted kd-tree with deterministic tie breaking by palette index.
export function matchTable(table) {
  const { palette, transparent } = table
  const known = new Map()
  const rows = []
  for (const [index, c] of palette.entries())
    if (index !== transparent && !known.has(key(c))) {
      known.set(key(c), index)
      rows.push([c.r, c.g, c.b, index])
    }
  const cache = new Map()
  function build(a, depth) {
    if (!a.length) return null
    const axis = [1, 0, 2][depth % 3],
      mid = a.length >> 1
    a.sort((p, q) => p[axis] - q[axis])
    return {
      axis,
      p: a[mid],
      left: build(a.slice(0, mid), depth + 1),
      right: build(a.slice(mid + 1), depth + 1),
    }
  }
  const tree = build(rows, 0)
  const x = [0, 0, 0]
  let best, distance
  function walk(node) {
    if (!node) return
    const { axis, p, left, right } = node
    const error = 2 * (x[0] - p[0]) ** 2 + 4 * (x[1] - p[1]) ** 2 + (x[2] - p[2]) ** 2
    if (error < distance || (error === distance && p[3] < best)) {
      distance = error
      best = p[3]
    }
    const delta = x[axis] - p[axis]
    walk(delta < 0 ? left : right)
    if (delta * delta * scale[axis] <= distance) walk(delta < 0 ? right : left)
  }
  return {
    exact: (r, g, b) => known.get(code(r, g, b)),
    nearest(r, g, b) {
      const k = code(r, g, b),
        seen = known.get(k) ?? cache.get(k)
      if (seen != null) return seen
      check(tree, '颜色表需要至少一个不透明的颜色')
      x[0] = r
      x[1] = g
      x[2] = b
      distance = Infinity
      best = Infinity
      walk(tree)
      if (cache.size < 131072) cache.set(k, best)
      return best
    },
  }
}

function buildTable(rgb, clear, op) {
  const method = op.paletteMethod ?? (op.palette ? 'custom' : 'adaptive')
  check(paletteMethods.includes(method), '不支持的调色板算法')
  const count = method === 'web' ? 216 + Number(!!clear) : number(op.colors ?? 256, 2, 256, true)
  const transparent = !!clear
  const limit = count - Number(transparent)
  const forced = (op.forced ?? []).map(parseHex)
  const pinned = new Set(forced.map(key))
  check(pinned.size === forced.length && forced.length <= limit, '强制颜色重复或超出颜色表容量')
  check(
    !forced.length || ['adaptive', 'selective', 'perceptual', 'exact'].includes(method),
    '该调色板算法不能指定强制颜色',
  )
  if (method === 'custom') {
    const t = colorTable(op.palette, op.transparent)
    if (transparent && t.transparent == null) {
      check(t.palette.length < 256, '自定颜色表已满，请指定透明索引或关闭透明度')
      t.transparent = t.palette.length
      t.palette.push({ r: 255, g: 255, b: 255 })
    }
    return t
  }
  check(op.palette == null && op.transparent == null, '自定颜色表与所选算法冲突')
  let colors
  if (['web', 'uniform', 'gray'].includes(method)) colors = regular(limit, method)
  else {
    const { list, exact } = binsOf(rgb, clear, pinned)
    const budget = limit - forced.length
    if (method === 'exact')
      check(
        exact && list.length <= budget,
        '原图包含的颜色超出了指定的颜色数，请增加颜色数或使用自适应调色板',
      )
    colors = [...forced, ...adaptive(list, budget, method)]
  }
  if (!colors.length) colors.push({ r: 0, g: 0, b: 0 })
  const index = transparent ? colors.length : undefined
  if (transparent) colors.push({ r: 255, g: 255, b: 255 })
  return colorTable(colors, index)
}
export function indexedSamples(input, alpha, w, h, op) {
  const n = w * h
  const dither = op.dithering ?? (op.dither ? 'diffusion' : 'none')
  check(['none', 'diffusion', 'pattern', 'noise'].includes(dither), '索引颜色仿色方法无效')
  const amount = number(op.amount ?? 1, 0, 1)
  const threshold = number(op.threshold ?? 128, 0, 255)
  let clear = null
  let rgb = input
  if (alpha) {
    const matte = op.matte !== 'none' ? parseHex(op.matte ?? '#ffffff') : null
    rgb = input.map((p) => new Uint8Array(p))
    for (let i = 0; i < n; i++) {
      if (op.transparency !== false && alpha[i] < threshold) {
        clear ??= new Uint8Array(n)
        clear[i] = 1
      } else if (matte && alpha[i] < 255) {
        const a = alpha[i] / 255
        for (let c = 0; c < 3; c++) rgb[c][i] = clip(rgb[c][i] * a + matte[fields[c]] * (1 - a))
      }
    }
  }
  const table = buildTable(rgb, clear, op)
  const match = matchTable(table)
  const result = new Uint8Array(n)
  const diffuse = dither === 'diffusion' ? diffusion(w, 3) : null
  const v = [0, 0, 0]
  const grain = (amount * 255) / Math.max(2, Math.cbrt(table.palette.length))
  for (let y = 0; y < h; y++) {
    diffuse?.start()
    const step = diffuse && y & 1 ? -1 : 1
    for (let x = step === 1 ? 0 : w - 1; x >= 0 && x < w; x += step) {
      const i = y * w + x
      if (clear?.[i]) {
        result[i] = table.transparent
        continue
      }
      if (op.preserveExact !== false) {
        const index = match.exact(rgb[0][i], rgb[1][i], rgb[2][i])
        if (index != null) {
          result[i] = index
          continue
        }
      }
      const jitter =
        dither === 'noise'
          ? grain * (noise(x, y, 37) - 0.5)
          : dither === 'pattern'
            ? grain * (screenThreshold(x, y) - 0.5)
            : 0
      for (let c = 0; c < 3; c++) v[c] = clip(rgb[c][i] + (diffuse ? diffuse.value(x, c) : jitter))
      const j = match.nearest(v[0], v[1], v[2])
      result[i] = j
      if (diffuse)
        for (let c = 0; c < 3; c++) diffuse.send(x, c, (v[c] - table.palette[j][fields[c]]) * amount, step)
    }
  }
  return { table, indices: result }
}
