import { check, number } from './surface.js'
import { renderDocument } from './compositor.js'
import { blurPlane } from './planes.js'

export const retouchLabels = {
  spotHeal: '污点修复画笔',
  remove: '移除',
  heal: '修复画笔',
  redEye: '红眼',
  clone: '仿制图章',
  pattern: '图案图章',
  history: '历史记录画笔',
  artHistory: '历史记录艺术画笔',
  blur: '模糊',
  sharpen: '锐化',
  smudge: '涂抹',
  dodge: '减淡',
  burn: '加深',
  sponge: '海绵',
  mixer: '混合器画笔',
  replaceColor: '颜色替换',
  backgroundErase: '背景橡皮擦',
}
export const retouchKinds = Object.keys(retouchLabels)
export const sourceModes = { current: '当前图层', below: '当前和下方图层', all: '所有图层' }
export const tonalRanges = { shadows: '阴影', midtones: '中间调', highlights: '高光', all: '全部' }
export const sampleModes = { continuous: '连续', once: '一次', background: '背景色' }
export const replacementModes = { color: '颜色', hue: '色相', saturation: '饱和度', luminosity: '明度' }
export const historyStyles = { dab: '点彩', short: '短笔触', curl: '卷曲', long: '长笔触' }
export const retouchFlags = [
  'flipX',
  'flipY',
  'protectForeground',
  'protectTones',
  'protectDetail',
  'saturate',
  'vibrance',
  'fingerPainting',
  'ignoreAdjustments',
  'contiguous',
]
export const retouchRanges = {
  strength: [0, 1],
  radius: [0.1, 60],
  scaleX: [0.01, 100],
  scaleY: [0.01, 100],
  angle: [-360, 360],
  tolerance: [0, 255],
  wet: [0, 1],
  load: [0, 1],
  mix: [0, 1],
  diffusion: [1, 7, true],
  pupil: [0.01, 1],
  patternScale: [0.01, 100],
  patternAngle: [-360, 360],
}
function find(layers, id) {
  for (const l of layers) {
    if (l.id === id) return l
    if (l.children) {
      const a = find(l.children, id)
      if (a) return a
    }
  }
}
function sourceLayers(layers, o, id, state) {
  const rows = []
  for (const l of layers) {
    if (state.end) break
    if (o.ignoreAdjustments && l.adjustment) continue
    if (o.sample === 'below' && l.id === id) state.end = true
    rows.push(l.children ? { ...l, children: sourceLayers(l.children, o, id, state) } : l)
  }
  return rows
}
export function retouchCanvas(doc, layer, o) {
  if (o.sourceCanvas) return { canvas: o.sourceCanvas, left: 0, top: 0 }
  if (o.sourceId != null) {
    layer = find(doc.layers, o.sourceId)
    check(layer, '未找到取样图层')
  }
  if (o.sourceId != null || !o.sample || o.sample === 'current') {
    if (!layer.canvas && (layer.children || layer.vectorMask)) {
      return {
        canvas: renderDocument({ ...doc, layers: [{ ...layer, hidden: false }], recompose: true }),
        left: 0,
        top: 0,
      }
    }
    return layer
  }
  const whole = o.sample === 'all' && !o.ignoreAdjustments
  return {
    canvas: renderDocument(
      whole
        ? doc
        : { ...doc, layers: sourceLayers(doc.layers, o, layer.id, { end: false }), recompose: true },
    ),
    left: 0,
    top: 0,
  }
}
// Cache a small set of original tiles. A clone stroke always samples its
// immutable source, even while the destination accumulates new impressions.
export function sourceReader(layer) {
  const { canvas, left = 0, top = 0 } = layer,
    cache = new Map()
  const w = canvas?.width || 0,
    h = canvas?.height || 0,
    ctx = canvas?.getContext('2d')
  const size = 128
  let previous = -1,
    block
  function pixel(x, y, out = [0, 0, 0, 0]) {
    const u = x - left,
      v = y - top
    if (u < 0 || v < 0 || u >= w || v >= h) {
      out[0] = out[1] = out[2] = out[3] = 0
      return out
    }
    const tx = u >> 7,
      ty = v >> 7,
      key = ty * 256 + tx
    if (previous !== key) {
      previous = key
      block = cache.get(key)
      if (!block) {
        if (cache.size >= 160) cache.delete(cache.keys().next().value)
        block = ctx.getImageData(tx * size, ty * size, size, size).data
        cache.set(key, block)
      }
    }
    const i = ((v & 127) * size + (u & 127)) * 4
    out[0] = block[i]
    out[1] = block[i + 1]
    out[2] = block[i + 2]
    out[3] = block[i + 3] / 255
    return out
  }
  const p = [0, 0, 0, 0]
  function sample(x, y, out = [0, 0, 0, 0]) {
    const u = Math.floor(x),
      v = Math.floor(y),
      dx = x - u,
      dy = y - v
    if (!dx && !dy) return pixel(u, v, out)
    out[0] = out[1] = out[2] = out[3] = 0
    for (let j = 0; j <= 1; j++)
      for (let i = 0; i <= 1; i++) {
        pixel(u + i, v + j, p)
        const k = (i ? dx : 1 - dx) * (j ? dy : 1 - dy) * p[3]
        out[0] += p[0] * k
        out[1] += p[1] * k
        out[2] += p[2] * k
        out[3] += k
      }
    if (out[3]) {
      out[0] /= out[3]
      out[1] /= out[3]
      out[2] /= out[3]
    }
    return out
  }
  return { pixel, sample, left, top, width: w, height: h }
}
export function cloneMatrix(o) {
  check(Array.isArray(o.source) && o.source.length === 2, '请先按住 Option 或 Alt 取样')
  check(Array.isArray(o.points?.[0]), '笔迹点数无效')
  const [x, y] = o.points[0],
    sx = number(o.source[0]),
    sy = number(o.source[1])
  const angle = ((o.angle || 0) * Math.PI) / 180
  const scaleX = (o.flipX ? -1 : 1) / (o.scaleX || 1),
    scaleY = (o.flipY ? -1 : 1) / (o.scaleY || 1)
  const a = Math.cos(angle) * scaleX,
    c = Math.sin(angle) * scaleX
  const b = -Math.sin(angle) * scaleY,
    d = Math.cos(angle) * scaleY
  return [a, b, c, d, sx - a * x - c * y, sy - b * x - d * y]
}
export function cloneReader(reader, o) {
  const [a, b, c, d, tx, ty] = cloneMatrix(o)
  return (x, y, col) => reader.sample(a * x + c * y + tx, b * x + d * y + ty, col)
}
export function blurredReader(reader, sigma) {
  const margin = Math.ceil(sigma * 4) + 6
  const size = 128 + margin * 2
  let left, top, block
  function fetch(x, y) {
    left = x - (x % 128)
    top = y - (y % 128)
    block = Array.from({ length: 4 }, () => new Float32Array(size * size))
    const color = []
    for (let j = 0, i = 0; j < size; j++)
      for (let u = 0; u < size; u++, i++) {
        reader.pixel(left - margin + u, top - margin + j, color)
        for (let k = 0; k < 3; k++) block[k][i] = color[k] * color[3]
        block[3][i] = color[3]
      }
    for (const v of block) blurPlane(v, size, size, sigma, 3, true)
  }
  return (x, y, out) => {
    if (!block || x < left || x >= left + 128 || y < top || y >= top + 128) fetch(x, y)
    const i = (y - top + margin) * size + x - left + margin
    const a = block[3][i]
    for (let k = 0; k < 3; k++) out[k] = a ? block[k][i] / a : 0
    out[3] = Math.max(0, Math.min(1, a))
    return out
  }
}
