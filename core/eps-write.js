import { inkProof } from './print-proof.js'
import { check, number, surface } from './surface.js'
import { signature as ascii, resources, be32, be16, resourceSection } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { serializeMetadata } from './channels.js'
import { displayCanvas } from './color-view.js'
import { parseHex } from './colors.js'
import { modeBytes, modeSource } from './mode-edit.js'
import { scanPSD } from './preserve.js'
import { compositePlanes, colorCount, unpackRows } from './merged.js'
import { renderDocument, saveDocument, openDocument } from './document.js'
import { pathClip } from './print-path.js'
import { originalEps } from './eps-read.js'
import { maxEps, psName } from './eps-bytes.js'
import { epsBody } from './eps-encode.js'
import { zipSync } from 'fflate'

const process = ['Cyan', 'Magenta', 'Yellow', 'Black']
const archive = (format) => ['dcs1', 'dcs2files'].includes(format)
const included = new Set([1028, 1034, 1035, 1058, 1059, 1060, 1061])
const ext = ['.eps', '.epsf', '.epsi']
export function epsExtension(format) {
  return archive(format) ? ['.zip'] : format === 'dcs2' ? ['.eps', '.dcs', '.dcs2'] : ext
}
function options(doc, settings) {
  const o = {
    format: 'eps',
    preview: 'none',
    encoding: 'binary',
    quality: 92,
    clip: !!doc.clippingPath,
    profile: true,
    metadata: false,
    ...settings,
  }
  check(['eps', 'dcs2', 'dcs2files', 'dcs1'].includes(o.format), '不支持的 EPS 或 DCS 类型')
  check(['none', 'epsi', 'tiff'].includes(o.preview), '未知 EPS 预览类型')
  check(['binary', 'hex', 'ascii85', 'jpeg'].includes(o.encoding), '未知 EPS 像素编码')
  check(!o.includeChannels || ['dcs2', 'dcs2files'].includes(o.format), '附加通道输出需要 DCS 2.0')
  check(o.format === 'eps' || o.encoding !== 'jpeg', '分色文件请使用二进制或十六进制')
  check(o.encoding === 'jpeg' || settings.quality == null, '只有 JPEG 压缩可指定品质')
  number(o.quality, 1, 100, true)
  number(o.resolution ?? doc.resolution ?? 72, 1, 32000)
  return o
}
function source(doc, o) {
  let bytes = modeSource(doc, saveDocument)
  let mode = doc.mode
  const dcs = o.format !== 'eps'
  if (dcs) {
    if (mode === 'Duotone') mode = 'Multichannel'
    if (!['CMYK', 'Multichannel'].includes(mode)) mode = 'CMYK'
    if (o.format === 'dcs1') check(mode === 'CMYK', 'DCS 1.0 只支持四个 CMYK 原色版')
  } else if (!['Grayscale', 'Bitmap', 'Lab', 'CMYK', 'RGB'].includes(mode) ||
    (o.encoding === 'jpeg' && !['Grayscale', 'CMYK', 'RGB'].includes(mode)))
    mode = 'RGB'
  const depth = mode === 'Bitmap' ? 1 : 8
  const conversions = []
  if (mode !== doc.mode || depth !== doc.depth) {
    check(o.convert, '此输出须转换为 ' + mode + ' / ' + depth + ' 位。请先转换副本或明确选择 convert')
    if (doc.mode === 'Multichannel' && mode !== doc.mode)
      throw Error('多通道稿请用 DCS 2.0 或先指定色版转换为 RGB')
    bytes = modeBytes(doc, { op: 'convertMode', mode, depth, flatten: true }, bytes)
    conversions.push(doc.mode + ' / ' + doc.depth + ' → ' + mode + ' / ' + depth)
    doc = openDocument(bytes)
  }
  const s = scanPSD(bytes),
    n = colorCount(s.mode),
    stride = Math.ceil((s.width * depth) / 8)
  check(stride * s.height * s.channels <= maxEps, 'EPS 原色版过大')
  const rows = resources(bytes, s)
  const list = compositePlanes(bytes, s).list
  const get = (i) => unpackRows(list[i], stride, s.height, s.psb)
  const base = Array.from({ length: n }, (_, i) => get(i))
  // PSD readers ignore hidden colors where the merged alpha is zero.
  // EPS has no alpha, so these must explicitly print as bare paper.
  if (s.hasMergedAlpha) {
    const alpha = get(n)
    if (alpha.includes(0))
      for (let c = 0; c < n; c++) {
        const plane = (base[c] = new Uint8Array(base[c]))
        const paper = s.mode === 9 && c ? 128 : 255
        for (let i = 0; i < alpha.length; i++) if (!alpha[i]) plane[i] = paper
      }
  }
  const extras = [],
    omitted = []
  if (dcs && mode === 'CMYK')
    for (let i = 0; i < 4; i++) extras.push({ name: process[i], plane: base[i], process: true })
  const first = n + Number(s.hasMergedAlpha)
  check(first + (doc.plates?.length || 0) === s.channels, '附加色版信息不完整，请检查原稿')
  for (const [i, p] of (doc.plates || []).entries()) {
    if (dcs && (p.kind === 'spot' || o.includeChannels)) {
      check(o.format !== 'dcs1', '稿件有专色，请使用 DCS 2.0 导出')
      extras.push({ ...p, plane: get(first + i) })
    } else omitted.push(p.name)
  }
  const profile = o.profile && s.mode !== 7 ? rows.find((r) => r.standard && r.id === 1039)?.payload : null
  const ppi = o.resolution ?? doc.resolution ?? 72
  const res = join([be32(Math.round(ppi * 65536)), be16(1), be16(1)])
  const md = new Map([[1005, join([res, res])]])
  if (dcs)
    for (const [key, value] of serializeMetadata({ plates: extras.filter((p) => !p.process) }, false))
      md.set(key, value)
  const blocks = rows
    .filter(
      (r) =>
        r.standard &&
        ((r.id >= 2000 && r.id < 2999) || (r.id === 2999 && o.clip) || (o.metadata && included.has(r.id))),
    )
    .map((r) => bytes.subarray(r.start, r.end))
  const r = join([be32(0), ...blocks])
  const data = join(resourceSection(r, { resources: 0, layerMask: r.length }, md).slice(1))
  const output = {
    width: s.width,
    height: s.height,
    mode: s.mode,
    planes: base,
    ppi,
    resources: data,
    profile,
    clip: o.clip ? pathClip(doc, true) : '',
    conversions,
    extras,
    omitted,
    depth,
    alpha: s.hasMergedAlpha,
  }
  if (dcs) {
    check(extras.length && extras.length <= 56, '请至少指定一个专色通道用于 DCS 2.0')
    const names = new Set()
    for (const p of extras) {
      check(
        !names.has(p.name) && p.name?.trim() && !/[\x00-\x1f\x7f]/.test(p.name),
        '分色名称为空、重复或无效',
      )
      check(p.process || s.mode === 7 || !process.includes(p.name), '请为专色使用有别于 CMYK 原色的名称')
      names.add(p.name)
    }
    const projected =
      (extras.length + (base.length || 3)) *
      s.width *
      s.height *
      (o.encoding === 'hex' ? 2.04 : o.encoding === 'ascii85' ? 1.28 : 1)
    check(projected <= maxEps, 'DCS 主文件和色版过大，请使用二进制或缩小图像')
    output.planes = proof(output)
    if (s.mode === 7) output.mode = 3
  }
  if (o.preview !== 'none') output.thumbnail = thumbnail(doc, output, dcs)
  return output
}

function alternate(hex) {
  const { r, g, b } = parseHex(hex)
  const max = Math.max(r, g, b)
  return max ? [1 - r / max, 1 - g / max, 1 - b / max, 1 - max / 255] : [0, 0, 0, 1]
}
// A DCS reader uses the original planes. Its composite proof also gives
// non-DCS print software an approximation of the named inks.
function proof({ width, height, planes, extras }) {
  const spots = extras.filter((p) => !p.process)
  if (!spots.length) return planes
  const image = planes.length
    ? planes.map((p) => new Uint8Array(p))
    : Array.from({ length: 3 }, () => new Uint8Array(width * height).fill(255))
  for (const p of spots) {
    const { r, g, b } = parseHex(p.color)
    const weights = planes.length ? alternate(p.color) : [1 - r / 255, 1 - g / 255, 1 - b / 255]
    for (let c = 0; c < image.length; c++) {
      const data = image[c],
        v = weights[c] / 255
      if (!v) continue
      for (let i = 0; i < data.length; i++) data[i] = Math.round(data[i] * (1 - (255 - p.plane[i]) * v))
    }
  }
  return image
}
function thumbnail(doc, src, dcs) {
  const w = src.width,
    h = src.height,
    scale = Math.min(1, 384 / w, 384 / h)
  const width = Math.max(1, Math.round(w * scale)),
    height = Math.max(1, Math.round(h * scale))
  const data = new Uint8Array(width * height * 3)
  if (dcs) {
    const [r, g, b, k] = src.planes
    for (let y = 0, p = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = Math.floor(((y + 0.5) * h) / height) * w + Math.floor(((x + 0.5) * w) / width),
          black = k ? k[i] / 255 : 1
        data[p++] = Math.round(r[i] * black)
        data[p++] = Math.round(g[i] * black)
        data[p++] = Math.round(b[i] * black)
      }
  } else {
    const ctx = surface(width, height).getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(displayCanvas(doc, renderDocument(doc)), 0, 0, width, height)
    const raw = ctx.getImageData(0, 0, width, height).data
    for (let i = 0, p = 0; i < raw.length; i += 4) for (let c = 0; c < 3; c++) data[p++] = raw[i + c]
  }
  return { width, height, data }
}

function dcsBytes(src, o, master) {
  const legacy = o.format === 'dcs1'
  const { width, height, clip, ppi } = src
  const plates = src.extras.map((p, i) => {
    const file = 'separation.' + (legacy ? 'CMYK'[i] : String(i + 1).padStart(3, '0') + '.eps')
    const bytes = epsBody(
      { width, height, mode: 1, planes: [p.plane], clip, ppi },
      { ...o, preview: 'none' },
    ).output()
    return { name: p.name, bytes, file, color: p.color, process: p.process }
  })
  const dec = (n) => String(n).padStart(10, '0')
  const index = (offset) => {
    const lines = []
    const custom = plates.filter((p) => !p.process)
    if (custom.length) {
      for (const [i, p] of custom.entries())
        lines.push((i ? '%%+ ' : '%%DocumentCustomColors: ') + psName(p.name))
      for (const [i, p] of custom.entries())
        lines.push(
          (i ? '%%+ ' : '%%CMYKCustomColor: ') +
            alternate(p.color)
              .map((v) => Number(v.toFixed(6)))
              .join(' ') +
            ' ' +
            psName(p.name),
        )
    }
    for (const p of plates) {
      const size = p.bytes.length
      if (legacy) lines.push('%%' + p.name + 'Plate: ' + p.file)
      else
        lines.push(
          '%%PlateFile: ' +
            psName(p.name) +
            ' EPS ' +
            (archive(o.format) ? 'Local ' + p.file : '#' + dec(offset) + ' ' + dec(size)),
        )
      offset += size
    }
    return ascii(lines.join('\n') + '\n')
  }
  const blank = index(0)
  if (!archive(o.format))
    return master.output(
      index(master.offset + blank.length),
      plates.map((p) => p.bytes),
    )
  const files = { 'separation.eps': master.output(blank) }
  for (const p of plates) files[p.file] = p.bytes
  check(Object.values(files).reduce((n, p) => n + p.length, 0) < maxEps, 'DCS 解包后超过 512 MiB')
  return zipSync(files, { level: 0, mtime: new Date(2000, 0, 1) })
}

export function checkedEps(doc, settings = {}, preflight = false) {
  if (settings.original) {
    const bytes = originalEps(doc)
    check(
      bytes && Object.keys(settings).length === 1,
      '仅未修改的 EPS 原件可以原样复制，不可指定其他转换选项',
    )
    return {
      bytes,
      proof: preflight ? inkProof(doc) : undefined,
      report: {
        original: true,
        format: doc.eps.format,
        plates: doc.eps.plates.map((p) => p.name),
        archive: doc.eps.archive,
      },
    }
  }
  const o = options(doc, settings),
    src = source(doc, o),
    dcs = o.format !== 'eps'
  const master = epsBody(src, o)
  const bytes = dcs ? dcsBytes(src, o, master) : master.output()
  check(bytes.length <= maxEps, 'EPS 文件包过大')
  const read = openDocument(bytes),
    s = scanPSD(read.original)
  const expected = dcs ? src.extras.map((p) => p.plane) : src.planes
  const readMode = dcs ? (src.extras[0].process ? 4 : 7) : src.mode
  check(
    s.width === src.width &&
      s.height === src.height &&
      s.mode === readMode &&
      s.depth === src.depth &&
      s.channels === expected.length,
    'EPS 回读模式、色版或尺寸不一致',
  )
  let verified = 0
  if (o.encoding !== 'jpeg') {
    const actual = compositePlanes(read.original, s).list
    const row = Math.ceil((s.width * s.depth) / 8)
    for (const [i, plane] of expected.entries()) {
      const other = unpackRows(actual[i], row, s.height, false)
      check(
        plane.length === other.length && plane.every((v, j) => other[j] === v),
        'EPS 回读像素不一致，通道 ' + (i + 1),
      )
      verified++
    }
  }
  if (dcs)
    check(
      src.extras.every((p, i) => p.name === read.eps.plates[i]?.name),
      'DCS 色版名称未通过回读',
    )
  const report = {
    format: read.eps.format,
    archive: archive(o.format),
    width: s.width,
    height: s.height,
    depth: s.depth,
    mode: read.mode,
    ppi: src.ppi,
    preview: o.preview,
    encoding: o.encoding,
    clip: !!src.clip,
    profile: !!src.profile,
    metadata: !!o.metadata,
    conversions: src.conversions,
    whiteMatte: src.alpha,
    omitted: src.omitted,
    plates: src.extras.map((p) => p.name),
    lossy: o.encoding === 'jpeg',
    verified,
    flattened: true,
  }
  return { bytes, report, proof: preflight ? inkProof(read) : undefined }
}
export const saveEps = (doc, o) => checkedEps(doc, o).bytes
