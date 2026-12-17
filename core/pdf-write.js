import { pathClip } from './print-path.js'
import { check, number } from './surface.js'
import { pdfWriter, literal, nameToken, dec, array } from './pdf-writer.js'
import { pdfObjects } from './pdf-objects.js'
import { pdfChannels, pdfBlock } from './pdf-channels.js'
import { scanPSD } from './preserve.js'
import { photoshopTiffLayers, tiffLayerStream } from './tiff-layers.js'
import { predictTiff } from './tiff-compression.js'
import { samplesForTiff } from './tiff-write.js'
import { colorCount, compositePlanes, unpackRows } from './merged.js'
import { resources, be16, signature, view } from './resources.js'
import { concatBytes as join, planeBytes } from './channel-bytes.js'
import { originalPage, copyPageGraphics } from './pdf-preserve.js'
import { originalPdf } from './pdf-layers.js'
import { saveDocument, openDocument, renderDocument } from './document.js'
import { verifyReopened } from './audit.js'
import { modeSource } from './mode-edit.js'
import { displayCanvas } from './color-view.js'
import { profileOf } from './color-profile.js'
import { parseHex } from './colors.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { encodeJpeg } from './jpeg-codec.js'
import { searchText } from './pdf-text.js'

const mb = 1048576
const excluded = new Set([1006, 1007, 1039, 1045, 1053, 1060, 1077])
const singleKeys = new Set(['MTrn', 'Mtrn', 'Mt16', 'Mt32', 'Alph'])
export const pdfCanLayer = (d) =>
  !d.psb && ['Grayscale', 'RGB', 'CMYK', 'Lab'].includes(d.mode) && [8, 16].includes(d.depth)
const modelName = {
  1: '/DeviceGray',
  3: '/DeviceRGB',
  4: '/DeviceCMYK',
  9: '[/Lab <</WhitePoint [0.9642 1 0.8249]/Range [-128 127 -128 127]>>]',
}
const digest = (b) => bytesToHex(sha256(b))
function pack(planes, { width, height, depth }) {
  const out = new Uint8Array(width * height * planes.length * (depth / 8))
  const size = planes[0].length
  if (depth === 8) {
    for (let i = 0, k = 0; i < size; i++) for (let c = 0; c < planes.length; c++) out[k++] = planes[c][i]
  } else {
    for (let i = 0, k = 0; i < size; i += 2)
      for (let c = 0; c < planes.length; c++) {
        out[k++] = planes[c][i]
        out[k++] = planes[c][i + 1]
      }
  }
  return out
}

function encodedLayers(bytes, s, block) {
  const tiff = photoshopTiffLayers(bytes, s, false)
  if (!tiff) return block || new Uint8Array()
  const stream = tiffLayerStream(tiff)
  check(!stream.blocks.some((b) => b.key === 'Alph'), 'PSD 中已有独立 Alph 记录，无法重打包，建议附加源稿')
  const chunks = []
  for (const b of stream.blocks) {
    if (singleKeys.has(b.key)) continue
    let data = stream.bytes.subarray(b.data, b.end)
    if (b === stream.layer) {
      // The soft mask carries transparency. Photoshop uses a positive
      // count and excludes padding bytes from the layer block size.
      const n = s.records.length
      const end = s.records.at(-1).dataEnd - s.recordStart
      data = join([be16(n), data.subarray(2, end)])
    }
    chunks.push(pdfBlock(b.key, data))
  }
  if (block) chunks.push(block)
  return join(chunks)
}
function nativeSource(doc, b, s, needStraight, needMatted) {
  const { width, height, depth, mode, hasMergedAlpha: alpha } = s
  const components = colorCount(mode),
    n = components + Number(alpha)
  const size = width * height * (depth / 8)
  check(size * s.channels <= 512 * mb, 'PDF 的通道展开后超过 512 MiB')
  const index = resources(b, s)
  const bytes = (id) => index.find((row) => row.standard && row.id === id)?.payload
  const profile = bytes(1039)
  const source = { width, height, depth, mode, alpha, components, profile, xmp: bytes(1060), index }
  const start = alpha ? components : -1
  if (needMatted || !needStraight) {
    const planes = compositePlanes(b, s).list.map((o) => unpackRows(o, width * (depth / 8), height, s.psb))
    source.extra = planes.slice(n)
    source.matted = planes.slice(0, components)
    if (mode === 4) source.matted = source.matted.map((p) => Uint8Array.from(p, (b) => 255 - b))
    if (alpha) source.opacity = planes[start]
  }
  if (needStraight) {
    const data = samplesForTiff(doc, b, s, components)
    const raw = (p) => planeBytes(p, depth, width, height)
    source.straight = data.slice(0, components).map((p, i) => {
      if (mode === 9 && i) for (let j = 0; j < p.length; j++) p[j] ^= 1 << (depth - 1)
      return raw(p)
    })
    if (alpha) source.opacity = raw(data[start])
    source.extra ??= data.slice(n).map(raw)
  }
  source.straight ??= source.matted
  return source
}
function rgbSource(doc) {
  const { width, height } = doc
  const picture = displayCanvas(doc, renderDocument(doc))
  const raw = picture.getContext('2d').getImageData(0, 0, width, height).data
  const channels = Array.from({ length: 4 }, () => new Uint8Array(width * height))
  let alpha = false
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    for (let c = 0; c < 4; c++) channels[c][i] = raw[p + c]
    if (raw[p + 3] !== 255) alpha = true
  }
  return {
    width,
    height,
    depth: 8,
    mode: 3,
    components: 3,
    profile: profileOf('srgb').bytes,
    alpha,
    opacity: alpha ? channels[3] : undefined,
    straight: channels.slice(0, 3),
  }
}
function colorSpace(w, src, profiles) {
  const profile = src.profile
  if (!profile || src.mode === 9) return modelName[src.mode]
  const key = digest(profile)
  if (!profiles.has(key)) {
    const ref = w.stream(`/N ${src.components}/Alternate ${modelName[src.mode]}`, profile)
    profiles.set(key, w.object('[/ICCBased ' + ref + ']'))
  }
  return profiles.get(key)
}
function image(w, src, planes, model, opts = {}) {
  const { width, height, depth } = src
  const n = planes.length
  const parts = `/Type /XObject/Subtype /Image/Name /X/Width ${width}/Height ${height}/BitsPerComponent ${depth}/ColorSpace ${model} ${opts.mask ? '/SMask ' + opts.mask : ''} ${opts.extra || ''}`
  const data = pack(planes, src)
  if (opts.quality) {
    check(depth === 8 && [1, 3, 4].includes(src.mode) && n === src.mode,
      'JPEG 页面压缩需要 8 位灰度、RGB 或 CMYK，可先转为 sRGB')
    // Store Adobe-style inverted CMYK and declare the transfer explicitly.
    // Only the visible page is lossy. PieceInfo gets its own ZIP composite.
    const decode = n === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : ''
    if (n === 4) for (let i = 0; i < data.length; i++) data[i] ^= 255
    const encoded = encodeJpeg({ width, height, data, channels: n }, { quality: opts.quality })
    return w.stream(parts + ' /Filter /DCTDecode' + decode, encoded, false)
  }
  // Some readers misdecode both color and soft masks at 16 bits with
  // TIFF predictor 2. Flate without differencing preserves every sample.
  if (depth === 16) return w.stream(parts, data)
  predictTiff(data, 2, depth, n, width, false, false)
  return w.stream(
    parts + ` /DecodeParms <</Predictor 2/Columns ${width}/Colors ${n}/BitsPerComponent ${depth}>>`,
    data,
  )
}
function photoInfo(w, b, s, src, mask, model, visible, channels) {
  const imageData = encodedLayers(b, s, channels.block)
  const layers = w.stream('', imageData)
  const matte = src.mode === 4 ? [0, 0, 0, 0] : src.mode === 9 ? [100, 0, 0] : Array(src.components).fill(1)
  const composite =
    visible || image(w, src, src.matted, model, { mask, extra: mask ? '/Matte ' + array(matte) : '' })
  const resources = []
  for (const row of src.index)
    if (!row.standard || !excluded.has(row.id)) resources.push(b.subarray(row.start, row.end))
  const res = w.stream('', join(resources))
  const inks = channels.spots.map((v, i) => '/Im' + (i + 1) + ' ' + image(w, src, [v], '/DeviceGray'))
  const spots = inks.length ? `/SpotChannels <</N ${inks.length}/XObject <<${inks.join(' ')}>>>>` : ''
  return w.object(
    `<</CompositeImage ${composite}/EmbedFonts true/ExportCrispy true/RoundTrip true/SaveTransparency true/UseTextOutlines false/ImageResources ${res}/StandardImageFileData ${layers}/StandardImageFileLength ${imageData.length}${spots}>>`,
  )
}
// A named separation preserves the ink plane in the print stream. A
// viewer without the ink uses a tint approximation of its screen colour.
function spotImages(w, src, channels, doc) {
  const plates = (doc.plates || []).filter((p) => p.kind === 'spot'),
    images = []
  const names = new Set()
  for (let i = 0; i < plates.length; i++) {
    const p = plates[i]
    check(!names.has(p.name) && !['All', 'None'].includes(p.name), '专色名称重复或保留，请在通道面板修改')
    names.add(p.name)
    const { r, g, b } = parseHex(p.color)
    const alt = array([r / 255, g / 255, b / 255])
    const func = `<</FunctionType 2/Domain [0 1]/C0 [1 1 1]/C1 ${alt}/N 1>>`
    const model = `[/Separation ${nameToken(p.name)} /DeviceRGB ${func}]`
    const ref = image(w, src, [channels.spots[i]], model, { extra: '/Decode [1 0]' })
    images.push('/Ink' + (i + 1) + ' ' + ref)
  }
  return images
}
function marks(x, y, w, h, offset) {
  const list = ['q 0 G 0.25 w']
  const segment = (x, y, u, v) => list.push(`${dec(x)} ${dec(y)} m ${dec(u)} ${dec(v)} l S`)
  for (const i of [-1, 1])
    for (const j of [-1, 1]) {
      const a = x + (i > 0 ? w : 0),
        b = y + (j > 0 ? h : 0)
      segment(a + i * (offset + 3), b, a + i * (offset + 16), b)
      segment(a, b + j * (offset + 3), a, b + j * (offset + 16))
    }
  return list.join('\n') + '\nQ\n'
}
function embedded(w, b, index) {
  const name = 'PhotoSuper-' + String(index + 1).padStart(4, '0') + (b[5] === 2 ? '.psb' : '.psd')
  const file = w.stream(
    `/Type /EmbeddedFile/Subtype /image#2Fvnd.adobe.photoshop/Params <</Size ${b.length}>>`,
    b,
    false,
  )
  const spec = w.object(
    `<</Type /Filespec/F(${name})/UF ${literal(name)}/AFRelationship /Source/EF <</F ${file}/UF ${file}>>/Desc ${literal('Editable source')}/PhotoSuperHash (${digest(b)})>>`,
  )
  return { name, spec }
}

function writePage(ctx, entry, o, index) {
  const { w, root, profiles, attached, summary, date } = ctx
  const { doc, name } = entry
  const source = modeSource(doc, saveDocument),
    s = scanPSD(source)
  const valid = [1, 3, 4, 9].includes(s.mode) && [8, 16].includes(s.depth)
  check(
    !o.layers || pdfCanLayer(doc),
    '保留 Photoshop 图层需要 8 或 16 位 RGB、灰度、Lab 或 CMYK 的 PSD。其他模式可选择附加分层源稿。',
  )
  const n = colorCount(s.mode)
  const old = originalPage(doc, source, s, o)
  const native = valid
    ? nativeSource(doc, source, s, !old && !!s.hasMergedAlpha && !o.srgb, !!o.layers)
    : null
  const src = !native || o.srgb ? rgbSource(doc) : native
  const model = colorSpace(w, src, profiles)
  const alpha = src.opacity ? image(w, src, [src.opacity], '/DeviceGray') : null
  const shown = old
    ? null
    : image(w, src, src.straight, model, {
        mask: alpha,
        quality: o.compression === 'jpeg' ? o.quality : null,
      })
  const nativeMask = () =>
    native === src ? alpha : native.opacity ? image(w, native, [native.opacity], '/DeviceGray') : null
  const channels = native && (o.layers || o.spots) ? pdfChannels(doc, s, native.extra, n) : { spots: [] }
  check(!o.spots || native, '分色输出需要 8 或 16 位灰度、RGB、Lab 或 CMYK 文档')
  const inks = o.spots ? spotImages(w, native, channels, doc) : []
  const edit = o.layers
    ? photoInfo(
        w,
        source,
        s,
        native,
        nativeMask(),
        colorSpace(w, native, profiles),
        src === native && !alpha && o.compression === 'zip' ? shown : null,
        channels,
      )
    : null
  const xmp =
    o.metadata || o.layers
      ? (native?.xmp ?? resources(source, s).find((r) => r.id === 1060 && r.standard)?.payload)
      : null
  const meta = xmp?.length ? w.stream('/Type /Metadata/Subtype /XML', xmp, false) : null
  const attachedBytes =
    o.attach && (doc.compositeIncomplete || doc.versionInfo?.hasRealMergedData === false)
      ? saveDocument(doc)
      : source
  const af = o.attach ? embedded(w, attachedBytes, index) : null
  if (af) attached.push(af)
  const ppi = o.resolution || doc.resolution || 72
  const width = (72 * src.width) / ppi,
    height = (72 * src.height) / ppi
  const bleed = o.bleed || 0,
    outer = o.marks ? 20 : 0,
    trim = outer + bleed
  check(
    width > bleed * 2 && height > bleed * 2 && width + outer * 2 <= 14400 && height + outer * 2 <= 14400,
    'PDF 页尺寸超出范围，请调整分辨率、出血或图像大小',
  )
  const trimWidth = width - bleed * 2,
    trimHeight = height - bleed * 2
  const media = array([0, 0, width + 2 * outer, height + 2 * outer])
  const bleedBox = array([outer, outer, width + outer, height + outer])
  const trimBox = array([trim, trim, trim + trimWidth, trim + trimHeight])
  const text = o.searchable
    ? searchText(w, doc, { height: src.height, scale: 72 / ppi, offset: outer, clip: o.clip })
    : null
  const fields = [`/Type /Page/Parent ${root}`]
  if (old) fields.push(...copyPageGraphics(w, old))
  else {
    fields.push(
      `/MediaBox ${media}/CropBox ${media}/TrimBox ${trimBox}/BleedBox ${bleedBox}/ArtBox ${trimBox}/Rotate 0`,
    )
    const inkSpace = inks.length
      ? '/ExtGState <</Over <</Type /ExtGState/OP true/op true/OPM 1/BM /Multiply>>>>'
      : ''
    fields.push(
      `/Resources <</ProcSet [/PDF /ImageB /ImageC${text?.operators ? ' /Text' : ''}]${text?.resources || ''}/XObject <</Im0 ${shown} ${inks.join(' ')}>>${inkSpace}>>`,
    )
    const extras = inks.length ? '/Over gs\n' + inks.map((_, i) => '/Ink' + (i + 1) + ' Do\n').join('') : ''
    const commands = `q\n${dec(width)} 0 0 ${dec(height)} ${outer} ${outer} cm\n${o.clip ? pathClip(doc) : ''}/Im0 Do\n${extras}Q\n${text?.operators || ''}${o.marks ? marks(trim, trim, trimWidth, trimHeight, bleed) : ''}`
    fields.push('/Contents ' + w.stream('', signature(commands)))
  }
  if (edit)
    fields.push(
      `/LastModified (${date})/PieceInfo <</AdobePhotoshop <</LastModified (${date})/Private ${edit}>>>>`,
    )
  if (meta) fields.push('/Metadata ' + meta)
  if (af) fields.push('/AF [' + af.spec + ']')
  const title = name || 'Page ' + (index + 1)
  summary.push({
    title,
    width: src.width,
    height: src.height,
    depth: src.depth,
    mode: src.mode === 1 ? 'Grayscale' : src.mode === 3 ? 'RGB' : src.mode === 4 ? 'CMYK' : 'Lab',
    ppi,
    points: [width, height],
    layered: !!edit,
    pagePreserved: !!old,
    attachment: af?.name,
    spotPlates: inks.length,
    ...(text ? { searchable: text.stats } : {}),
  })
  return { page: w.object('<<' + fields.join('\n') + '>>'), meta, title, source: attachedBytes }
}

function options(o) {
  for (const key of ['layers', 'attach', 'metadata', 'srgb', 'clip', 'marks', 'spots', 'preservePage', 'searchable'])
    if (o[key] != null) check(typeof o[key] === 'boolean', '无效 PDF 参数 ' + key)
  const compression = o.compression || 'zip'
  check(['zip', 'jpeg'].includes(compression), 'PDF 压缩方式无效')
  if (o.resolution != null) number(o.resolution, 1, 32000)
  return {
    ...o,
    compression,
    quality: number(o.quality ?? 92, 1, 100, true),
    bleed: number(o.bleed ?? 0, 0, 1440),
  }
}
export function pdfBook(inputs, settings = {}) {
  check(inputs.length > 0 && inputs.length <= 256, '一次可写入 1–256 页 PDF')
  const o = options(settings)
  const w = pdfWriter(),
    root = w.reserve()
  const date = 'D:' + new Date().toISOString().slice(0, 10).replace(/-/g, '')
  const ctx = { w, root, date, profiles: new Map(), attached: [], summary: [] }
  const pages = []
  let budget = 0
  for (let i = 0; i < inputs.length; i++) {
    const page = writePage(ctx, inputs[i], o, i)
    budget += page.source.length
    if (o.layers || o.attach) check(budget <= 512 * mb, '可编辑页面的展开总量超过 512 MiB')
    pages.push({ page: page.page, title: page.title, meta: page.meta, hash: digest(page.source) })
  }
  w.object(`<</Type /Pages/Count ${pages.length}/Kids [${pages.map((p) => p.page).join(' ')}]>>`, root)
  const catalog = ['/Type /Catalog/Pages ' + root]
  if (ctx.attached.length) {
    catalog.push(
      '/Names <</EmbeddedFiles <</Names [' +
        ctx.attached.map((a) => '(' + a.name + ') ' + a.spec).join(' ') +
        ']>>>>',
    )
    catalog.push('/AF [' + ctx.attached.map((a) => a.spec).join(' ') + ']')
  }
  if (pages.length === 1 && pages[0].meta) catalog.push('/Metadata ' + pages[0].meta)
  if (pages.length > 1) {
    const outlines = w.reserve(),
      links = pages.map(() => w.reserve())
    for (let i = 0; i < pages.length; i++) {
      const prev = i ? '/Prev ' + links[i - 1] : '',
        next = links[i + 1] ? '/Next ' + links[i + 1] : ''
      w.object(
        `<</Title ${literal(pages[i].title)}/Parent ${outlines}${prev}${next}/Dest [${pages[i].page} /Fit]>>`,
        links[i],
      )
    }
    w.object(`<</Type /Outlines/Count ${pages.length}/First ${links[0]}/Last ${links.at(-1)}>>`, outlines)
    catalog.push('/Outlines ' + outlines)
  }
  const info = w.object(
    `<</Producer (PhotoSuper)/CreationDate (${date})/Title ${literal(o.title || pages[0].title)}>>`,
  )
  const bytes = w.finish(w.object('<<' + catalog.join(' ') + '>>'), info)
  const pdf = pdfObjects(bytes)
  check(pdf.pages === inputs.length, '保存后的 PDF 页数不匹配')
  for (let i = 0; i < pages.length; i++) {
    const page = pdf.page(i)
    const contents = pdf.get(page.Contents)
    for (const stream of Array.isArray(contents) ? contents : [contents])
      check(pdf.stream(stream, mb * 64, true).length > 0, '空的 PDF 页面')
    if (o.attach) check(digest(attachedSource(pdf, i + 1)) === pages[i].hash, 'PDF 附件校验失败')
    if (o.layers) verifyReopened(inputs[i].doc, openDocument(bytes, { page: i + 1 }))
  }
  return { bytes, pages: ctx.summary }
}
export function attachedSource(pdf, pageNumber) {
  const { get } = pdf
  const list = get(pdf.page(pageNumber - 1).AF)
  const file =
    Array.isArray(list) && list.map(get).find((f) => f?.AFRelationship === '/Source' && f.PhotoSuperHash)
  check(file, '当前页面没有 PhotoSuper 附加的分层源稿')
  const data = pdf.stream(get(file.EF)?.F)
  check(file.PhotoSuperHash === '(' + digest(data) + ')', '附加的分层源稿校验失败')
  return data
}
export function checkedPdf(doc, settings = {}, pageOnly = false) {
  const original = originalPdf(doc)
  if (original && !pageOnly && !Object.values(settings).some((v) => v != null))
    return { bytes: original, reopened: doc, original: true }
  check(pageOnly || !doc.pdf?.layered || doc.pdf.pages === 1, '请明确选择另存当前页或使用多页 PDF 导出')
  const layers = settings.layers ?? true
  const { bytes, pages } = pdfBook([{ doc }], { ...settings, layers })
  const reopened = layers
    ? openDocument(bytes)
    : settings.attach
      ? openDocument(attachedSource(pdfObjects(bytes), 1))
      : undefined
  return { bytes, pages, reopened }
}
