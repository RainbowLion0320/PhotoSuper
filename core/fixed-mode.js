import { be32 } from './resources.js'
import { surface, check } from './surface.js'
import { nativeData } from './precision.js'
import { scanPSD } from './preserve.js'
import { compositePlanes, unpackRows, encodePlane, assembledPlanes } from './merged.js'
import { planeBytes, concatBytes, sampleType, maxSample } from './channel-bytes.js'

function indexedColor(doc) {
  const size = doc.paletteSize > 0 ? Math.min(doc.paletteSize, doc.palette.length) : doc.palette.length
  const transparent = doc.transparencyIndex
  const cache = new Map()
  return (r, g, b, a, prior) => {
    if (a < 128 && transparent != null) return transparent
    // Retain the exact original index even with duplicate palette entries.
    const old = doc.palette[prior]
    if (prior !== transparent && old && old.r === r && old.g === g && old.b === b) return prior
    const key = (r << 16) | (g << 8) | b
    if (cache.has(key)) return cache.get(key)
    let best = Infinity,
      match = 0
    for (let i = 0; i < size; i++) {
      if (i === transparent) continue
      const e = doc.palette[i]
      const error = 2 * (r - e.r) ** 2 + 4 * (g - e.g) ** 2 + (b - e.b) ** 2
      if (error < best) {
        best = error
        match = i
      }
      if (!error) break
    }
    if (cache.size < 65536) cache.set(key, match)
    return match
  }
}

export function quantizeFixed(doc, source, indices) {
  const { width, height, mode } = doc
  const view = source.getContext('2d').getImageData(0, 0, width, height)
  const a = view.data
  const pick = mode === 'Indexed' ? indexedColor(doc) : null
  for (let i = 0, k = 0; i < a.length; i += 4, k++) {
    const alpha = a[i + 3]
    if (pick) {
      const j = pick(a[i], a[i + 1], a[i + 2], alpha, indices?.[k])
      const c = doc.palette[j]
      a[i] = c.r
      a[i + 1] = c.g
      a[i + 2] = c.b
      a[i + 3] = j === doc.transparencyIndex ? 0 : 255
      if (indices) indices[k] = j
    } else {
      const value = 255 - alpha + ((0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]) * alpha) / 255
      a[i] = a[i + 1] = a[i + 2] = mode === 'Bitmap' ? (value >= 127.5 ? 255 : 0) : Math.round(value)
      a[i + 3] = 255
    }
  }
  const canvas = surface(width, height)
  canvas.getContext('2d').putImageData(view, 0, 0)
  return canvas
}
export function writeFixed(doc) {
  const bytes = doc.original,
    scan = scanPSD(bytes)
  check(scan.records.length === 0 && doc.layers.length === 1, '此颜色模式只允许平面像素')
  const { width, height, depth, psb } = doc
  const same = scan.width === width && scan.height === height
  check(same || doc.pageTransformed, '单通道尺寸与原稿不一致')
  const { list, codec, trailing } = compositePlanes(bytes, scan)
  const rowBytes = Math.ceil((width * depth) / 8)
  const layer = doc.layers[0]
  const channel = doc.fixedChannel ?? 0
  let raw
  if (doc.mode === 'Indexed') {
    raw = doc.indices
      ? new Uint8Array(doc.indices)
      : same
        ? new Uint8Array(unpackRows(list[channel], rowBytes, height, psb))
        : new Uint8Array(width * height)
    quantizeFixed(doc, layer.canvas, raw)
  } else {
    const Type = sampleType(depth),
      p = new Type(width * height)
    const native = nativeData(layer.canvas)
    const a = native?.data || layer.canvas.getContext('2d').getImageData(0, 0, width, height).data
    const k = native ? 1 : maxSample(depth) / 255
    for (let i = 0; i < p.length; i++) p[i] = a[i * 4] * k
    raw = planeBytes(p, depth, width, height)
    if (same && depth === 1 && width % 8) {
      const old = unpackRows(list[channel], rowBytes, height, psb)
      const pad = (1 << (8 - (width % 8))) - 1
      for (let i = rowBytes - 1; i < raw.length; i += rowBytes) raw[i] |= old[i] & pad
    }
  }
  list[channel] = encodePlane(raw, rowBytes, height, psb, codec)
  if (doc.pageTransformed && list.length > 1) {
    check(doc.plates?.length === list.length - 1, '缺少变换后的额外色版')
    doc.plates.forEach((p, i) => {
      check(p.samples?.length === width * height, '色版数据尺寸无效')
      list[i + 1] = encodePlane(planeBytes(p.samples, depth, width, height), rowBytes, height, psb, codec)
    })
  }
  return concatBytes([
    bytes.subarray(0, 14),
    be32(height),
    be32(width),
    bytes.subarray(22, scan.composite),
    ...assembledPlanes(list, codec),
    trailing,
  ])
}
