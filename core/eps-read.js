// Decode the *data* advertised by Photoshop's ImageData comment. There
// is deliberately no PostScript interpreter or file resolver in this module.
import { check, dimensions } from './surface.js'
import { resources, resourceSection, be16, be32, signature, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { serializeMetadata } from './channels.js'
import { maxEps, container, hexBlock, readHex, lines, unquote, isEps } from './eps-bytes.js'
import { dcsFiles } from './eps-archive.js'
import { isTiff } from './tiff-ifd.js'
import { decodeJpeg } from './jpeg-codec.js'
import { un85 } from './eps-ascii.js'

const mb = 1048576
const process = ['Cyan', 'Magenta', 'Yellow', 'Black']
const known = new WeakMap()
export const epsSource = (doc) => doc.eps && known.get(doc.original)
export const originalEps = (doc) => !doc.dirty && epsSource(doc)
const empty = new Uint8Array(0)
const box = (v) => {
  const values = v.split(/\s+/).map(Number)
  if (values.length === 4 && values.every(Number.isFinite) && values[2] > values[0] && values[3] > values[1])
    return values
}
const basename = (value) => value.split(/[\\/:]/).at(-1)
const validName = (s) => s && s.length <= 255 && !/[\x00-\x1f\x7f]/.test(s)
function plate(s) {
  const m = /^(\((?:[^\\()]|\\.)*\)|[^\s(]+)\s+EPS\s+(?:#(\d+)\s+(\d+)|Local\s+(.+))$/i.exec(s)
  check(m, '此 DCS 分色引用不是内嵌或本地 EPS')
  const name = unquote(m[1])
  return m[4] ? { name, file: basename(unquote(m[4])) } : { name, offset: +m[2], size: +m[3] }
}
function custom(s) {
  const m = /^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.+)$/.exec(s)
  if (!m) return
  const [c, mj, y, k] = m.slice(1, 5).map(Number)
  if (![c, mj, y, k].every((v) => v >= 0 && v <= 1)) return
  return [
    unquote(m[5]),
    '#' +
      [c, mj, y]
        .map((v) =>
          Math.round(255 * (1 - v) * (1 - k))
            .toString(16)
            .padStart(2, '0'),
        )
        .join(''),
  ]
}
function fields(value) {
  const m = /^(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+"(.{1,512})"$/.exec(value)
  check(m, 'EPS %ImageData 结构不完整')
  const [width, height, depth, space, pad, block, encoding] = m.slice(1, 8).map(Number)
  dimensions(width, height)
  const components = space === 2 ? 3 : space
  const stride = Math.ceil((width * depth) / 8),
    n = stride * height * (components + pad)
  check(
    space >= 1 && space <= 4 && (depth === 8 || (depth === 1 && space === 1)),
    'EPS 仅支持位图、灰度、Lab、RGB 或 CMYK',
  )
  check(pad <= 56 && n <= maxEps && (block === 1 || block === stride), 'EPS 行尺寸或附加通道异常')
  check(encoding >= 1 && encoding <= 7, '不支持此 EPS 像素编码')
  const mode = space === 2 ? 9 : depth === 1 ? 0 : space
  return { width, height, depth, mode, pad, block, components, stride, n, encoding, marker: m[8] }
}
export function epsDirectory(bytes) {
  const { data, tiff, wmf, offset = 0 } = container(bytes)
  const input = lines(data)
  const info = { data, tiff, wmf, offset, plates: [], inks: new Map() }
  let last,
    header = true
  for (;;) {
    const raw = input.line()
    if (raw === null) break
    const line = raw.trim()
    if (info.image && line === info.image.marker) {
      info.start = input.pos
      break
    }
    if (!line) continue
    if (/^%%(?:Trailer|EOF|BeginDocument)\b/.test(line)) break
    if (!info.image && /^%%Begin(?:Binary|Data):/.test(line)) break
    if (line[0] !== '%') {
      if (!info.image && (!header || input.pos > mb)) break
      if (line.includes('/Decode')) {
        const m = /\/Decode\s*\[([-\d. \t+]+)\]/.exec(line)
        if (m) {
          // Adobe writes two branches: a color Decode array followed by
          // a one-component fallback. Never overwrite the former with the latter.
          const values = m[1].trim().split(/\s+/).map(Number)
          if (values.length === info.image?.components * 2 ||
              (!info.decode && values.length <= 8)) info.decode = values
        }
      }
      if (line.includes('/DCTDecode')) info.jpeg = true
      if (line.includes('/ASCII85Decode')) info.a85 = true
      continue
    }
    if (/^%%EndComments\b/.test(line)) {
      header = false
      continue
    }
    const m = /^%{1,2}([a-zA-Z]+):\s*(.*)$/.exec(line)
    const cont = /^%%\+\s+(.+)$/.exec(line)
    if (!m && !cont) continue
    const key = m ? m[1] : last,
      v = m ? m[2] : cont[1]
    last = key
    if (key === 'BeginPhotoshop') {
      check(!info.resources, 'EPS Photoshop 资源重复')
      info.resources = hexBlock(input, /^%+EndPhotoshop\b/, 64 * mb, Number(v))
    } else if (key === 'BeginICCProfile') {
      check(!info.profile, 'EPS ICC 配置文件重复')
      info.profile = hexBlock(input, /^%+EndICCProfile\b/, 32 * mb)
    } else if (key === 'BeginPreview') {
      const [width, height, depth] = v.split(/\s+/).map(Number)
      dimensions(width, height)
      check([1, 2, 4, 8].includes(depth) && !info.preview, 'EPSI 预览位深或数量异常')
      const bytes = hexBlock(input, /^%+EndPreview\b/, 40 * mb, Math.ceil((width * depth) / 8) * height)
      info.preview = { width, height, depth, bytes }
    } else if (key === 'ImageData') {
      check(!info.image, 'EPS 内含多张图像，不能选择单个数据块')
      info.image = fields(v)
      info.jpeg = info.image.encoding >= 3 && info.image.encoding <= 6
    } else if (key === 'HiResBoundingBox') info.preciseBox = box(v)
    else if (key === 'BoundingBox') info.box = box(v)
    else if (key === 'Title') info.title = v.slice(0, 512)
    else if (key === 'Creator') info.creator = v.slice(0, 512)
    else if (key === 'PlateFile') info.plates.push(plate(v))
    else if (/^(?:Cyan|Magenta|Yellow|Black)Plate$/.test(key)) {
      info.dcs1 = true
      info.plates.push({ name: key.slice(0, -5), file: basename(unquote(v)) })
    } else if (key === 'CMYKCustomColor') {
      const pair = custom(v)
      if (pair) info.inks.set(...pair)
    }
    check(info.plates.length <= 56 && info.inks.size <= 56, 'DCS 最多支持 56 张色版')
  }
  if (info.image) check(info.start != null, '找不到 EPS 像素数据起点')
  const used = new Set(),
    ext = !!info.plates[0]?.file
  check(!info.dcs1 || info.plates.length === 4, 'DCS 1.0 需要四色分色文件')
  for (const p of info.plates) {
    check(validName(p.name) && !used.has(p.name), '分色名称为空、重复或无效')
    used.add(p.name)
    check(ext === !!p.file, 'DCS 不可同时引用分离和内嵌色版')
    if (ext) check(validName(p.file), 'DCS 分色文件名无效')
    else
      check(
        p.offset >= offset + input.pos && p.size > 0 && p.offset + p.size <= offset + data.length,
        'DCS 色版偏移或长度异常',
      )
  }
  if (info.plates.length && !ext) {
    const sorted = info.plates.slice().sort((a, b) => a.offset - b.offset)
    for (let i = 1; i < sorted.length; i++)
      check(sorted[i - 1].offset + sorted[i - 1].size <= sorted[i].offset, 'DCS 色版数据重叠')
    info.data = info.data.subarray(0, sorted[0].offset - offset)
  }
  return info
}

function previewImage({ width, height, depth, bytes }) {
  const stride = Math.ceil((width * depth) / 8),
    max = (1 << depth) - 1,
    gray = new Uint8Array(width * height)
  for (let y = 0, p = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const b = bytes[y * stride + Math.floor((x * depth) / 8)]
      gray[p++] = Math.round(255 * (1 - ((b >> (8 - depth - ((x * depth) % 8))) & max) / max))
    }
  return { width, height, mode: 1, depth: 8, planes: [gray] }
}
function readImage(info) {
  const { width, height, depth, mode, encoding, stride, n, pad, block, components } = info.image
  const { data, start, decode } = info
  const total = components + pad,
    size = stride * height
  let raw
  if (info.jpeg) {
    check([1, 3, 4].includes(mode) && depth === 8 && !pad, 'JPEG EPS 需要 8 位灰度、RGB 或 CMYK')
    const encoded =
      data[start] === 255 && data[start + 1] === 216 ? data.subarray(start) : un85(data, start, 128 * mb)
    const img = decodeJpeg(encoded, -1, { width, height, channels: components })
    check(img.width === width && img.height === height && img.channels === components,
      'EPS 中的 JPEG 尺寸或通道数不一致')
    raw = img.data
  } else if (encoding === 7) {
    raw = un85(data, start, n)
    check(raw.length === n, 'EPS ASCII85 像素不完整')
  } else if (encoding === 1) {
    check(start + n <= data.length, 'EPS 二进制像素截断')
    raw = data.subarray(start, start + n)
  } else raw = readHex(data, n, start)
  const planes = []
  for (let c = 0; c < components; c++) {
    const plane = new Uint8Array(size)
    if ((block === 1 || info.jpeg) && total > 1) {
      for (let i = 0, p = c; i < size; i++, p += total) plane[i] = raw[p]
    } else {
      for (let y = 0, p = c * stride; y < height; y++, p += stride * total)
        plane.set(raw.subarray(p, p + stride), y * stride)
    }
    const reverse = Boolean(decode?.length === components * 2 && decode[2 * c] > decode[2 * c + 1])
    if ((mode === 4 || mode === 0) !== reverse) {
      for (let i = 0; i < plane.length; i++) plane[i] ^= 255
    }
    planes.push(plane)
  }
  return { width, height, depth, mode, planes }
}

function documentBytes(info, { width, height, depth, mode, planes, extras }) {
  const raw = info.resources || empty,
    b = join([be32(raw.length), raw]),
    s = { resources: 0, layerMask: b.length }
  const rows = resources(b, s),
    edits = new Map()
  const payload = (id) => rows.find((p) => p.standard && p.id === id)?.payload
  const [x, y, r, t] = info.preciseBox || info.box || []
  function res(pixels, extent) {
    const ppi = (pixels * 72) / extent
    return join([be32(Math.round((ppi >= 1 && ppi <= 32000 ? ppi : 72) * 65536)), be16(1), be16(1)])
  }
  if (!payload(1005)) edits.set(1005, join([res(width, r - x), res(height, t - y)]))
  if (info.profile && mode !== 7 && !payload(1039)) {
    const len = info.profile.length >= 128 ? view(info.profile).getUint32(0) : 0
    check(len >= 128 && len <= info.profile.length, 'EPS 的 ICC 配置文件长度异常')
    edits.set(1039, info.profile.slice(0, len))
  }
  if (extras) {
    const names = payload(1045),
      display = payload(1077)
    const md = serializeMetadata({ plates: extras }, false)
    const wanted = md.get(1045)
    const same = names && wanted && names.length === wanted.length && wanted.every((c, i) => c === names[i])
    if (!same || display?.length !== 4 + extras.length * 13) for (const [key, v] of md) edits.set(key, v)
    if (mode === 7) edits.set(1039, null)
  }
  check(planes.length <= 56, 'DCS 色版数量超出限制')
  const head = [
    signature('8BPS'),
    be16(1),
    new Uint8Array(6),
    be16(planes.length),
    be32(height),
    be32(width),
    be16(depth),
    be16(mode),
    be32(0),
    ...resourceSection(b, s, edits),
    be32(0),
    be16(0),
  ]
  check([...head, ...planes].reduce((s, b) => s + b.length, 0) <= maxEps, 'EPS 解码超出 512 MiB')
  return join([...head, ...planes])
}
function separations(info, bytes, files) {
  const map = new Map(),
    seen = new Set()
  let width, height
  for (const p of info.plates) {
    const part = p.file ? files?.get(p.file) : bytes.subarray(p.offset, p.offset + p.size)
    check(part && isEps(part), '缺少 DCS 色版 ' + p.name + '，请将主文件和全部色版放在同一 ZIP 包中')
    check(!seen.has(part), '多个色版使用了相同文件')
    seen.add(part)
    const one = epsDirectory(part)
    check(
      one.image?.depth === 8 && one.image.mode === 1 && !one.plates.length,
      'DCS 每张色版应为 8 位灰度 EPS',
    )
    width ??= one.image.width
    height ??= one.image.height
    check(width === one.image.width && height === one.image.height, 'DCS 各色版尺寸不一致')
    check(width * height * info.plates.length <= maxEps, 'DCS 展开后超出 512 MiB')
    map.set(p.name, readImage(one).planes[0])
  }
  const cmyk = process.every((k) => map.has(k) && !info.inks.has(k))
  const rest = [...map.keys()].filter((k) => !cmyk || !process.includes(k))
  const planes = (cmyk ? [...process, ...rest] : rest).map((name) => map.get(name))
  const colors = ['#00ffff', '#ff00ff', '#ffff00', '#000000']
  const extras = rest.map((name, i) => ({
    name,
    kind: 'spot',
    id: i + 1,
    opacity: 1,
    color: info.inks.get(name) || colors[process.indexOf(name)] || '#000000',
  }))
  return { width, height, depth: 8, mode: cmyk ? 4 : 7, planes, extras }
}

export const isEpsArchive = (b) => b.length >= 4 && view(b).getUint32(0) === 0x504b0304
function archive(bytes) {
  const files = dcsFiles(bytes),
    masters = []
  for (const b of files.values()) {
    check(isEps(b), 'DCS 文件包中存在非 EPS 文件')
    const item = epsDirectory(b)
    if (item.plates.length) masters.push(b)
  }
  check(masters.length === 1, '请选择只含一套 DCS 主文件和分色的 ZIP')
  const info = epsDirectory(masters[0])
  check(
    info.plates.every((v) => v.file) && files.size === 1 + info.plates.length,
    'DCS 包与主文件列出的色版数量不符',
  )
  return { source: masters[0], files, info }
}
export const epsEncoding = (info) =>
  info.jpeg
    ? 'jpeg'
    : info.image?.encoding === 7
      ? 'ascii85'
      : info.image?.encoding === 1
        ? 'binary'
        : info.image
          ? 'hex'
          : undefined
export function openEps(input, options, open) {
  const zipped = isEpsArchive(input)
  const { source, files, info } = zipped
    ? archive(input)
    : { source: input, files: options.epsFiles, info: epsDirectory(input) }
  const separable = info.plates.length > 0
  const preview = options.epsPreview === true
  let doc
  if (preview) {
    if (info.tiff) {
      check(isTiff(info.tiff), 'EPS TIFF 预览标识无效')
      doc = open(info.tiff)
      delete doc.tiff
    } else if (info.preview) doc = open(documentBytes(info, previewImage(info.preview)))
    else throw Error('该 EPS 没有内置 TIFF 或 EPSI 预览')
  } else {
    check(
      separable || info.image,
      '此 EPS 没有可直接读取的 Photoshop 像素。矢量稿请先转为 PDF，内置预览可单独打开',
    )
    const img = separable ? separations(info, source, files) : readImage(info)
    doc = open(documentBytes(info, img))
  }
  doc.eps = {
    format: separable ? (info.dcs1 ? 'DCS 1.0' : 'DCS 2.0') : 'EPS',
    title: info.title,
    creator: info.creator,
    box: info.preciseBox || info.box,
    encoding: epsEncoding(info),
    preview: info.tiff ? 'tiff' : info.preview ? 'epsi' : info.wmf ? 'wmf' : 'none',
    previewOnly: preview,
    archive: zipped,
    plates: info.plates,
  }
  if (preview) doc.compatibility.warnings.push('仅打开嵌入预览，未读取印刷数据。请勿用于交付印刷。')
  else {
    if (zipped || !info.plates.some((p) => p.file)) known.set(doc.original, input)
    doc.compatibility.warnings.push(
      '按 EPS 像素或分色打开。不会执行 PostScript 程序，调整后导出 EPS 会重新生成印刷指令。',
    )
  }
  return doc
}
