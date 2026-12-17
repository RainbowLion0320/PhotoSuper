// FEid is a document-level table keyed by the placement UUID, distinct
// from both the linked file ID and the layer's numeric ID. Its color and
// sheet channels hold input to the stack. The extra plane is the filter mask.
import helpers from 'ag-psd/dist/helpers.js'
import { deflate } from 'pako'
import { check, dimensions } from './surface.js'
import { be16, be32, signature, view } from './resources.js'
import {
  concatBytes as join,
  inflateBounded,
  undoPrediction,
  predictFloatRows,
  readPlane,
  planeBytes,
  maxSample,
  sampleType,
} from './channel-bytes.js'
import { unpackRows } from './merged.js'
import { inkCodec } from './color-record.js'
import { profileOf } from './color-profile.js'
import { scanPSD, replaceGlobalBlocks } from './preserve.js'
import { tagData } from './descriptor-bytes.js'
import { labToRgb } from './colors.js'
import { rgbToLab } from './psd-codec.js'
import { clamp01, lum } from './blend.js'
import { checkFilterCaches } from './filter-compatibility.js'
import { straightData, attachData, colorView } from './precision.js'

const keys = ['FEid', 'FXid', 'FELS']
const sized = (bytes) => join([be32(0), be32(bytes.length), bytes])
const align = (n) => Math.ceil(n / 4) * 4
const bounds = (b) => join([be32(b.top), be32(b.left), be32(b.bottom), be32(b.right)])
const rectangle = (v, i) => ({
  top: v.getInt32(i),
  left: v.getInt32(i + 4),
  bottom: v.getInt32(i + 8),
  right: v.getInt32(i + 12),
})
const size64 = (v, i, end) => {
  const n = v.getUint32(i + 4)
  check(v.getUint32(i) === 0 && i + 8 + n <= end, '滤镜资源长度异常')
  return n
}
function decodeRecord(body) {
  const v = view(body)
  const id = String.fromCharCode(...body.subarray(1, 1 + body[0]))
  const head = 1 + body[0],
    pos = head + 12
  check(v.getUint32(head) === 1, '滤镜缓存版本未知')
  const inputEnd = pos + size64(v, head + 4, body.length)
  const depth = v.getUint32(pos + 16),
    n = v.getUint32(pos + 20) + 2
  check(n <= 64 && [8, 16, 32].includes(depth), '不支持的滤镜缓存通道')
  let at = pos + 24
  function channel(end) {
    const len = size64(v, at, end)
    check(len >= 2, '滤镜缓存通道无效')
    const p = at + 8
    at = p + len
    return { compressionMode: v.getUint16(p), data: body.subarray(p + 2, at) }
  }
  const channels = []
  for (let i = 0; i < n; i++) {
    const flag = v.getUint32(at)
    at += 4
    channels.push(flag ? channel(inputEnd) : null)
  }
  check(at <= inputEnd, '智能滤镜的缓存长度异常')
  const input = { ...rectangle(v, pos), depth, channels }
  const inputTail = body.subarray(at, inputEnd)
  let mask
  at = inputEnd
  if (at < body.length && body[at++]) {
    const b = rectangle(v, at)
    at += 16
    mask = { ...b, depth, channel: channel(body.length) }
  }
  return { id, input, mask, body, head, pos, inputEnd, inputTail, maskEnd: at }
}
export function readFilterResources(bytes, scan = scanPSD(bytes)) {
  const groups = [],
    byId = new Map(),
    attached = new Set()
  for (const block of scan.globalBlocks)
    if (keys.includes(block.key)) {
      const b = bytes.subarray(block.data, block.end),
        v = view(b)
      const version = v.getUint32(0),
        rows = []
      check(version >= 1 && version <= 3, '未知滤镜资源版本')
      let at = 4
      while (at + 8 < b.length) {
        const n = size64(v, at, b.length)
        if (!n) break
        const start = at + 8,
          end = start + n,
          next = Math.min(b.length, start + align(n))
        const r = decodeRecord(b.subarray(start, end))
        check(!byId.has(r.id), '智能滤镜的实例标识重复')
        r.raw = b.subarray(at, next)
        rows.push(r)
        byId.set(r.id, r)
        at = next
      }
      check(!b.subarray(at).some((x) => x !== 0), '智能滤镜资源尾部未识别')
      groups.push({
        key: block.key,
        large: block.data - block.start === 16,
        version,
        rows,
        tail: b.subarray(at),
      })
    }
  return { groups, byId, attached }
}
export function loadFilterResources(doc, scan, layers, warn) {
  if (!scan?.globalBlocks.some((t) => keys.includes(t.key))) return
  try {
    const store = readFilterResources(doc.original, scan)
    doc.filterStore = store
    checkFilterCaches(doc, store, layers, warn, decodeFilterPlane)
    for (const l of layers) {
      const p = l.placedLayer,
        r = p && store.byId.get(p.placed)
      if (!r || !p.filter) continue
      store.attached.add(r.id)
      l.filterRecord = {
        ...r,
        output: {
          canvas: l.canvas,
          left: l.left,
          top: l.top,
          source: l.source,
          filter: p.filter,
          depth: doc.depth,
          mode: doc.mode,
          width: doc.width,
          height: doc.height,
        },
      }
      l.filterInput = r.input
      l.filterPixels = r.mask
    }
  } catch {
    doc.filterStoreProtected = true
    warn('智能滤镜的全局缓存包含无法安全改写的记录，已保留原始数据。')
  }
}
export function decodeFilterPlane(c, w, h, depth) {
  dimensions(w, h)
  const n = w * h * (depth / 8)
  const { compressionMode: mode, data } = c
  check(mode >= 0 && mode <= 3, '未知的滤镜通道压缩方式')
  let a = data
  if (mode === 1) {
    // Unlike an ordinary PSD channel, FEid uses 32-bit row counts even in PSD.
    a = unpackRows(
      { counts: data.subarray(0, h * 4), payload: data.subarray(h * 4) },
      (w * depth) / 8,
      h,
      true,
    )
  } else if (mode >= 2) {
    a = inflateBounded(data, n)
    if (mode === 3) undoPrediction(a, w, h, depth)
  }
  check(a.length === n, '滤镜通道长度不符')
  return readPlane(a, depth, w, h)
}
const decoded = new WeakMap()
// An RGB document may contain process-ink swatches saved by another
// workstation. Decode the ink for display, retaining the exact descriptor
// in the document for subsequent saves. Use the embedded profile when
// present and the application's reference CMYK preview otherwise.
export function displayFilterColors(doc, item) {
  function preview(color) {
    if (!color || typeof color !== 'object' || !('c' in color)) return color
    const codec = (doc && inkCodec(doc)) ?? inkCodec({ mode: 'CMYK', profile: profileOf('cmyk-view') })
    if (!codec) return color
    const values = []
    codec.decode(color.c / 255, color.m / 255, color.y / 255, color.k / 255, values)
    return { r: values[0], g: values[1], b: values[2] }
  }
  const foregroundColor = preview(item.foregroundColor)
  const backgroundColor = preview(item.backgroundColor)
  return foregroundColor === item.foregroundColor && backgroundColor === item.backgroundColor
    ? item
    : { ...item, foregroundColor, backgroundColor }
}

export function filterSource(doc, input) {
  if (!input || input.canvas) return input
  const { depth, channels, left, top, right, bottom } = input
  const saved = decoded.get(channels)
  if (saved) return { left, top, right, bottom, ...saved }
  const w = right - left,
    h = bottom - top
  dimensions(w, h)
  const needed = doc.mode === 'CMYK' ? 4 : doc.mode === 'Lab' || doc.mode === 'RGB' ? 3 : 1
  const planes = channels.slice(0, needed).map((c) => c && decodeFilterPlane(c, w, h, depth))
  check(planes.length === needed && planes.every(Boolean), '智能滤镜的颜色分量缺失')
  const alpha = channels.at(-1) && decodeFilterPlane(channels.at(-1), w, h, depth)
  const max = maxSample(depth),
    out = new (sampleType(depth))(w * h * 4)
  const unmix = inkCodec(doc)?.decode ?? helpers.cmykToRgbValues
  const [a, b, c, k] = planes,
    col = []
  const write = (index, v) => (depth === 32 ? (out[index] = v) : (out[index] = Math.round(clamp01(v) * max)))
  for (let i = 0, j = 0; i < w * h; i++, j += 4) {
    if (needed === 4) {
      unmix(1 - a[i] / max, 1 - b[i] / max, 1 - c[i] / max, 1 - k[i] / max, col)
      for (let ch = 0; ch < 3; ch++) write(j + ch, col[ch] / 255)
    } else if (doc.mode === 'Lab') {
      const center = (max + 1) / 2
      const rgb = labToRgb(a[i] / max, b[i] / center - 1, c[i] / center - 1)
      for (let ch = 0; ch < 3; ch++) write(j + ch, rgb[ch])
    } else {
      out[j] = a[i]
      out[j + 1] = (b || a)[i]
      out[j + 2] = (c || a)[i]
    }
    out[j + 3] = alpha ? alpha[i] : max
  }
  const raw = { width: w, height: h, data: out }
  const canvas = colorView(raw)
  attachData(canvas, raw)
  // Some Adobe inputs carry a bleed of real color through completely
  // transparent pixels. Distinguish this from zero-padded raster input.
  let expandedRGB = false
  if (alpha)
    for (let i = 0; i < out.length; i += 4)
      if (out[i + 3] === 0 && (out[i] || out[i + 1] || out[i + 2])) {
        expandedRGB = true
        break
      }
  const frame = { canvas, raw, expandedRGB }
  decoded.set(channels, frame)
  return { left, top, right, bottom, ...frame }
}
export function maskSamples(mask) {
  if (mask.samples) return mask.samples
  const w = mask.right - mask.left,
    h = mask.bottom - mask.top
  dimensions(w, h)
  const a = decoded.get(mask)
  if (a) return a
  const samples = mask.channel
    ? decodeFilterPlane(mask.channel, w, h, mask.depth)
    : new (sampleType(mask.depth))(w * h).fill(mask.value ?? maxSample(mask.depth))
  decoded.set(mask, samples)
  return samples
}
export function filterCoverage(mask, box, outside = 1) {
  const { x, y, w, h } = box
  const plane = new Float32Array(w * h)
  if (outside) plane.fill(outside)
  if (!mask) return plane
  const a = maskSamples(mask),
    max = maxSample(mask.depth)
  const x0 = Math.max(x, mask.left),
    x1 = Math.min(x + w, mask.right),
    stride = mask.right - mask.left
  for (let j = Math.max(y, mask.top); j < Math.min(y + h, mask.bottom); j++) {
    let dest = (j - y) * w + x0 - x,
      src = (j - mask.top) * stride + x0 - mask.left
    for (let i = x0; i < x1; i++) plane[dest++] = clamp01(a[src++] / max)
  }
  return plane
}
export function blankFilterMask(doc, white = true) {
  return {
    left: 0,
    top: 0,
    right: doc.width,
    bottom: doc.height,
    depth: doc.depth,
    value: white ? maxSample(doc.depth) : 0,
  }
}
export function moveFilterData(layer, dx, dy) {
  const moved = (a) => ({
    ...a,
    left: a.left + dx,
    top: a.top + dy,
    right: a.right + dx,
    bottom: a.bottom + dy,
  })
  if (layer.filterInput) layer.filterInput = moved(layer.filterInput)
  if (layer.filterPixels && layer.placedLayer.filter?.maskLinked)
    layer.filterPixels = moved(layer.filterPixels)
}
function compressed(samples, depth, w, h) {
  const raw = planeBytes(samples, depth, w, h)
  // Photoshop 27 treats even a plain 32-bit ZIP FEid channel as predicted
  // when opening the file and can silently corrupt the floating composite.
  if (depth === 32) predictFloatRows(raw, w, h)
  return sized(join([be16(depth === 32 ? 3 : 2), deflate(raw, { level: 3 })]))
}
// Photoshop clips the cached layer output to the FEid *input* rectangle
// on first open. Blur, motion and distortion can paint beyond that source.
// Pad only changed instances. Leave original FEid rows byte-identical.
function inputArea(layer) {
  const input = layer.filterInput
  if ((!layer.filterRecord?.extend && layer.filterRecord?.output?.canvas === layer.canvas) || !layer.canvas)
    return input
  const left = Math.min(input.left, layer.left)
  const top = Math.min(input.top, layer.top)
  const right = Math.max(input.right, layer.left + layer.canvas.width)
  const bottom = Math.max(input.bottom, layer.top + layer.canvas.height)
  if (left === input.left && top === input.top && right === input.right && bottom === input.bottom)
    return input
  dimensions(right - left, bottom - top)
  return { left, top, right, bottom }
}
function expandedPlane(values, input, area, depth) {
  const width = area.right - area.left,
    height = area.bottom - area.top
  if (input === area) return compressed(values, depth, width, height)
  const data = new (sampleType(depth))(width * height)
  const w = input.right - input.left,
    h = input.bottom - input.top
  let offset = (input.top - area.top) * width + input.left - area.left
  for (let y = 0; y < h; y++, offset += width) {
    if (values) data.set(values.subarray(w * y, w * (y + 1)), offset)
    else data.fill(maxSample(depth), offset, offset + w)
  }
  return compressed(data, depth, width, height)
}
function expandedRecord(src, input, area) {
  const { depth, channels } = input
  const w = input.right - input.left,
    h = input.bottom - input.top
  const body = [bounds(area), be32(depth), be32(channels.length - 2)]
  for (let i = 0; i < channels.length; i++) {
    const c = channels[i]
    if (area === input && c && c.compressionMode !== 2) {
      body.push(be32(1), sized(join([be16(c.compressionMode), c.data])))
      continue
    }
    if (!c && (i !== channels.length - 1 || area === input)) {
      body.push(be32(0))
      continue
    }
    const samples = c && decodeFilterPlane(c, w, h, depth)
    body.push(be32(1), expandedPlane(samples, input, area, depth))
  }
  body.push(src.inputTail)
  return join([be32(1), sized(join(body))])
}
function encodeInput(doc, input, area) {
  const { canvas } = input,
    depth = doc.depth,
    w = canvas.width,
    h = canvas.height
  const src = straightData(canvas) || canvas.getContext('2d').getImageData(0, 0, w, h)
  const a = src.data,
    float = a instanceof Float32Array
  const scale = float ? 1 : a instanceof Uint16Array ? 65535 : 255,
    max = maxSample(depth)
  const n = doc.mode === 'CMYK' ? 4 : doc.mode === 'RGB' || doc.mode === 'Lab' ? 3 : 1
  const planes = Array.from({ length: n + 1 }, () => new (sampleType(depth))(w * h))
  const ink = []
  const convert =
    float && depth !== 32
      ? (v) => (v < 0 ? 0 : v ** (1 / 2.2))
      : !float && depth === 32
        ? (v) => (v < 0 ? -((-v) ** 2.2) : v ** 2.2)
        : (v) => v
  const pack = depth === 32 ? (v) => v : (v) => Math.round(clamp01(v) * max)
  for (let i = 0, j = 0; i < w * h; i++, j += 4) {
    const r = convert(a[j] / scale),
      g = convert(a[j + 1] / scale),
      b = convert(a[j + 2] / scale)
    if (n === 1) planes[0][i] = pack(lum(r, g, b))
    else if (n === 4) {
      helpers.rgbToCmykValues(r, g, b, ink)
      for (let c = 0; c < 4; c++) planes[c][i] = pack(1 - ink[c])
    } else if (doc.mode === 'Lab') {
      const [l, u, v] = rgbToLab(r, g, b)
      planes[0][i] = pack(l)
      planes[1][i] = Math.min(max, Math.round(((u + 1) * (max + 1)) / 2))
      planes[2][i] = Math.min(max, Math.round(((v + 1) * (max + 1)) / 2))
    } else {
      planes[0][i] = pack(r)
      planes[1][i] = pack(g)
      planes[2][i] = pack(b)
    }
    planes[n][i] = pack(a[j + 3] / scale)
  }
  const body = [bounds(area), be32(depth), be32(24)]
  for (let i = 0; i < 26; i++) {
    const a = i < n ? planes[i] : i === 25 ? planes[n] : null
    if (a) body.push(be32(1), expandedPlane(a, input, area, depth))
    else body.push(be32(0))
  }
  return join([be32(1), sized(join(body))])
}
function encodeRecord(doc, layer) {
  const p = layer.placedLayer,
    src = layer.filterRecord,
    input = layer.filterInput,
    mask = layer.filterPixels
  check(input && p.placed && p.placed.length < 256, '智能滤镜输入缺失')
  const area = inputArea(layer)
  if (
    area === input &&
    src &&
    !src.recodeInput &&
    !src.recodeMask &&
    src.id === p.placed &&
    src.input === input &&
    src.mask === mask
  )
    return src.raw
  const parts = [Uint8Array.of(p.placed.length), signature(p.placed)]
  if (src && src.input.channels === input.channels && (area !== input || src.recodeInput))
    parts.push(expandedRecord(src, input, area))
  else if (src && src.input.channels === input.channels) {
    parts.push(
      src.body.subarray(src.head, src.pos),
      bounds(input),
      src.body.subarray(src.pos + 16, src.inputEnd),
    )
  } else parts.push(encodeInput(doc, input, area))
  if (src && !src.recodeMask && src.mask === mask) parts.push(src.body.subarray(src.inputEnd))
  else if (!src?.recodeMask && src?.mask?.channel && src.mask.channel === mask?.channel) {
    parts.push(Uint8Array.of(1), bounds(mask), src.body.subarray(src.inputEnd + 17))
  } else {
    if (mask) {
      const w = mask.right - mask.left,
        h = mask.bottom - mask.top
      parts.push(Uint8Array.of(1), bounds(mask), compressed(maskSamples(mask), mask.depth, w, h))
    } else parts.push(Uint8Array.of(0))
    if (src) parts.push(src.body.subarray(src.maskEnd))
  }
  const body = join(parts)
  return join([sized(body), new Uint8Array(align(body.length) - body.length)])
}
export function saveFilterResources(doc, data, layers) {
  const store = doc.filterStore
  const active = new Map()
  for (const layer of layers) {
    const p = layer.placedLayer
    if (!p?.filter || !layer.filterInput) continue
    check(!active.has(p.placed), '智能滤镜实例标识冲突')
    active.set(p.placed, layer)
  }
  if (!active.size && !store?.attached.size) return data
  check(!doc.filterStoreProtected, '原稿的滤镜资源受保护')
  const edits = new Map(),
    groups = store?.groups || []
  const additions = []
  for (const [id, l] of active) if (!store?.byId.has(id)) additions.push(encodeRecord(doc, l))
  const target = groups.find((g) => g.key === 'FEid' && g.version === 3)
  for (const group of groups) {
    let dirty = false
    const parts = []
    for (const src of group.rows) {
      const layer = active.get(src.id)
      if (!layer && !store.attached.has(src.id)) {
        parts.push(src.raw)
        continue
      }
      if (!layer) {
        dirty = true
        continue
      }
      const encoded = encodeRecord(doc, layer)
      if (encoded !== src.raw) dirty = true
      parts.push(encoded)
    }
    if (group === target && additions.length) {
      parts.push(...additions)
      dirty = true
    }
    if (!dirty) continue
    const contents = join([be32(group.version), ...parts, group.tail])
    edits.set(
      group.key,
      parts.length ? tagData(group.key, contents, { global: true, large: group.large }) : null,
    )
  }
  if (!target && additions.length) {
    check(!groups.some((t) => t.key === 'FEid'), '无法向旧版 FEid 追加记录')
    edits.set('FEid', tagData('FEid', join([be32(3), ...additions]), { global: true, large: !!doc.psb }))
  }
  return replaceGlobalBlocks(data, edits)
}
export function verifyFilters(a, b) {
  if (!a.placedLayer?.filter || !a.filterInput) return
  const r = b.filterInput,
    l = r && b.filterRecord?.extend ? a.filterInput : inputArea(a)
  for (const k of ['top', 'left', 'right', 'bottom']) check(r?.[k] === l[k], '智能滤镜输入范围未保留')
  const x = a.filterPixels,
    y = b.filterPixels
  check(!!x === !!y, '滤镜蒙版丢失')
  if (!x) return
  for (const k of ['left', 'top', 'right', 'bottom', 'depth']) check(x[k] === y[k], '滤镜蒙版尺寸改变')
  if (x.samples || x.value != null) {
    const expected = maskSamples(x),
      actual = maskSamples(y)
    check(expected.length === actual.length && expected.every((v, i) => v === actual[i]), '滤镜蒙版内容变化')
  }
}

// Rebuild all rows, including placements that are not currently visible.
// Each record owns its own depth and independent filter mask geometry.
export function convertFilterResources(bytes, scan, planFor) {
  const converted = new Map()
  const { groups } = readFilterResources(bytes, scan)
  function row(src) {
    const { input, mask } = src
    const plan = planFor(input.depth)
    if (plan.same) return src.raw
    const { n, m, depth, old } = plan,
      w = input.right - input.left,
      h = input.bottom - input.top
    const list = input.channels
    check(list.length >= n + 1 && list.slice(0, n).every(Boolean), '智能滤镜的颜色通道缺失')
    const color = plan.colors(
      list.slice(0, n).map((c) => decodeFilterPlane(c, w, h, old)),
      w,
      h,
      { x: input.left, y: input.top },
    )
    const plane = (c, w, h) =>
      old === depth
        ? sized(join([be16(c.compressionMode), c.data]))
        : compressed(plan.coverage(decodeFilterPlane(c, w, h, old)), depth, w, h)
    const extra = list.slice(n, -1)
    for (let i = 0; i < m - n; i++) {
      if (!extra.length) break
      check(!extra[0], '智能滤镜的扩展通道与新增的颜色通道冲突')
      extra.shift()
    }
    for (let i = 0; i < n - m; i++) extra.unshift(null)
    extra.push(list.at(-1))
    const count = m + extra.length
    const parts = [bounds(input), be32(depth), be32(count - 2)]
    for (const p of color) parts.push(be32(1), compressed(p, depth, w, h))
    for (const c of extra)
      if (c) parts.push(be32(1), plane(c, w, h))
      else parts.push(be32(0))
    parts.push(src.inputTail)
    const body = [src.body.subarray(0, src.head), be32(1), sized(join(parts))]
    if (!mask || old === depth) body.push(src.body.subarray(src.inputEnd))
    else
      body.push(
        Uint8Array.of(1),
        bounds(mask),
        plane(mask.channel, mask.right - mask.left, mask.bottom - mask.top),
        src.body.subarray(src.maskEnd),
      )
    const value = join(body)
    return join([sized(value), new Uint8Array(align(value.length) - value.length)])
  }
  for (const g of groups) {
    check(!converted.has(g.key), '智能滤镜资源表重复')
    converted.set(
      g.key,
      tagData(g.key, join([be32(g.version), ...g.rows.map(row), g.tail]), { global: true, large: g.large }),
    )
  }
  return converted
}
