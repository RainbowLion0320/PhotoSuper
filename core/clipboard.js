import { check, dimensions, number } from './surface.js'
import { enclosingBounds, pageRect, pixelsIn, imageBounds } from './geometry-plan.js'
import { topRows } from './layer-stack.js'
import { selectedLayer } from './selection.js'
import { selectionMask, selectionWeight, packedSelection } from './selection-mask.js'
import { renderRegion } from './compositor.js'
import { copyPlane, channelPaste } from './clipboard-planes.js'
import { transferStack, adaptCanvas } from './transfer.js'
import { nativeData, attachData, normalizedOutput } from './precision.js'

export const pasteModes = ['center', 'inPlace', 'inside', 'outside']
const sessions = new WeakMap()
function context(d) {
  const {
    width,
    height,
    mode,
    depth,
    psb,
    resolution,
    compatibility,
    assets,
    originalAssets,
    original,
    patterns,
    importedPatterns,
    globalAngle,
    globalAltitude,
  } = d
  return {
    width,
    height,
    mode,
    depth,
    psb,
    resolution,
    compatibility,
    assets,
    originalAssets,
    original,
    patterns,
    importedPatterns,
    globalAngle,
    globalAltitude,
  }
}
function rect(b) {
  const x = Math.floor(b.left),
    y = Math.floor(b.top)
  return { x, y, width: Math.ceil(b.right) - x, height: Math.ceil(b.bottom) - y }
}
export function pixelClip(pixels, depth = 8, name = '剪贴板') {
  const box = rect(imageBounds(pixels))
  dimensions(box.width, box.height)
  return { pixels, box, depth, name }
}
export function copyClip(d, o) {
  const { merged = false, id, ids = id == null ? [] : [id], target = 'pixels' } = o
  check(
    typeof merged === 'boolean' && (o.asPixels == null || typeof o.asPixels === 'boolean'),
    '拷贝选项无效',
  )
  check(!(o.id != null && o.ids != null), '请使用 id 或 ids 其中一种')
  if (o.selection) {
    const selection = packedSelection(d, o.selection)
    check(selection, '拷贝范围在画布外')
    d = { ...d, selection }
  }
  const s = d.selection || rect(pageRect(d))
  if (merged) {
    check(target === 'pixels', '合并拷贝只能作用于图像')
    return pixelClip(selectedLayer({ ...d, selection: s }, null, true), d.depth, '合并拷贝')
  }
  const layers = target === 'channel' ? [] : topRows(d, ids).map((r) => r.l)
  if (target !== 'pixels') {
    check(layers.length <= 1, '只能拷贝单个通道或蒙版')
    return pixelClip(
      copyPlane(d, layers[0], o, s),
      d.depth,
      target === 'channel' || target === 'component' ? '通道' : '蒙版',
    )
  }
  if (d.selection || o.asPixels || d.fixedChannels) {
    if (layers.length === 1 && layers[0].canvas)
      return pixelClip(selectedLayer({ ...d, selection: s }, layers[0]), d.depth, layers[0].name)
    const stack = layers.map((l) => ({ ...l, hidden: false }))
    return pixelClip(
      selectedLayer({ ...d, layers: stack, selection: s, composite: null, recompose: true }, null, true),
      d.depth,
      '选中图层',
    )
  }
  const bounds = enclosingBounds(layers.map((l) => pixelsIn(l, d))) || pageRect(d)
  return {
    box: rect(bounds),
    depth: d.depth,
    layers,
    src: context(d),
    name: layers.length === 1 ? layers[0].name : '图层组',
  }
}
export function clipImage(clip) {
  if (clip.pixels) return clip.pixels
  check(clip.layers, '剪贴板缺少图像')
  const { x: left, y: top } = clip.box
  const layers = clip.layers.map((l) => ({ ...l, hidden: false }))
  return { canvas: renderRegion(clip.src, clip.box, layers), left, top }
}
function position(d, o, clip) {
  const mode = o.mode ?? 'center'
  check(pasteModes.includes(mode), '未知粘贴方式')
  check((o.x == null) === (o.y == null), '请同时提供 x 和 y')
  const masked = mode === 'inside' || mode === 'outside'
  if (masked) check(d.selection, '请先建立粘贴范围')
  const { x, y, width, height } = clip.box
  const target = d.selection || o.bounds || rect(pageRect(d))
  const px = Math.round(target.x + (target.width - width) / 2),
    py = Math.round(target.y + (target.height - height) / 2)
  return {
    masked,
    left: o.x != null ? Math.round(number(o.x)) : mode === 'inPlace' ? x : px,
    top: o.y != null ? Math.round(number(o.y)) : mode === 'inPlace' ? y : py,
  }
}
function maskFor(s, outside) {
  if (!outside) return selectionMask(s)
  const mask = s.mask
    ? Uint8ClampedArray.from(s.mask, (n) => 255 - n)
    : new Uint8ClampedArray(s.width * s.height)
  return { ...selectionMask({ ...s, mask }), defaultColor: 255 }
}
function insert(d, o, stack) {
  let rows = d.layers,
    index = rows.length
  if (o.above != null) {
    const spot = topRows(d, [o.above])[0]
    check(!spot.parent?.locked, '目标组已锁定')
    if (spot.l.artboard) {
      check(!spot.l.locked, '此画板已锁定')
      rows = spot.l.children
      index = rows.length
    } else {
      rows = spot.list
      index = spot.index + 1
    }
  }
  check(!stack[0]?.clipping || index > 0, '复制剪贴图层时请同时选择基底图层')
  rows.splice(index, 0, ...stack)
  if (rows !== d.layers || index < d.baseCount || stack[0].clipping) d.recompose = true
}
export function pasteStack(d, o, ops) {
  const { make, mark, nameOf } = ops
  const clip = o.clip
  const { left, top, masked } = position(d, o, clip)
  let layers
  if (clip.layers && !o.asPixels) {
    layers = transferStack(clip.src, d, clip.layers, left - clip.box.x, top - clip.box.y, ops)
    if (masked || (o.name != null && layers.length > 1)) {
      layers = [
        make(d, o.name || clip.name, {
          type: 'group',
          blendMode: 'pass through',
          opened: true,
          children: layers,
        }),
      ]
    } else if (o.name != null) {
      layers[0].name = nameOf(o.name)
      mark(layers[0], 'name')
    }
  } else {
    const canvas = adaptCanvas(clipImage(clip).canvas, d.depth)
    dimensions(canvas.width, canvas.height)
    layers = [make(d, o.name ?? clip.name, { canvas, left, top })]
  }
  if (masked) layers[0].mask = maskFor(d.selection, o.mode === 'outside')
  insert(d, o, layers)
  if (d.selection && o.keepSelection !== true) {
    d.previousSelection = d.selection
    d.selection = null
  }
  if (o.receipt) o.receipt.ids = layers.map((l) => l.id)
  return layers.at(-1).id
}
// Never expose the system pasteboard to automation. A batch supplies its own
// session. Direct API calls can use a document-local weakly held clipboard.
export function transferCommand(d, o, session, apply) {
  const key = session || d
  if (o.op === 'paste') {
    const clip = o.clip || sessions.get(key)
    check(clip, '本次操作没有可粘贴内容，请先拷贝')
    if (o.target && o.target !== 'pixels') {
      const { left, top } = position(d, o, clip)
      const l = o.id != null ? topRows(d, [o.id])[0].l : null
      return apply(d, channelPaste(d, l, o, clipImage(clip), left, top))
    }
    return apply(d, { ...o, op: 'pasteStack', clip })
  }
  const clip = copyClip(d, o)
  let result = o.id ?? o.ids?.at(-1)
  if (o.op === 'cut') {
    check(!o.merged, '不能剪切合成图')
    const ids = o.ids || [o.id]
    if (o.target && o.target !== 'pixels') {
      result = apply(d, {
        op: 'fill',
        id: o.id ?? d.layers.at(-1).id,
        index: o.index,
        canvas: o.canvas,
        target: o.target,
        color: '#000000',
      })
    } else if (clip.layers && !o.asPixels) {
      result = apply(d, { op: 'cutStack', ids })
    } else {
      check(ids.length === 1, '像素剪切一次只能处理一个图层')
      result = apply(d, { op: 'clear', id: ids[0] })
    }
  }
  sessions.set(key, clip)
  if (o.receipt) o.receipt.clip = clip
  return result
}
// Erasing an HDR selection should only change alpha. Preserve hidden color
// samples too, even where the 8-bit preview alpha has rounded to zero.
export function clearAlpha(l, canvas, left, top, d, s) {
  const raw = nativeData(l.canvas)
  if (!raw) return
  const out = normalizedOutput(canvas.width, canvas.height, d.depth)
  for (let y = 0; y < raw.height; y++) {
    const start = 4 * ((y + l.top - top) * canvas.width + l.left - left)
    out.data.set(raw.data.subarray(4 * y * raw.width, 4 * (y + 1) * raw.width), start)
    for (let x = 0; x < raw.width; x++) {
      if (x + l.left < 0 || y + l.top < 0 || x + l.left >= d.width || y + l.top >= d.height) continue
      const k = start + 4 * x + 3
      const v = out.data[k] * (s ? 1 - selectionWeight(s, x + l.left, y + l.top) / 255 : 0)
      out.data[k] = d.depth === 32 ? v : Math.round(v)
    }
  }
  attachData(canvas, out)
}
