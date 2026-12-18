import { check, dimensions, surface } from './surface.js'
import { blendModes, makeBlend, dissolved, clamp01 } from './blend.js'
import { straightData, samplePrecise, attachData, normalizedOutput, quantizeTile } from './precision.js'
import { replayPlan } from './filter-replay.js'
import { maskedFilterPreview } from './filter-preview.js'
import { filterCoverage, displayFilterColors, filterSource } from './filter-resources.js'
import { recoverPointPhase } from './filter-point-phase.js'
import { filterItem } from './filter-catalog.js'
import { neighborhood } from './filter-neighborhood.js'
import { warpFilter } from './filter-warp.js'
import { artFilter } from './filter-art.js'
import { distortFilter, liquidRequest, liquidCommand } from './distort.js'
import { toneFilter } from './filter-tone.js'

export { editLiveFilter } from './filter-catalog.js'

function needsCache(message) {
  const error = Error(message)
  error.useCache = true
  throw error
}
const fullFrame = new Set([
  'liquify',
  'displace',
  'offset',
  'mosaic',
  'lens flare',
  'radial blur',
  'twirl',
  'spherize',
  'pinch',
  'ripple',
  'wave',
  'shear',
  'polar coordinates',
  'zigzag',
  'tiles',
  'extrude',
  'clouds',
  'difference clouds',
  'fibers',
  'color halftone',
  'de-interlace',
  'camera raw',
  'crystallize',
  'pointillize',
])
function outside(doc, { canvas, left = 0, top = 0 }) {
  const w = canvas.width,
    h = canvas.height,
    ctx = canvas.getContext('2d')
  function coverage(x, y, width, height) {
    if (width <= 0 || height <= 0) return false
    const p = ctx.getImageData(x, y, width, height).data
    for (let i = 3; i < p.length; i += 4) if (p[i]) return true
    return false
  }
  return (
    coverage(0, 0, Math.min(w, -left), h) ||
    coverage(0, 0, w, Math.min(h, -top)) ||
    coverage(Math.max(0, doc.width - left), 0, Math.min(w, left + w - doc.width), h) ||
    coverage(0, Math.max(0, doc.height - top), w, Math.min(h, top + h - doc.height))
  )
}
function extent(doc, image, items) {
  const { canvas, left = 0, top = 0 } = image
  const right = left + canvas.width,
    bottom = top + canvas.height
  let margin = 0
  for (const { type, filter: f } of items) {
    if (fullFrame.has(type)) {
      margin = Infinity
      break
    }
    switch (type) {
      case 'gaussian blur':
        margin += Math.round(2.5 * f.radius.value)
        break
      case 'minimum':
      case 'box blur':
      case 'shape blur':
        margin += Math.ceil(f.radius.value)
        break
      case 'motion blur':
        margin += Math.ceil(f.distance.value / 2)
        break
      case 'blur':
      case 'blur more':
      case 'despeckle':
      case 'find edges':
        margin += 1
        break
      case 'fragment':
        margin += 4
        break
    }
  }
  if (!Number.isFinite(margin) && !outside(doc, image)) return { x: 0, y: 0, w: doc.width, h: doc.height }
  // Allow filters to spread through transparent areas of the document.
  // Keep existing off-canvas content available for a subsequent transform.
  const x = Math.min(left, Math.max(0, left - margin)),
    y = Math.min(top, Math.max(0, top - margin))
  const w = Math.max(right, Math.min(doc.width, right + margin)) - x
  const h = Math.max(bottom, Math.min(doc.height, bottom + margin)) - y
  dimensions(w, h)
  return { x, y, w, h }
}
export function distortionBox(doc, image) {
  return extent(doc, image, [{ type: 'liquify' }])
}
export function readFrame(image, box) {
  const { canvas, left = 0, top = 0 } = image
  const raw =
    image.raw ||
    straightData(canvas) ||
    canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
  return samplePrecise(raw, left, top, box) || new Float32Array(box.w * box.h * 4)
}
export function writeFrame(data, box, depth) {
  const { x: left, y: top, w, h } = box
  const canvas = surface(w, h),
    ctx = canvas.getContext('2d')
  const p = ctx.createImageData(w, h)
  for (let i = 0; i < data.length; i++) p.data[i] = data[i] * 255
  ctx.putImageData(p, 0, 0)
  if (depth > 8) {
    const pixels = normalizedOutput(w, h, depth)
    quantizeTile(pixels, { x: 0, y: 0, w, h }, data)
    attachData(canvas, pixels)
  } else attachData(canvas, p)
  return { canvas, left, top, right: left + w, bottom: top + h }
}
function mix(src, dst, box, opacity, mode, depth, mask) {
  if (src === dst) return src
  const blend = makeBlend(mode),
    tmp = new Float32Array(3)
  const hdr = depth === 32
  for (let i = 0, j = 0; i < dst.length; i += 4, j++) {
    let t = opacity * (mask ? mask[j] : 1)
    if (mode === 'dissolve')
      t = dissolved((box.x || 0) + (j % box.w), (box.y || 0) + Math.floor(j / box.w), t)
    const a = clamp01(dst[i + 3]),
      b = src[i + 3]
    const wa = a * t,
      wb = b * (1 - t),
      denom = wa + wb
    if (!hdr) for (let k = i; k < i + 3; k++) dst[k] = clamp01(dst[k])
    if (blend && b > 0 && a > 0) {
      blend(tmp, src[i], src[i + 1], src[i + 2], dst[i], dst[i + 1], dst[i + 2])
      for (let k = 0; k < 3; k++) dst[i + k] = tmp[k]
    }
    if (t !== 1) for (let k = i; k < i + 3; k++) dst[k] = denom ? (src[k] * wb + dst[k] * wa) / denom : src[k]
    dst[i + 3] = denom
  }
  return dst
}
export function runFilter(src, w, h, item, doc, expanded = false, phase) {
  item = displayFilterColors(doc, item)
  const result =
    distortFilter(src, w, h, item) ??
    neighborhood(src, w, h, item, expanded, doc?.depth) ??
    warpFilter(src, w, h, item, doc?.depth, doc?.versionInfo?.readerName) ??
    artFilter(src, w, h, item, doc?.mode, expanded, doc?.depth, doc?.versionInfo?.readerName, phase) ??
    toneFilter(src, w, h, item, doc)
  if (!result)
    needsCache('「' + (item.name || item.type) + '」需要原生插件或外部素材。请先隐藏该滤镜或保留原稿预览。')
  return result
}
function trimmed(a, box, depth) {
  const { x, y, w, h } = box
  let x0 = w,
    x1 = 0,
    y0 = h,
    y1 = 0
  const threshold = depth === 32 ? 0 : depth === 16 ? 0.5 / 65535 : 0.5 / 255
  for (let j = 0, i = 3; j < h; j++)
    for (let k = 0; k < w; k++, i += 4) {
      if (a[i] <= threshold) continue
      if (k < x0) x0 = k
      if (k >= x1) x1 = k + 1
      if (j < y0) y0 = j
      y1 = j + 1
    }
  if (x1 <= x0 || y1 <= y0 || (x0 === 0 && y0 === 0 && x1 === w && y1 === h)) return writeFrame(a, box, depth)
  const out = new Float32Array((x1 - x0) * (y1 - y0) * 4)
  for (let j = y0; j < y1; j++)
    out.set(a.subarray((j * w + x0) * 4, (j * w + x1) * 4), (j - y0) * (x1 - x0) * 4)
  return writeFrame(out, { x: x + x0, y: y + y0, w: x1 - x0, h: y1 - y0 }, depth)
}
// Recover only the placement of a single original effect. No pixel from
// the saved result enters a new render, and the descriptor stays intact.
const registrations = new WeakMap()
export function registeredDots(doc, layer, item) {
  const record = layer.filterRecord,
    original = record?.output,
    filter = original?.filter
  if (
    item?.type !== 'pointillize' ||
    item.sourceIndex == null ||
    !item.filter ||
    doc.versionInfo?.readerName !== 'Adobe Photoshop CS6' ||
    doc.depth !== 8 ||
    doc.mode !== 'RGB' ||
    !record?.input?.channels ||
    !original?.canvas ||
    original.depth !== 8 ||
    original.mode !== 'RGB' ||
    original.width !== doc.width ||
    original.height !== doc.height ||
    doc.width * doc.height > 4000000 ||
    !filter?.enabled ||
    filter.validAtPosition === false ||
    filter.protected ||
    layer.filterEffectsMasks?.length
  )
    return
  const list = filter.list.filter((f) => f.enabled !== false && f.opacity !== 0)
  const from = list[0]
  if (
    list.length !== 1 ||
    from.type !== item.type ||
    from.sourceIndex !== item.sourceIndex ||
    from.filter?.cellSize !== item.filter.cellSize ||
    from.filter?.randomSeed !== item.filter.randomSeed ||
    (from.opacity ?? 1) !== 1 ||
    (from.blendMode || 'normal') !== 'normal'
  )
    return
  if (registrations.has(record)) return registrations.get(record)
  const { left, top, right, bottom } = record.input
  if (
    (Math.max(right, doc.width) - Math.min(0, left)) * (Math.max(bottom, doc.height) - Math.min(0, top)) >
    4000000
  )
    return
  const source = filterSource(doc, record.input),
    box = extent(doc, source, list)
  const mask =
    filter.maskEnabled !== false &&
    record.mask &&
    filterCoverage(record.mask, box, filter.maskExtendWithWhite === false ? 0 : 1)
  const phase = recoverPointPhase(
    readFrame(source, box),
    readFrame(original, box),
    box.w,
    box.h,
    from.filter,
    mask,
  )
  const result = phase && { ...phase, w: box.w, h: box.h }
  registrations.set(record, result)
  return result
}

let lastPreview
function render(doc, image, list, mask, trim = false, stack, registration) {
  const box = extent(doc, image, list),
    { w, h } = box
  const phase = registration?.w === w && registration.h === h ? registration : undefined
  const reuse =
    stack &&
    lastPreview?.phase === phase &&
    lastPreview?.reader === doc.versionInfo?.readerName &&
    lastPreview &&
    lastPreview.stack === stack &&
    lastPreview.image === image.canvas &&
    lastPreview.x === image.left &&
    lastPreview.y === image.top &&
    lastPreview.depth === doc.depth &&
    lastPreview.mode === doc.mode &&
    lastPreview.w === w &&
    lastPreview.h === h
  let src = reuse ? lastPreview.result : readFrame(image, box)
  const original = reuse ? lastPreview.original : src
  if (!reuse)
    for (let j = list.length - 1; j >= 0; j--) {
      const item = list[j]
      if (!blendModes.includes(item.blendMode || 'normal')) needsCache('不支持的滤镜混合模式')
      const first = j === list.length - 1
      const dst = runFilter(src, w, h, item, doc, first && image.expandedRGB, first ? phase : undefined)
      src = mix(src, dst, box, item.opacity ?? 1, item.blendMode, doc.depth)
    }
  if (!reuse && stack)
    lastPreview =
      w * h <= 4000000
        ? {
            stack,
            phase,
            reader: doc.versionInfo?.readerName,
            image: image.canvas,
            x: image.left,
            y: image.top,
            depth: doc.depth,
            mode: doc.mode,
            w,
            h,
            original,
            result: src,
          }
        : null
  if (mask) src = mix(original, src.slice(), box, 1, 'normal', doc.depth, mask(box))
  return trim ? trimmed(src, box, doc.depth) : writeFrame(src, box, doc.depth)
}
export function applyLiveFilters(doc, image, filter, layer, { align = true } = {}) {
  if (!filter?.enabled) return image
  if (filter.protected) needsCache('此滤镜组需要原稿预览')
  const list = filter.list.filter((f) => f.enabled !== false && f.opacity !== 0)
  if (!list.length) return image
  if (filter.maskEnabled && layer.filterEffectsMasks?.length)
    needsCache('此文档含有特殊的滤镜蒙版，已保留原稿')
  const mask = filter.maskEnabled !== false && layer.filterPixels
  return render(
    doc,
    image,
    list,
    mask && ((box) => filterCoverage(mask, box, filter.maskExtendWithWhite === false ? 0 : 1)),
    true,
    filter.list,
    align && registeredDots(doc, layer, list.at(-1)),
  )
}
function combinedBox(a, b) {
  const x = Math.min(a.left, b.left),
    y = Math.min(a.top, b.top)
  const w = Math.max(a.left + a.canvas.width, b.left + b.canvas.width) - x
  const h = Math.max(a.top + a.canvas.height, b.top + b.canvas.height) - y
  dimensions(w, h)
  return { x, y, w, h }
}
function maskDelta(plan, box) {
  const old = filterCoverage(plan.oldMask, box, plan.oldOutside)
  const next = filterCoverage(plan.mask, box, plan.mask ? plan.outside : 1)
  let reveal = false,
    hide = false
  // Interpolate between the original input and the saved output where
  // coverage decreases, and towards a fresh unmasked effect where it grows.
  // Unchanged pixels never use the regenerated image.
  for (let i = 0; i < next.length; i++) {
    const from = old[i],
      to = next[i]
    if (to < from) hide = true
    if (to > from) reveal = true
    old[i] = to < from ? to / from : 1
    next[i] = to > from ? (to - from) / (1 - from) : 0
  }
  return { hide: hide && old, show: reveal && next }
}
function replayMasked(doc, image, filter, layer, plan) {
  let box = combinedBox(image, plan.result)
  let delta = maskDelta(plan, box)
  const prev = plan.oldMask
  // A hidden blur can extend beyond both the input and saved layer.
  const outside =
    prev.left < box.x || prev.top < box.y || prev.right > box.x + box.w || prev.bottom > box.y + box.h
  let full
  if (
    delta.show ||
    (outside &&
      maskDelta(plan, { x: prev.left, y: prev.top, w: prev.right - prev.left, h: prev.bottom - prev.top })
        .show) ||
    (!plan.oldOutside &&
      (!plan.mask ||
        plan.outside ||
        plan.mask.left < prev.left ||
        plan.mask.top < prev.top ||
        plan.mask.right > prev.right ||
        plan.mask.bottom > prev.bottom))
  ) {
    full = applyLiveFilters(doc, image, { ...filter, maskEnabled: false }, layer)
    const area = combinedBox(full, { left: box.x, top: box.y, canvas: { width: box.w, height: box.h } })
    if (area.x !== box.x || area.y !== box.y || area.w !== box.w || area.h !== box.h) {
      box = area
      delta = maskDelta(plan, box)
    }
  }
  if (!delta.hide && !delta.show) return plan.result
  let data = readFrame(plan.result, box)
  if (delta.hide) mix(readFrame(image, box), data, box, 1, 'normal', doc.depth, delta.hide)
  if (delta.show) data = mix(data, readFrame(full, box), box, 1, 'normal', doc.depth, delta.show)
  return trimmed(data, box, doc.depth)
}
export function renderFilterEdit(doc, image, filter, layer) {
  const plan = replayPlan(doc, layer, filter)
  if (!plan) return applyLiveFilters(doc, image, filter, layer)
  if (plan.exact) return plan.exact
  if (plan.oldMask) return replayMasked(doc, image, filter, layer, plan)
  let result = plan.result
  if (plan.remix) {
    const box = combinedBox(image, result)
    const data = mix(
      readFrame(image, box),
      readFrame(result, box),
      box,
      plan.remix.opacity,
      plan.remix.mode,
      doc.depth,
    )
    result = trimmed(data, box, doc.depth)
  }
  if (plan.upper.length) result = render(doc, result, plan.upper, null, true)
  if (!plan.mask) return result
  if (layer.filterRecord?.separateMask && !plan.upper.length && !plan.remix) {
    const preview = maskedFilterPreview(image, result, plan.mask, plan.outside)
    if (preview) return preview
  }
  const box = combinedBox(image, result)
  return trimmed(
    mix(
      readFrame(image, box),
      readFrame(result, box),
      box,
      1,
      'normal',
      doc.depth,
      filterCoverage(plan.mask, box, plan.outside),
    ),
    box,
    doc.depth,
  )
}
export function filterPixelsInLayer(doc, layer, o) {
  check(layer.canvas, '该图层没有像素')
  if (liquidRequest(o)) o = liquidCommand(doc, layer, o, distortionBox(doc, layer))
  const item = filterItem(o)
  const mask =
    o.selection &&
    (({ x, y, w, h }) => {
      const s = o.selection,
        a = new Float32Array(w * h)
      const start = Math.max(0, s.x - x),
        end = Math.min(w, s.x + s.width - x)
      for (let j = Math.max(0, s.y - y); j < Math.min(h, s.y + s.height - y) && end > start; j++)
        if (!s.mask) a.fill(1, w * j + start, w * j + end)
        else
          for (let i = start; i < end; i++) a[j * w + i] = s.mask[(j + y - s.y) * s.width + i + x - s.x] / 255
      return a
    })
  return render(doc, layer, [item], mask)
}
