import { hasBrush } from './brush-settings.js'
import { photoshopWord } from './precision-word.js'
import { brushField } from './brush-field.js'
import { eachComponentTile } from './compositor.js'
import { clamp01, lum } from './blend.js'
import { color, check, number, surface } from './surface.js'
import { hexColor, parseHex } from './colors.js'
import { attachData, normalizedOutput, nativeData } from './precision.js'
import { renderDocument, stroke } from './raster.js'
import { compositePlanes, unpackRows, encodePlane, assembledPlanes, colorCount } from './merged.js'
import { scanPSD } from './preserve.js'
import { planeBytes, readPlane, concatBytes, maxSample, sampleType } from './channel-bytes.js'
import { be16, be32, unicode, resourceSection, resources } from './resources.js'

export const componentNames = {
  RGB: ['红', '绿', '蓝'],
  Grayscale: ['灰度'],
  CMYK: ['青', '洋红', '黄', '黑'],
  Lab: ['明度', 'a', 'b'],
  Bitmap: ['位图'],
  Indexed: ['索引'],
  Duotone: ['双色调'],
  Multichannel: [],
}
const kinds = ['selected', 'protected', 'spot']
const primary = (scan) => colorCount(scan.mode) + Number(scan.hasMergedAlpha)
const shape = (doc) => ({ width: doc.width, height: doc.height, depth: doc.depth })
const asGray = (a, i) => 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]
function alphaMeta(doc) {
  doc.extraChannels = doc.plates.length
  doc.alphaNames = doc.plates.map((p) => p.name)
}
export function initPlates(doc, scan, info) {
  if (!scan || scan.channels <= primary(scan)) return
  const n = scan.channels - primary(scan)
  check(n <= 56, '附加通道数量异常')
  const names = info?.alphaChannelNames || []
  const display = info?.alphaChannelDisplayInfo || []
  const ids = info?.alphaIdentifiers || []
  const source = resources(doc.original, scan)
  const rawDisplay = source.find((r) => r.standard && r.id === 1077)?.payload
  const offset = scan.hasMergedAlpha && names.length === n + 1 ? 1 : 0
  const plate = (i) => {
    const info = display[i + (scan.hasMergedAlpha && display.length === n + 1 ? 1 : 0)]
    const id = ids[i + (scan.hasMergedAlpha && ids.length === n + 1 ? 1 : 0)]
    const pos = 4 + 13 * (i + (scan.hasMergedAlpha && rawDisplay?.length === 4 + 13 * (n + 1) ? 1 : 0))
    return {
      source: i,
      name: names[i + offset] || 'Alpha ' + (i + 1),
      id: id ?? i + 1,
      color: info?.color ? hexColor(info.color) : '#ff0000',
      kind: info?.kind || 'protected',
      opacity: info?.opacity ?? 0.5,
      raw:
        rawDisplay && pos >= 4 && pos + 13 <= rawDisplay.length
          ? rawDisplay.subarray(pos, pos + 13)
          : undefined,
    }
  }
  doc.plates = Array.from({ length: n }, (_, i) => plate(i))
  if (offset) doc.mergedPlate = plate(-1)
  alphaMeta(doc)
}
export function describePlates(doc) {
  return (doc.plates || []).map(({ name, color, kind, id, opacity }, index) => ({
    index,
    id,
    name,
    color,
    kind,
    opacity,
  }))
}
export function originalPlane(bytes, scan, index) {
  const plane = compositePlanes(bytes, scan).list[index]
  check(plane, '通道数据不存在')
  return readPlane(
    unpackRows(plane, Math.ceil((scan.width * scan.depth) / 8), scan.height, scan.psb),
    scan.depth,
    scan.width,
    scan.height,
  )
}
export function plateSamples(doc, index) {
  const p = doc.plates?.[index]
  check(p, '请先选中 Alpha 或专色通道')
  if (p.samples) return p.samples
  const scan = scanPSD(doc.original)
  return originalPlane(doc.original, scan, primary(scan) + p.source)
}
export function plateCanvas(doc, index, precise = false, component = false) {
  const data = component ? compositeComponent(doc, index) : plateSamples(doc, index)
  const canvas = surface(doc.width, doc.height),
    ctx = canvas.getContext('2d')
  const im = ctx.createImageData(canvas.width, canvas.height)
  const max = maxSample(doc.depth)
  const raw = precise && doc.depth > 8 ? normalizedOutput(doc.width, doc.height, doc.depth) : null
  for (let i = 0, k = 0; i < data.length; i++, k += 4) {
    const value = Math.round((255 * data[i]) / max)
    im.data[k] = im.data[k + 1] = im.data[k + 2] = value
    im.data[k + 3] = 255
    if (raw) {
      raw.data[k] = raw.data[k + 1] = raw.data[k + 2] = data[i]
      raw.data[k + 3] = max
    }
  }
  ctx.putImageData(im, 0, 0)
  if (raw) attachData(canvas, raw)
  return canvas
}
export function compositeComponent(doc, index) {
  number(index, 0, componentNames[doc.mode].length - 1, true)
  const Type = sampleType(doc.depth),
    max = maxSample(doc.depth)
  const a = new Type(doc.width * doc.height)
  const quantize = doc.depth === 32 ? (v) => v : (v) => Math.round(clamp01(v) * max)
  eachComponentTile(doc, (values, b) => {
    for (let y = 0, j = 0; y < b.h; y++)
      for (let x = 0; x < b.w; x++, j++) {
        const i = 4 * j
        const v =
          index === 3
            ? values.black[j]
            : doc.mode === 'Grayscale' || doc.mode === 'Duotone'
              ? lum(values[i], values[i + 1], values[i + 2])
              : values[i + index]
        a[(y + b.y) * doc.width + b.x + x] = quantize(v * values[i + 3])
      }
  })
  return a
}
export function processHistogram(doc, key) {
  const bins = new Uint32Array(256)
  eachComponentTile(doc, (values) => {
    for (let i = 0, j = 0; i < values.length; i += 4, j++) {
      if (!values[i + 3]) continue
      const v =
        key < 0
          ? lum(values[i], values[i + 1], values[i + 2]) * values.black[j]
          : key === 3
            ? values.black[j]
            : values[i + key]
      bins[Math.round(clamp01(v) * 255)]++
    }
  })
  return bins
}
// Compute all four reduced separation previews in one pass. Never estimate K
// by reseparating the RGB thumbnail, which loses black generation and UCR.
export function processPreviews(doc, w, h, ids = [0, 1, 2, 3]) {
  const images = ids.map(() => {
    const dst = surface(w, h),
      ctx = dst.getContext('2d')
    return { dst, ctx, im: ctx.createImageData(w, h) }
  })
  const sx = doc.width / w,
    sy = doc.height / h
  eachComponentTile(doc, (ink, b) => {
    for (let y = Math.ceil(b.y / sy); y < Math.min(h, Math.ceil((b.y + b.h) / sy)); y++) {
      const row = (Math.floor(y * sy) - b.y) * b.w
      for (let x = Math.ceil(b.x / sx); x < Math.min(w, Math.ceil((b.x + b.w) / sx)); x++) {
        const j = row + Math.floor(x * sx) - b.x,
          i = j * 4,
          n = (y * w + x) * 4
        for (let z = 0; z < ids.length; z++) {
          const id = ids[z],
            v = id === 3 ? ink.black[j] : ink[i + id],
            data = images[z].im.data
          data[n] = data[n + 1] = data[n + 2] = 255 * v
          data[n + 3] = 255 * ink[i + 3]
        }
      }
    }
  })
  return images.map(({ dst, ctx, im }) => {
    ctx.putImageData(im, 0, 0)
    return dst
  })
}
export function componentCanvas(doc, index, merged) {
  if (doc.mode === 'CMYK' || doc.mode === 'Lab')
    return processPreviews(doc, doc.width, doc.height, [index])[0]
  merged ||= renderDocument(doc)
  const { width, height } = doc
  const dst = surface(width, height),
    ctx = dst.getContext('2d')
  const im = merged.getContext('2d').getImageData(0, 0, width, height)
  const a = im.data
  for (let i = 0; i < a.length; i += 4) {
    const gray = a[i + index]
    a[i] = a[i + 1] = a[i + 2] = gray
  }
  ctx.putImageData(im, 0, 0)
  return dst
}
export function samplesFromGray(doc, canvas) {
  const Type = sampleType(doc.depth),
    a = new Type(doc.width * doc.height)
  const p = nativeData(canvas)
  const data = p?.data || canvas.getContext('2d').getImageData(0, 0, doc.width, doc.height).data
  const k = p ? 1 : maxSample(doc.depth) / 255
  for (let i = 0; i < a.length; i++) a[i] = data[4 * i] * k
  return a
}
function setProperties(p, o) {
  if (o.name !== undefined) {
    check(
      typeof o.name === 'string' && o.name.trim() && o.name.length <= 255 && !o.name.includes('\0'),
      '通道名称需要 1 到 255 个字符',
    )
    p.name = o.name
  }
  if (o.kind !== undefined) {
    check(kinds.includes(o.kind), '通道类型错误')
    p.kind = o.kind
  }
  if (o.color !== undefined) {
    p.color = color(o.color)
    p.raw = undefined
  }
  if (o.opacity !== undefined) p.opacity = number(o.opacity, 0, 1)
}
export function paintSamples(doc, p, o, kind) {
  const { width, height, depth } = doc
  if (o.paintArea) return o.paintArea(p, doc)
  const Type = sampleType(depth)
  const max = maxSample(depth)
  const a = p ? new Type(p) : new Type(width * height)
  const sel = o.selection || { x: 0, y: 0, width, height }
  const x0 = Math.max(0, number(sel.x, -100000, 100000, true)),
    y0 = Math.max(0, number(sel.y, -100000, 100000, true))
  const x1 = Math.min(width, sel.x + number(sel.width, 1, 16384, true)),
    y1 = Math.min(height, sel.y + number(sel.height, 1, 16384, true))
  let weights = null,
    image = null
  let brushPlane
  if (kind === 'stroke' && hasBrush(o)) brushPlane = brushField(doc, o).run().plane()
  else if (kind === 'stroke') {
    const ctx = surface(width, height).getContext('2d')
    stroke(ctx, o.points, o.size, '#ffffff')
    weights = ctx.getImageData(0, 0, width, height).data
  }
  if (o.origin === 'component') {
    const index = number(o.index, 0, componentNames[doc.mode].length - 1, true)
    const plane = compositeComponent(doc, index)
    image = plane
  } else if (o.origin && o.origin !== 'solid') {
    check(['red', 'green', 'blue', 'luminance', 'transparency'].includes(o.origin), '无效通道来源')
    image = renderDocument(doc).getContext('2d').getImageData(0, 0, width, height).data
  }
  const base = number(o.value ?? (o.selection ? 255 : 0), 0, 255)
  const component = ['red', 'green', 'blue', 'transparency'].indexOf(o.origin)
  // A newly saved selection must decode to the same 16-bit coverage as a
  // layer mask. Never quantize existing plates or native component data.
  const fromSelection = depth === 16 && !p && kind === 'fill' && o.selection && !image && base === 255
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = y * width + x
      let v =
        o.origin === 'component'
          ? (image[i] * 255) / max
          : image
            ? component < 0
              ? asGray(image, i * 4)
              : image[i * 4 + component]
            : base
      v = kind === 'invert' ? max - a[i] : (max * v) / 255
      const w =
        (brushPlane ? brushPlane[i] / 255 : weights ? weights[i * 4 + 3] / 255 : 1) *
        (sel.mask ? sel.mask[(y - sel.y) * sel.width + x - sel.x] / 255 : 1)
      v = a[i] * (1 - w) + v * w
      a[i] = depth === 32 ? v : fromSelection ? photoshopWord(Math.round(v)) : Math.round(v)
    }
  return a
}
export function editChannel(doc, o) {
  check(doc.mode !== 'Bitmap' && doc.mode !== 'Indexed', '此颜色模式不支持新增色版')
  const list = [...(doc.plates || [])]
  const i = o.index ?? -1
  if (o.action !== 'add') check(Number.isInteger(i) && list[i], '通道索引无效')
  const adding = o.action === 'add' || o.action === 'duplicate'
  const metadata = adding || ['remove', 'update'].includes(o.action)
  if (adding) {
    check(list.length + (componentNames[doc.mode]?.length || 0) + 1 < 56, '通道数量达到上限')
    const used = new Set(list.map((p) => p.id))
    let id = 1
    while (used.has(id)) id++
    const p =
      o.action === 'duplicate'
        ? { ...list[i], name: list[i].name.slice(0, 250) + ' 副本', id }
        : {
            source: null,
            id,
            name: 'Alpha ' + (list.length + 1),
            kind: 'protected',
            opacity: 0.5,
            color: '#ff0000',
          }
    setProperties(p, o)
    if (o.action === 'add') p.samples = paintSamples(doc, null, o, 'fill')
    list.push(p)
  } else if (o.action === 'remove') {
    check(doc.mode !== 'Multichannel' || list.length > 1, '至少保留一个通道')
    list.splice(i, 1)
  } else if (o.action === 'update') {
    list[i] = { ...list[i] }
    setProperties(list[i], o)
  } else {
    check(['fill', 'invert', 'stroke'].includes(o.action), '无效通道操作')
    list[i] = { ...list[i], samples: paintSamples(doc, plateSamples(doc, i), o, o.action) }
  }
  doc.plates = list
  alphaMeta(doc)
  if (doc.mode === 'Multichannel' && i === 0) doc.layers[0].canvas = plateCanvas(doc, 0, true)
  doc.platesDirty = true
  if (metadata) doc.plateMetadataDirty = true
}

function serializeDisplay(p) {
  let rgb = p.raw?.subarray(0, 10)
  if (!rgb) {
    const c = parseHex(p.color)
    rgb = concatBytes([be16(0), be16(c.r * 257), be16(c.g * 257), be16(c.b * 257), be16(0)])
  }
  return concatBytes([rgb, be16(Math.round(p.opacity * 100)), Uint8Array.of(kinds.indexOf(p.kind))])
}
export function serializeMetadata(doc, alpha) {
  const rows = [...(doc.plates || [])]
  if (alpha && rows.length)
    rows.unshift(
      doc.mergedPlate || { name: 'Transparency', kind: 'protected', color: '#ff0000', opacity: 1, id: 0 },
    )
  const items = new Map([[1007, null]])
  items.set(
    1006,
    rows.length
      ? concatBytes(
          rows.map(({ name }) => {
            const text = name.replace(/[^\x20-\x7e]/g, '?').slice(0, 255)
            return Uint8Array.of(text.length, ...Array.from(text, (c) => c.charCodeAt(0)))
          }),
        )
      : null,
  )
  items.set(1045, rows.length ? concatBytes(rows.map((p) => unicode(p.name))) : null)
  items.set(1077, rows.length ? concatBytes([be32(1), ...rows.map(serializeDisplay)]) : null)
  items.set(1053, rows.length ? concatBytes(rows.map((p) => be32(p.id))) : null)
  return items
}
export function savePlates(doc, bytes) {
  if (!doc.platesDirty) return bytes
  const scan = scanPSD(bytes)
  const base = primary(scan)
  const { list, codec, trailing } = compositePlanes(bytes, scan)
  const result = list.slice(0, base)
  const rowBytes = Math.ceil((doc.width * doc.depth) / 8)
  for (const p of doc.plates) {
    const a = p.samples
    if (a) {
      check(a.length === doc.width * doc.height, '色版像素数量异常')
      result.push(
        encodePlane(planeBytes(a, doc.depth, doc.width, doc.height), rowBytes, doc.height, doc.psb, codec),
      )
    } else {
      check(list[base + p.source], '原始通道丢失')
      result.push(list[base + p.source])
    }
  }
  check(result.length > 0 && result.length <= 56, '通道数超出允许范围')
  const section = doc.plateMetadataDirty
    ? resourceSection(bytes, scan, serializeMetadata(doc, scan.hasMergedAlpha))
    : [bytes.subarray(scan.resources, scan.layerMask)]
  return concatBytes([
    bytes.subarray(0, 12),
    be16(result.length),
    be32(doc.height),
    be32(doc.width),
    bytes.subarray(22, scan.resources),
    ...section,
    bytes.subarray(scan.layerMask, scan.composite),
    ...assembledPlanes(result, codec),
    trailing,
  ])
}
