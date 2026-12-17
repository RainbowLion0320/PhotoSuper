// Edit one native channel on the active pixel layer. Alpha is never a
// process channel. The operation has document coordinates, even for pixels
// on a layer partly outside the canvas or with a different local origin.
import { eachComponentTile } from './compositor.js'
import { check, number } from './surface.js'
import { maxSample, sampleType } from './channel-bytes.js'
import { straightData, attachData } from './precision.js'
import { componentNames, paintSamples } from './channels.js'
import { rawFrame, pixelsToCanvas } from './field-pixels.js'
import { processCodec, devicePlanes, separatedMode, attachProcess, editedPlanes } from './process-pixels.js'
import { clamp01 } from './blend.js'
import { unchangedPixels } from './pixel-preservation.js'

export function layerFrame(l, depth) {
  return (depth === 8 && straightData(l.canvas)) || rawFrame(l.canvas, depth)
}
export function processImage(doc, p, planes, destination) {
  const max = maxSample(doc.depth),
    Type = sampleType(doc.depth)
  // A full-area edit can reuse its private RGBA buffer. Single-channel
  // edits must allocate a fresh one to leave the source frame untouched.
  const data = destination ?? new Type(p.data.length)
  const rgb = [0, 0, 0],
    codec = processCodec(doc)
  for (let i = 0, j = 0; i < data.length; i += 4, j++) {
    const k = planes[3] ? 1 - planes[3][j] / max : 0
    codec.decode(1 - planes[0][j] / max, 1 - planes[1][j] / max, 1 - planes[2][j] / max, k, rgb)
    for (let c = 0; c < 3; c++) data[i + c] = Math.round(max * clamp01(rgb[c] / 255))
    data[i + 3] = p.data[i + 3]
  }
  const result = { width: p.width, height: p.height, data }
  const canvas = attachData(pixelsToCanvas(result), result)
  attachProcess(canvas, planes, doc.depth)
  return canvas
}
export function componentInput(doc, l, o) {
  check(l?.canvas, '请选择含像素的图层')
  check(!doc.fixedChannels, '此颜色模式不支持编辑单个颜色分量')
  const index = number(o.index, 0, componentNames[doc.mode].length - 1, true)
  const { depth, width, height } = doc
  const Type = sampleType(depth),
    { left, top } = l
  const p = layerFrame(l, depth)
  const planes = separatedMode(doc) ? devicePlanes(doc, l, p).slice() : null
  const channel = planes?.[index]
  const values = new Type(width * height)
  const x0 = Math.max(0, left),
    x1 = Math.min(width, left + p.width)
  const y0 = Math.max(0, top),
    y1 = Math.min(height, top + p.height)
  check(x1 > x0 && y1 > y0, '图层位于画布外')
  const gray = ['Grayscale', 'Duotone'].includes(doc.mode)
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const j = (y - top) * p.width + x - left,
        i = j * 4
      values[y * width + x] = channel
        ? channel[j]
        : gray
          ? p.data[i] === p.data[i + 1] && p.data[i] === p.data[i + 2]
            ? p.data[i]
            : (depth === 32 ? (v) => v : Math.round)(
                p.data[i] * 0.299 + p.data[i + 1] * 0.587 + p.data[i + 2] * 0.114,
              )
          : p.data[i + index]
    }
  return { values, channel, planes, p, index, gray, x0, x1, y0, y1 }
}
export function componentEdit(doc, l, o) {
  check(l.type === 'pixel' && l.canvas && !l.locked && !l.protected?.composite, '请选择可编辑的像素图层')
  check(['fill', 'stroke', 'invert'].includes(o.action), '分量支持填充、画笔或反相')
  const { width } = doc,
    { left, top } = l
  const { values, channel, planes, p, index, gray, x0, x1, y0, y1 } = componentInput(doc, l, o)
  const after = paintSamples(doc, values, o, o.action)
  const data = channel ? channel.slice() : p.data.slice()
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const j = (y - top) * p.width + x - left,
        i = 4 * j,
        v = after[y * width + x]
      if (!p.data[i + 3] || v === values[y * width + x]) continue
      if (channel) data[j] = v
      else if (gray) data[i] = data[i + 1] = data[i + 2] = v
      else data[i + index] = v
    }
  if (channel) {
    planes[index] = data
    l.canvas = processImage(doc, p, planes)
  } else {
    const result = { width: p.width, height: p.height, data }
    l.canvas = attachData(pixelsToCanvas(result), result)
  }
  l.prePaint = null
  l.sampleMap = null
  l.resampled = true
}

// Later paint can change the canvas origin. Carry ink values across the
// overlap, even if both colors have the same clipped display approximation.
export function carryEdits(doc, before, after) {
  if (!separatedMode(doc) || !after.canvas || after.canvas === before.canvas) return
  const prior = editedPlanes(before.canvas, doc)
  if (!prior) return
  const dx = after.left - before.left,
    dy = after.top - before.top
  const map = unchangedPixels(before.canvas, after.canvas, dx, dy)
  if (!map) return
  after.prePaint = null
  const next = devicePlanes(doc, after, layerFrame(after, doc.depth))
  for (let c = 0; c < prior.length; c++) {
    const values = next[c],
      source = prior[c]
    for (let y = 0, j = 0; y < map.height; y++) {
      let i = (y + dy) * map.oldWidth + dx
      for (let x = 0; x < map.width; x++, j++, i++) if (map.keep[j]) values[j] = source[i]
    }
  }
  attachProcess(after.canvas, next, doc.depth)
}

// A stamp and a selection copy need straight color data. The file's merged
// image is matted and the display view may already clip several ink colors.
export function deviceComposite(doc, selection = null) {
  const { x, y, width, height, mask } = selection || { x: 0, y: 0, width: doc.width, height: doc.height }
  const Type = sampleType(doc.depth),
    max = maxSample(doc.depth)
  const planes = Array.from({ length: doc.mode === 'CMYK' ? 4 : 3 }, () => new Type(width * height))
  const data = new Type(4 * width * height)
  let visible = false
  eachComponentTile(doc, (ink, b) => {
    const left = Math.max(x, b.x),
      top = Math.max(y, b.y),
      right = Math.min(x + width, b.x + b.w),
      bottom = Math.min(y + height, b.y + b.h)
    for (let v = top; v < bottom; v++)
      for (let u = left; u < right; u++) {
        const pos = (v - b.y) * b.w + u - b.x,
          j = (v - y) * width + u - x,
          i = 4 * pos
        for (let c = 0; c < planes.length; c++)
          planes[c][j] = Math.round(clamp01(c === 3 ? ink.black[pos] : ink[i + c]) * max)
        const alpha = Math.round(clamp01(ink[i + 3]) * (mask ? mask[j] / 255 : 1) * max)
        if (alpha) visible = true
        data[j * 4 + 3] = alpha
      }
  })
  check(!selection || visible, '所选范围内没有可复制的像素')
  return processImage(doc, { data, width, height }, planes)
}
