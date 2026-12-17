import { changeMatrix, translatedBy, transformedBounds, resamplePlane } from './transform-plane.js'
import { check, dimensions, surface } from './surface.js'
import { paintSamples, plateSamples } from './channels.js'
import { blankFilterMask, maskSamples, filterCoverage } from './filter-resources.js'
import { sampleType, maxSample } from './channel-bytes.js'

export const filterMaskActions = [
  'showAll',
  'hideAll',
  'selection',
  'stroke',
  'fill',
  'invert',
  'fromChannel',
  'remove',
]
export function changeFilterMask(doc, l, o) {
  const p = l.placedLayer
  check(p?.filter && !p.filter.protected, '请先添加可编辑的智能滤镜')
  check(filterMaskActions.includes(o.action), '未知滤镜蒙版操作')
  const { width, height, depth } = doc
  const Type = sampleType(depth),
    max = maxSample(depth)
  const base = blankFilterMask(doc)
  if (o.action === 'remove') return
  if (o.action === 'showAll') return base
  if (o.action === 'hideAll') return blankFilterMask(doc, false)
  if (o.action === 'fromChannel') return { ...base, samples: new Type(plateSamples(doc, o.index)) }
  if (o.action === 'selection') {
    check(o.selection, '请先建立选区')
    return { ...base, samples: paintSamples(doc, null, { selection: o.selection, value: 255 }, 'fill') }
  }
  const previous = l.filterPixels || base
  // Preserve portions of a moved mask that extend outside the current canvas.
  const x = Math.min(previous.left, 0),
    y = Math.min(previous.top, 0)
  const w = Math.max(previous.right, width) - x,
    h = Math.max(previous.bottom, height) - y
  dimensions(w, h)
  const area = filterCoverage(previous, { x, y, w, h }, p.filter.maskExtendWithWhite === false ? 0 : 1)
  const before = depth === 32 ? area : Type.from(area, (v) => Math.round(v * max))
  if (o.paintArea)
    return {
      left: x,
      top: y,
      right: x + w,
      bottom: y + h,
      depth,
      samples: o.paintArea(before, { width: w, height: h, depth }, x, y),
    }
  const sel = o.selection || { x: 0, y: 0, width, height }
  const selection = { ...sel, x: sel.x - x, y: sel.y - y }
  const points = o.points?.map(([u, v, ...args]) => [u - x, v - y, ...args])
  const center = o.brush?.center || [width / 2, height / 2]
  const brush = o.brush ? { ...o.brush, center: [center[0] - x, center[1] - y] } : undefined
  const samples = paintSamples(
    { width: w, height: h, depth },
    before,
    { selection, points, brush, size: o.size, value: o.value ?? 255 },
    o.action,
  )
  return { left: x, top: y, right: x + w, bottom: y + h, depth, samples }
}

export function transformFilterMask(layer, previous, next, mode) {
  const mask = layer.filterPixels,
    filter = layer.placedLayer?.filter
  if (!mask || !filter?.maskLinked) return
  const m = changeMatrix(previous, next),
    delta = translatedBy(m)
  if (delta) {
    const [dx, dy] = delta
    if (dx || dy)
      layer.filterPixels = {
        ...mask,
        left: mask.left + dx,
        right: mask.right + dx,
        top: mask.top + dy,
        bottom: mask.bottom + dy,
      }
    return
  }
  const background = filter.maskExtendWithWhite === false ? 0 : maxSample(mask.depth)
  const pixels = maskSamples(mask)
  if (pixels.every((a) => a === background)) return
  const bounds = transformedBounds(mask, m)
  layer.filterPixels = {
    ...bounds,
    depth: mask.depth,
    samples: resamplePlane(mask, pixels, m, bounds, background, mode),
  }
}

const previews = new WeakMap()
export function filterMaskPreview(mask) {
  const old = previews.get(mask)
  if (old) return old
  const src = maskSamples(mask),
    max = maxSample(mask.depth)
  const w = mask.right - mask.left,
    h = mask.bottom - mask.top
  const s = Math.min(1, 64 / w, 48 / h),
    W = Math.max(1, Math.round(w * s)),
    H = Math.max(1, Math.round(h * s))
  const canvas = surface(W, H),
    ctx = canvas.getContext('2d'),
    pixels = ctx.createImageData(W, H)
  for (let y = 0, j = 0; y < H; y++)
    for (let x = 0; x < W; x++, j += 4) {
      const i =
        Math.min(h - 1, Math.floor(((y + 0.5) * h) / H)) * w +
        Math.min(w - 1, Math.floor(((x + 0.5) * w) / W))
      pixels.data[j] = pixels.data[j + 1] = pixels.data[j + 2] = (src[i] * 255) / max
      pixels.data[j + 3] = 255
    }
  ctx.putImageData(pixels, 0, 0)
  previews.set(mask, canvas)
  return canvas
}
