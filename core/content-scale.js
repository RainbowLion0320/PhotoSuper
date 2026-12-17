import { check, number, dimensions } from './surface.js'
import { calculateSelection, selectedLayer } from './selection.js'
import { coverageBytes, packedSelection } from './selection-mask.js'
import { userMask, setUserMask } from './user-mask.js'
import { anchors, imageBounds } from './geometry-plan.js'
import { warpInterpolations, sampleField } from './warp-map.js'
import { alphaLocked } from './layer-options.js'
import { rawFrame, mapPixels, pixelsToCanvas, pasteTransformed } from './field-pixels.js'
import { maxSample } from './channel-bytes.js'
import { scaleOrders, scaleQualities, carve, sampleSeams } from './seam-carving.js'
import { transformPixels } from './geometry-samples.js'

export const preparedScale = Symbol('analyzed scale')
export const scaleMasks = ['none', 'channel', 'selection', 'transparency', 'mask', 'vector']
export const scaleOutputs = { current: '当前图层', duplicate: '复制图层', new: '新建像素图层' }
export const scaleScopes = { layer: '完整图层', selection: '选区内像素' }

function validate(o) {
  for (const [k, list] of Object.entries({
    quality: scaleQualities,
    order: scaleOrders,
    interpolation: warpInterpolations,
    anchor: anchors,
    output: Object.keys(scaleOutputs),
    scope: Object.keys(scaleScopes),
    protect: scaleMasks,
    remove: scaleMasks,
  }))
    if (o[k] != null) check(list.includes(o[k]), '未知的缩放选项 ' + k)
  for (const k of ['amount', 'rigidity']) if (o[k] != null) number(o[k], 0, 1)
  for (const k of ['skin', 'copy', 'resizeCanvas', 'linkedMask', 'keepSelection'])
    if (o[k] != null) check(typeof o[k] === 'boolean', '需要布尔参数 ' + k)
  for (const k of ['x', 'y']) if (o[k] != null) number(o[k], -100000, 100000, true)
  check(o.width != null || o.height != null, '请提供缩放尺寸')
  check(o.scope !== 'selection' || !o.resizeCanvas, '缩放选区时不改变文档尺寸')
  check(o.protect !== 'channel' || o.protectChannel != null, '请指定保护通道')
  check(o.remove !== 'channel' || o.removeChannel != null, '请指定移除通道')
}

export function scaleSource(d, l, o) {
  check(l.canvas, '选择含像素的图层。可以先盖印所有可见图层')
  const output = o.output ?? 'current'
  if (output !== 'new') {
    check(
      l.type === 'pixel' && !l.locked && !l.protected?.composite && !l.protected?.position && !alphaLocked(l),
      '请选择未锁定的像素图层，或输出到新建图层',
    )
    check(!l.extraLayerChannels?.length, '图层带附加数据，请输出到新建图层')
  }
  const s = o.selection ? packedSelection(d, o.selection) : d.selection
  const part =
    (o.scope ?? (s && o.protect !== 'selection' && o.remove !== 'selection' ? 'selection' : 'layer')) ===
    'selection'
  if (part) check(s, '请先建立要缩放的选区')
  const source = part ? selectedLayer({ ...d, selection: s }, l) : l
  const { width, height } = source.canvas
  return { layer: l, source, selection: part ? s : null, width, height, x: source.left, y: source.top }
}

function controlMask(d, base, o, kind) {
  const k = o[kind] ?? (o[kind + 'Channel'] != null ? 'channel' : 'none')
  const user = o[kind + 'Area']
  if (user) return coverageBytes(user, base)
  if (k === 'none') return
  const sel =
    k === 'selection'
      ? d.selection
      : calculateSelection(d, { kind: k, index: o[kind + 'Channel'] }, base.layer)
  check(sel, '请指定非空的保护或移除范围')
  return coverageBytes(sel, base)
}
// Capsule strokes in document space. The last hand-painted constraint wins.
// Erase also removes protections loaded from a selection or extra channel.
function paintConstraint(stroke, base, keep, drop, budget) {
  const { points, mode } = stroke
  const r = number(stroke.size, 1, 4096) / 2
  check(Array.isArray(points) && points.length >= 1 && points.length <= 16000, '缩放标记轨迹无效')
  check(['protect', 'remove', 'erase'].includes(mode), '未知的缩放标记类型')
  const { x: ox, y: oy, width, height } = base
  let prev
  for (const p of points) {
    check(Array.isArray(p) && p.length === 2, '缩放标记坐标无效')
    const x = number(p[0]) - ox,
      y = number(p[1]) - oy
    const [a, b] = prev || [x, y],
      dx = x - a,
      dy = y - b,
      dd = dx * dx + dy * dy
    prev = [x, y]
    const x0 = Math.max(0, Math.floor(Math.min(x, a) - r)),
      x1 = Math.min(width, Math.ceil(Math.max(x, a) + r))
    const y0 = Math.max(0, Math.floor(Math.min(y, b) - r)),
      y1 = Math.min(height, Math.ceil(Math.max(y, b) + r))
    if (x1 <= x0 || y1 <= y0) continue
    budget.area += (x1 - x0) * (y1 - y0)
    check(budget.area <= 160000000, '标记范围过大，请改用通道或选区')
    for (let j = y0; j < y1; j++)
      for (let i = x0; i < x1; i++) {
        const u = i + 0.5 - a,
          v = j + 0.5 - b
        const t = dd ? Math.max(0, Math.min(1, (u * dx + v * dy) / dd)) : 0
        if ((u - t * dx) ** 2 + (v - t * dy) ** 2 > r * r) continue
        const k = j * width + i
        keep[k] = mode === 'protect' ? 255 : 0
        drop[k] = mode === 'remove' ? 255 : 0
      }
  }
}
export function scaleControls(d, base, o) {
  let protect = controlMask(d, base, o, 'protect'),
    remove = controlMask(d, base, o, 'remove')
  if (o.strokes?.length) {
    check(Array.isArray(o.strokes) && o.strokes.length <= 1000, '缩放标记过多')
    protect ??= new Uint8ClampedArray(base.width * base.height)
    remove ??= new Uint8ClampedArray(base.width * base.height)
    const budget = { area: 0 }
    for (const stroke of o.strokes) paintConstraint(stroke, base, protect, remove, budget)
  }
  return { protect, remove }
}
export function scaleJob(d, l, o) {
  validate(o)
  const base = scaleSource(d, l, o)
  const { width: w, height: h } = base
  const width = o.width ?? w,
    height = o.height ?? h
  dimensions(width, height)
  const { amount, order, quality, rigidity, skin } = o
  const params = { amount, order, quality, rigidity, skin, width, height }
  const controls = scaleControls(d, base, o)
  const data = base.source.canvas.getContext('2d').getImageData(0, 0, w, h).data
  return { params, src: { data, width: w, height: h, ...controls }, base }
}
export function scaleOffsets(base, o) {
  const width = o.width ?? base.width,
    height = o.height ?? base.height,
    i = anchors.indexOf(o.anchor ?? 'center')
  const left = o.x ?? base.x - Math.floor(((width - base.width) * (i % 3)) / 2)
  const top = o.y ?? base.y - Math.floor(((height - base.height) * Math.floor(i / 3)) / 2)
  return { left, top, right: left + width, bottom: top + height }
}
function warpMask(mask, base, box, d, point, mode) {
  if (!mask?.canvas) return mask
  const width = box.right - box.left,
    height = box.bottom - box.top
  const dx = base.x - (mask.left || 0),
    dy = base.y - (mask.top || 0)
  const input = rawFrame(mask.canvas, d.depth, true)
  const background = (mask.defaultColor || 0) / 255
  // Keep samples outside the original pixel bounds. Extra margin on each
  // side moves with that edge and maintains unit spacing along its normal.
  const west = Math.max(0, dx),
    north = Math.max(0, dy)
  const east = Math.max(0, input.width - dx - base.width)
  const south = Math.max(0, input.height - dy - base.height)
  const outWidth = width + west + east,
    outHeight = height + north + south
  dimensions(outWidth, outHeight)
  const output = sampleField(
    input,
    outWidth,
    outHeight,
    (i, j, p) => {
      const x = i - west,
        y = j - north
      point(Math.max(0, Math.min(x, width - 1)), Math.max(0, Math.min(y, height - 1)), p)
      p[0] = dx + (x < 0 ? x : x >= width ? x - width + base.width : p[0])
      p[1] = dy + (y < 0 ? y : y >= height ? y - height + base.height : p[1])
    },
    mode,
    'transparent',
  )
  const a = output.data,
    max = maxSample(d.depth)
  for (let i = 0; i < a.length; i += 4) {
    const value = (a[i] * a[i + 3]) / max + (max - a[i + 3]) * background
    a[i] = a[i + 1] = a[i + 2] = d.depth === 32 ? value : Math.round(value)
    a[i + 3] = max
  }
  return {
    ...mask,
    left: box.left - west,
    top: box.top - north,
    right: box.right + east,
    bottom: box.bottom + south,
    canvas: pixelsToCanvas(output, true),
  }
}
function resizedSelection(d, base, box, point) {
  const s = base.selection
  const width = box.right - box.left,
    height = box.bottom - box.top
  let mask
  if (s.mask) {
    mask = new Uint8ClampedArray(width * height)
    const sample = [0, 0]
    for (let y = 0, i = 0; y < height; y++)
      for (let x = 0; x < width; x++, i++) {
        point(x, y, sample)
        const u = Math.max(0, Math.min(s.width - 1, Math.round(sample[0]))),
          v = Math.max(0, Math.min(s.height - 1, Math.round(sample[1])))
        mask[i] = s.mask[v * s.width + u]
      }
  }
  return packedSelection(d, { x: box.left, y: box.top, width, height, mask })
}
export function scaledPixels(base, box, plan, depth, mode) {
  const w = box.right - box.left,
    h = box.bottom - box.top
  const mapping = (x, y, p) => sampleSeams(plan, x, y, p)
  if (!plan.x.points && !plan.y.points) {
    const sx = w / base.width,
      sy = h / base.height
    return transformPixels(
      base.source,
      [sx, 0, box.left - base.x * sx, 0, sy, box.top - base.y * sy, 0, 0, 1],
      depth,
      mode,
    )
  }
  return { ...box, canvas: mapPixels(base.source, w, h, depth, mapping, mode) }
}
export function editContentScale(d, o, { locate, command, mark }) {
  validate(o)
  const l = locate(d, o.id).l
  const output = o.output ?? 'current'
  const cached = o[preparedScale]
  const { base, src, params } = cached ? { base: scaleSource(d, l, o) } : scaleJob(d, l, o)
  const box = scaleOffsets(base, o)
  const width = box.right - box.left,
    height = box.bottom - box.top
  dimensions(width, height)
  const plan = cached ?? carve(src, params)
  check(
    plan.x.input === base.width &&
      plan.y.input === base.height &&
      plan.x.output === width &&
      plan.y.output === height,
    '预览已改变，请重新计算',
  )
  const mode = o.interpolation ?? 'bicubic'
  const point = (x, y, p) => sampleSeams(plan, x, y, p)
  const result = scaledPixels(base, box, plan, d.depth, mode)
  const name = o.name ?? l.name.slice(0, 222) + ' · 内容识别缩放'
  let id = o.id
  if (output === 'new') {
    id = command(d, { op: 'image', canvas: result.canvas, x: box.left, y: box.top, name, above: l.id })
  } else {
    const region = base.selection ? pasteTransformed(l, base.selection, result, d.depth, o.copy) : result
    const mask = userMask(l)
    const updated =
      !base.selection && mask?.canvas && o.linkedMask !== false
        ? warpMask(mask, base, box, d, point, mode)
        : null
    if (output === 'duplicate') id = command(d, { op: 'duplicate', id: l.id, name })
    const layer = locate(d, id).l
    Object.assign(layer, region, { prePaint: null, resampled: true, sampleMap: null })
    mark(layer, 'pixels')
    if (layer.background) {
      layer.background = false
      mark(layer, 'regularLayer')
    }
    if (updated) setUserMask(d, layer, updated, mark)
    if (layer.source != null || layer.cloneSource != null) d.recompose = true
  }
  if (base.selection && o.keepSelection !== true) {
    d.previousSelection = d.selection
    d.selection = resizedSelection(d, base, box, point)
  }
  return id
}
export function resizeWithScale(d, o, { locate, snapshot, applyOperation }) {
  const l = locate(d, o.id).l
  check(l.canvas, '请选择含像素的图层')
  const b = imageBounds(l)
  check(
    o.scope !== 'selection' &&
      !o.selection &&
      o.x == null &&
      o.y == null &&
      !d.artboards &&
      !d.fixedChannels &&
      b.left === 0 &&
      b.top === 0 &&
      b.right === d.width &&
      b.bottom === d.height,
    '同步更改画布时请选择铺满画布的完整图层，不要指定偏移',
  )
  const next = snapshot(d)
  const id = applyOperation(next, { ...o, scope: 'layer', resizeCanvas: false })
  applyOperation(next, {
    op: 'canvasSize',
    width: o.width ?? d.width,
    height: o.height ?? d.height,
    anchor: o.anchor,
  })
  Object.assign(d, next)
  return id
}
