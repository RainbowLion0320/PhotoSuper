// Bridge between the Photoshop PDF PieceInfo dictionary and native PSD
// sections. PDF and big-endian layered TIFF share the document-data block
// layout. Keep the original layer/mask records and channel streams intact.
import { check, dimensions } from './surface.js'
import { colorModeBlock } from './hdr-header.js'
import { be16, be32, signature, resources, resourceSection, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { tiffLayerSection, tiffLayerStream } from './tiff-layers.js'
import { readPdfChannels } from './pdf-channels.js'
import { pdfObjects } from './pdf-objects.js'
import { decodeJpeg } from './jpeg-codec.js'

const empty = new Uint8Array(),
  mb = 1048576
const sources = new WeakMap()
export const rememberPdf = (key, bytes) => sources.set(key, bytes)
export const pdfSource = (doc) => doc.pdf?.layered && sources.get(doc.original)
export const originalPdf = (doc) => !doc.dirty && pdfSource(doc)
const resolution = (w, h, box) => {
  const [x, y, r, b] = box || []
  const ppi = (n, units) => {
    const value = (72 * n) / Math.abs(units)
    return join([be32(Math.round((value >= 1 && value <= 32000 ? value : 72) * 65536)), be16(1), be16(1)])
  }
  return join([ppi(w, r - x), ppi(h, b - y)])
}
function colors(pdf, page, image) {
  const { get, stream } = pdf
  let space = get(image.ColorSpace)
  const defs = get(get(page.Resources)?.ColorSpace)
  let fallback = false
  if (typeof space === 'string' && defs) {
    const id = space.slice(1)
    const target = get(defs[id]) || get(defs[id.replace(/^Device/, 'Default')])
    if (target) {
      space = target
      fallback = !get(defs[id])
    }
  }
  if (Array.isArray(space) && get(space[0]) === '/ICCBased') {
    const profile = get(space[1])
    const n = get(profile?.N)
    check([1, 3, 4].includes(n), 'PDF 中的配置文件通道数异常')
    const bytes = stream(profile, 32 * mb),
      length = view(bytes).getUint32(0)
    check(length >= 128 && length <= bytes.length, 'PDF 中的 ICC 文件不完整')
    return { mode: n === 4 ? 4 : n, components: n, profile: bytes.subarray(0, length), fallback }
  }
  if (Array.isArray(space)) space = get(space[0])
  if (space === '/Lab') return { mode: 9, components: 3 }
  if (['/DeviceGray', '/CalGray'].includes(space)) return { mode: 1, components: 1 }
  if (['/DeviceRGB', '/CalRGB'].includes(space)) return { mode: 3, components: 3 }
  if (space === '/DeviceCMYK') return { mode: 4, components: 4 }
  throw Error('此 PDF 的颜色空间不能直接转为 PSD')
}
function pixels(pdf, obj, src, components) {
  const { width, height, depth } = src
  const { get, stream } = pdf
  const image = get(obj)
  check(
    image &&
      get(image.Width) === width &&
      get(image.Height) === height &&
      get(image.BitsPerComponent) === depth,
    'PDF 图像数据尺寸或位深不一致',
  )
  const size = (width * height * components * depth) / 8
  let data
  const filters = get(image.Filter)
  const filter = Array.isArray(filters) && filters.length === 1 ? get(filters[0]) : filters
  if (filter === '/DCTDecode' || filter === '/DCT') {
    check(depth === 8, 'JPEG 压缩的 PDF 合成图应为 8 位')
    const params = get(image.DecodeParms)
    const options = Array.isArray(params) ? get(params[0]) : params
    const transform = get(options?.ColorTransform)
    check(transform == null || transform === 0 || transform === 1, 'PDF JPEG 颜色变换不受支持')
    const decoded = decodeJpeg(stream(image, 128 * mb, true), transform ?? -1, { width, height, channels: components })
    check(decoded.width === width && decoded.height === height && decoded.channels === components,
      'PDF JPEG 尺寸或通道数不一致')
    data = decoded.data
  } else data = stream(image, size, false, () => {
    src.missingChecksum = true
  })
  check(data.length === size, 'PDF 画面或通道数据截断')
  return data
}
// Photoshop can reuse the print page's image names for its private
// spot channels. The first is not necessarily Im1 (text can consume
// several names), and Im10 must follow Im9 even in a sorted dictionary.
function spotImages(pdf, ink, count, src) {
  if (!count) return []
  const objects = pdf.get(ink.XObject)
  const keys = Object.keys(objects || {})
  check(
    keys.length === count && keys.every((k) => /^Im(?:0|[1-9][0-9]{0,9})$/.test(k)),
    'PDF 专色图像与印版数量或编号不一致',
  )
  keys.sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)))
  return keys.map((k) => pixels(pdf, objects[k], src, 1))
}
function planes(pdf, img, src) {
  const { width, height, depth, mode, components: n, alpha } = src
  const input = pixels(pdf, img, src, n)
  const count = width * height,
    size = (count * depth) / 8
  const opacity = alpha ? pixels(pdf, img.SMask, src, 1) : null
  const mask = opacity && view(opacity),
    wide = depth === 16,
    max = wide ? 65535 : 255
  const data = view(input)
  const output = Array.from({ length: n }, () => new Uint8Array(size))
  const channels = output.map(view)
  const mat = pdf.get(img.Matte) ?? pdf.get(pdf.get(img.SMask)?.Matte)
  const decode = pdf.get(img.Decode)
  const invert = output.map(
    (_, c) => Boolean(mode === 4) !== Boolean(decode && decode[c * 2] > decode[c * 2 + 1]),
  )
  const paper = output.map((_, c) => (mode === 9 && c ? (max + 1) / 2 : max))
  for (let i = 0, k = 0; i < count; i++) {
    const a = opacity ? (wide ? mask.getUint16(2 * i) : opacity[i]) : max
    for (let c = 0; c < n; c++, k++) {
      let v = wide ? data.getUint16(2 * k) : input[k]
      if (invert[c]) v = max - v
      if (opacity && !mat) v = Math.round(paper[c] + ((v - paper[c]) * a) / max)
      if (wide) channels[c].setUint16(2 * i, v)
      else output[c][i] = v
    }
  }
  if (opacity) output.push(opacity)
  return output
}
function timing(value) {
  const m = /^\(D:(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(?:Z|([+-])(\d\d)'?(\d\d)'?)?\)$/.exec(value)
  if (!m) return
  const t = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6])
  return m[7] ? t - (m[7] === '+' ? 1 : -1) * 60000 * (+m[8] * 60 + +m[9]) : t
}
export function photoshopPdf(pdf, pageNumber = 1) {
  const page = pdf.page(pageNumber - 1),
    get = pdf.get
  const entry = get(get(page.PieceInfo)?.AdobePhotoshop)
  const data = get(entry?.Private)
  if (!data?.CompositeImage || !data.StandardImageFileData) return
  const img = get(data.CompositeImage),
    width = get(img.Width),
    height = get(img.Height),
    depth = get(img.BitsPerComponent)
  dimensions(width, height)
  check([8, 16].includes(depth), '分层 PDF 需要 8 或 16 位通道')
  const { mode, components, profile, fallback } = colors(pdf, page, img)
  const alpha = !!img.SMask && get(img.SMask) !== '/None'
  const src = { width, height, depth, mode, components, alpha }
  const size = (width * height * depth) / 8
  const primary = components + Number(alpha)
  check(size * primary <= 500 * mb, 'PDF 展开后的图像过大')
  const warnings = []
  const declared = get(data.StandardImageFileLength)
  check(
    declared == null || (Number.isSafeInteger(declared) && declared >= 0 && declared <= 512 * mb),
    'PDF 的 Photoshop 图层长度异常',
  )
  const noteShortTrailer = () => { src.missingChecksum = true }
  const b = pdf.stream(data.StandardImageFileData, declared ?? 512 * mb, false, declared != null && noteShortTrailer)
  check(declared == null || b.length === declared, 'PDF 图层数据与声明长度不一致')
  const stream = tiffLayerStream(join([signature('Adobe Photoshop Document Data Block\0'), b]))
  check(!stream.psb, 'PDF 的图层块使用了不支持的 PSB 结构')
  const layer = stream.layer
  const hasLayers = !!(layer && layer.length >= 2 && view(b).getInt16(layer.data))
  check(hasLayers || !alpha, '透明 PDF 仅有合成图，请选择页面导入')
  let shortResources = false
  const holder = data.ImageResources ? pdf.stream(data.ImageResources, 96 * mb, false, () => {
    shortResources = true
    noteShortTrailer()
  }) : empty
  const original = join([be32(holder.length), holder]),
    s = { resources: 0, layerMask: original.length }
  const rows = resources(original, s)
  if (shortResources) check(rows.length && rows.every((r) => r.standard), 'PDF 的 Photoshop 资源表不完整')
  const extra = new Map()
  const has = (id) => rows.some((r) => r.standard && r.id === id)
  if (!has(1005)) extra.set(1005, resolution(width, height, get(page.MediaBox)))
  const untagged = rows.some((r) => r.standard && r.id === 1041 && r.payload[0])
  if (!has(1039) && profile && !(untagged && fallback)) extra.set(1039, profile)
  const metadata = page.Metadata ?? (pdf.pages === 1 ? pdf.catalog.Metadata : null)
  if (!has(1060) && metadata) extra.set(1060, pdf.stream(metadata, 32 * mb))
  let added = []
  const alphaBlocks = stream.blocks.filter((t) => t.key === 'Alph')
  check(alphaBlocks.length <= 1, 'PDF 具有多套附加通道')
  const ink = get(data.SpotChannels)
  const inks = ink ? get(ink.N) : 0
  check(
    Number.isInteger(inks) && inks >= 0 && inks <= 56 && (!inks || alphaBlocks.length),
    'PDF 专色记录缺失或损坏',
  )
  if (alphaBlocks.length) {
    const t = alphaBlocks[0],
      part = stream.bytes.subarray(t.data, t.end)
    check(t.length >= 8 && size * (primary + view(part).getUint32(4)) <= 512 * mb, 'PDF 通道数据过大')
    const spots = spotImages(pdf, ink, inks, src)
    const { planes, metadata } = readPdfChannels(part, src, spots)
    added = planes
    for (const [id, val] of metadata) extra.set(id, val)
    stream.blocks = stream.blocks.filter((v) => v !== t)
  }
  const lists = resourceSection(original, s, extra)
  const layers = tiffLayerSection({ ...src, opacity: alpha }, stream)
  const count = primary + added.length
  const header = [
    signature('8BPS'),
    be16(1),
    new Uint8Array(6),
    be16(count),
    be32(height),
    be32(width),
    be16(depth),
    be16(mode),
    colorModeBlock(depth),
  ]
  check(
    2 + size * count + [...header, ...lists, ...layers].reduce((v, item) => v + item.length, 0) <= 512 * mb,
    '转换后的 PSD 超过 512 MiB',
  )
  const psd = join([...header, ...lists, ...layers, be16(0), ...planes(pdf, img, src), ...added])
  if (src.missingChecksum)
    warnings.push('Photoshop PDF 内嵌数据的 ZIP 校验尾不完整。已核对结束标记、剩余校验字节和数据边界，请复核内容。')
  const last = get(page.LastModified),
    saved = get(entry.LastModified)
  if (last && saved && last !== saved) {
    const delta = timing(last) - timing(saved)
    if (!Number.isFinite(delta) || delta > 60000)
      warnings.push('PDF 的页面日期与图层存档不一致。打开的是存储的 Photoshop 图层，请另核对页面外观。')
  }
  return {
    psd,
    meta: {
      page: pageNumber,
      pages: pdf.pages,
      layered: true,
      records: hasLayers ? Math.abs(view(stream.bytes).getInt16(layer.data)) : 0,
      spots: inks,
    },
    warnings,
  }
}
export function openPdfLayers(input, page, openDocument) {
  const decoded = photoshopPdf(pdfObjects(input), page)
  check(decoded, '此 PDF 页没有 Photoshop 图层记录，请以页面、图像或智能对象方式导入')
  const doc = openDocument(decoded.psd)
  doc.pdf = decoded.meta
  doc.compatibility.warnings.push(...decoded.warnings)
  rememberPdf(doc.original, input)
  return doc
}
