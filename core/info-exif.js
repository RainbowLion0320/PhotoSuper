// Change the classic TIFF directory in place or move just its entry table.
// Camera data (especially MakerNote) can contain private file-relative
// offsets. Its contents and absolute locations must survive the operation.
import { readTiffIndex, fields, assembleTiff } from './tiff-ifd.js'
import { view } from './resources.js'
import { check } from './surface.js'

const texts = { 270: 'description', 315: 'authors', 33432: 'rights' }
const cameraNames = {
  271: 'Make',
  272: 'Model',
  274: 'Orientation',
  305: 'Software',
  306: 'DateTime',
  33434: 'ExposureTime',
  33437: 'FNumber',
  34850: 'ExposureProgram',
  34855: 'ISOSpeedRatings',
  36867: 'DateTimeOriginal',
  36868: 'DateTimeDigitized',
  36881: 'OffsetTimeOriginal',
  37380: 'ExposureBiasValue',
  37383: 'MeteringMode',
  37385: 'Flash',
  37386: 'FocalLength',
  40961: 'ColorSpace',
  40962: 'PixelXDimension',
  40963: 'PixelYDimension',
  41987: 'WhiteBalance',
  41989: 'FocalLengthIn35mmFilm',
  42032: 'CameraOwnerName',
  42033: 'SerialNumber',
  42035: 'LensMake',
  42036: 'LensModel',
  42037: 'LensSerialNumber',
}
const cap = 16 * 1024 * 1024
const even = (n) => n + (n % 2)
const rootOf = (bytes) => readTiffIndex(bytes).pages[0]
const pointers = new Set([330, 34665, 34853, 40965])
const asString = (b) => new TextDecoder().decode(b.subarray(0, 65536)).split('\0')[0].replace(/\r\n?/g, '\n')
function gpsData(d) {
  const value = (id) => d.num(id) + d.num(id, 0, 1) / 60 + d.num(id, 0, 2) / 3600
  const lat = d.text(1),
    lng = d.text(3)
  if (!['N', 'S'].includes(lat) || !['W', 'E'].includes(lng)) return
  const latitude = value(2) * (lat === 'N' ? 1 : -1),
    longitude = value(4) * (lng === 'E' ? 1 : -1)
  if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) return
  const res = { latitude, longitude }
  if (Number.isFinite(d.num(6))) res.altitude = d.num(6) * (d.num(5) === 1 ? -1 : 1)
  return res
}
export function parseExif(bytes) {
  check(bytes.length <= cap, 'EXIF 超过 16 MiB')
  const index = readTiffIndex(bytes),
    root = index.pages[0]
  const camera = {},
    fields = {},
    warnings = []
  const dirs = [root]
  if (root.num(34665)) dirs.push(index.directory(root.num(34665)))
  for (const d of dirs) {
    for (const [id, t] of d.tags) {
      if (cameraNames[id]) {
        const value = t.type === 2 ? d.text(id) : d.num(id)
        if (typeof value === 'string' || Number.isFinite(value)) camera[cameraNames[id]] = value
      } else if (texts[id] && d === root) {
        const text = asString(t.data)
        if (text) fields[texts[id]] = id === 315 ? [text] : text
      }
    }
  }
  const hasGps = !!root.num(34853)
  const gps = hasGps ? gpsData(index.directory(root.num(34853))) : undefined
  if (hasGps && !gps) warnings.push('EXIF GPS 目录中没有完整、有效的经纬度')
  return { index, root, camera, fields, gps, hasGps, warnings, thumbnail: !!index.pages[1]?.num(514) }
}
function gpsBytes(point, little, start) {
  const dir = fields(little)
  function fractions(id, list) {
    const data = new Uint8Array(8 * list.length),
      v = view(data)
    for (const [i, [n, d]] of list.entries()) {
      v.setUint32(i * 8, n, little)
      v.setUint32(i * 8 + 4, d, little)
    }
    dir.field(id, 5, data)
  }
  function dms(v) {
    const n = Math.round(Math.abs(v) * 3600000000)
    return [
      [Math.floor(n / 3600000000), 1],
      [Math.floor((n % 3600000000) / 60000000), 1],
      [n % 60000000, 1000000],
    ]
  }
  dir.field(0, 1, Uint8Array.of(2, 3, 0, 0))
  dir.ascii(1, point.latitude < 0 ? 'S' : 'N')
  fractions(2, dms(point.latitude))
  dir.ascii(3, point.longitude < 0 ? 'W' : 'E')
  fractions(4, dms(point.longitude))
  if (point.altitude !== undefined) {
    dir.field(5, 1, Uint8Array.of(point.altitude < 0 ? 1 : 0))
    fractions(6, [[Math.round(Math.abs(point.altitude) * 1000), 1000]])
  }
  const chunk = assembleTiff([dir], little)
  const table = rootOf(chunk),
    v = view(chunk)
  let p = 10
  for (const t of table.tags.values()) {
    if (t.data.length > 4) v.setUint32(p + 8, t.offset - 8 + start, little)
    p += 12
  }
  return chunk.subarray(8)
}
function entry(id, type, n, little, data, pointer) {
  const raw = new Uint8Array(12),
    v = view(raw)
  v.setUint16(0, id, little)
  v.setUint16(2, type, little)
  v.setUint32(4, n, little)
  if (pointer != null) v.setUint32(8, pointer, little)
  else raw.set(data, 8)
  return raw
}
// Validate the ranges before scrubbing the old payload. In particular,
// strip data or a private table must never alias the erased GPS bytes.
function protectedRanges(index, changes, noThumb) {
  const { bytes, pages, little } = index,
    v = view(bytes)
  const keep = [[0, 8]],
    erase = [],
    visited = new Set()
  function visit(d, discard = false) {
    check(!visited.has(d.offset) && visited.size < 32, 'EXIF 存在共用或循环目录，请改为移除整份 EXIF')
    visited.add(d.offset)
    const count = v.getUint16(d.offset, little)
    check(count === d.tags.size, '存在未知 EXIF 标签类型，请改为移除整份 EXIF')
    const list = discard ? erase : keep
    list.push([d.offset, d.offset + 6 + 12 * count])
    for (const [id, t] of d.tags) {
      const remove = discard || (d === pages[0] && changes.has(id))
      if (t.data.length > 4) (remove ? erase : keep).push([t.offset, t.offset + t.data.length])
      if (pointers.has(id)) {
        for (const pos of d.list(id, 32)) {
          if (!pos) continue
          const sub = index.directory(pos)
          check(!sub.next, 'EXIF 子目录指向其他页面，无法单独清除')
          visit(sub, remove)
        }
      }
    }
    for (const [offset, length] of [
      [513, 514],
      [273, 279],
      [324, 325],
    ]) {
      if (!d.raw(offset) && !d.raw(length)) continue
      const pos = d.list(offset, 4096),
        lens = d.list(length, 4096)
      check(pos.length === lens.length, 'EXIF 缩略图长度信息无效')
      for (let i = 0; i < pos.length; i++) if (lens[i]) list.push([pos[i], pos[i] + lens[i]])
    }
  }
  check(pages.length <= 32, 'EXIF 分页数过多')
  for (const page of pages) visit(page, noThumb && page !== pages[0])
  for (const list of [keep, erase])
    for (const [a, b] of list)
      check(
        Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= 0 && b >= a && b <= bytes.length,
        'EXIF 偏移超出范围',
      )
  keep.sort(([a], [b]) => a - b)
  let j = 0
  for (const [a, b] of erase.sort(([a], [b]) => a - b)) {
    while (j < keep.length && keep[j][1] <= a) j++
    check(j === keep.length || keep[j][0] >= b, 'EXIF 记录共用了数据，不能单独移除，请改为移除整份 EXIF')
  }
  const start = pages[0].offset,
    end = start + 6 + 12 * pages[0].tags.size
  check(keep.filter(([x, y]) => x < end && y > start).length === 1, 'EXIF 根目录与其他数据重叠')
  return erase
}
export function patchExif(
  src,
  {
    values = {},
    gps,
    remove = new Set(),
    policy = 'auto',
    warnings = [],
    orientation,
    image,
    jpeg = false,
    photoshop = false,
  } = {},
) {
  if (!src && !gps) return
  if (!src) src = parseExif(assembleTiff([fields()]))
  const { index, root } = src
  const { bytes, little } = index
  const changes = new Map()
  const noThumb = remove.has('thumbnails') && index.pages.length > 1
  if (noThumb)
    check(
      index.pages.length === 2 && index.pages[1].raw(513) && index.pages[1].raw(514),
      '未知 EXIF 从属图像，请显式移除整份 EXIF',
    )
  const encoder = new TextEncoder()
  for (const [key, name] of Object.entries(texts)) {
    const id = Number(key)
    const val = values[name]
    // A non-empty TIFF directory with no Artist can make Photoshop 27.4
    // drop creator #2 on save. Photoshop writes only the lead credit to
    // tag 315 (UTF-8, TIFF type 2) and keeps the full sequence in XMP.
    const lead = photoshop && id === 315 && val?.length
    if (!(name in values) || (!root.raw(id) && !lead)) continue
    const s = lead ? val[0] : Array.isArray(val) ? val.join(', ') : val
    if (!s) {
      changes.set(id, null)
      continue
    }
    if ((!lead || policy !== 'auto') && /[^\x00-\x7f]/.test(s)) {
      if (policy === 'strict') throw Error('旧 EXIF 署名、描述和版权仅支持 ASCII')
      warnings.push('旧 EXIF 无法完整表示 ' + name + '，移除过期副本')
      changes.set(id, null)
    } else changes.set(id, encoder.encode(s.replace(/\r?\n/g, '\r') + '\0'))
  }
  if (jpeg && !root.raw(531)) {
    const data = new Uint8Array(2)
    view(data).setUint16(0, 1, little)
    changes.set(531, { type: 3, data })
  }
  if (orientation && root.raw(274) && orientation !== root.num(274)) changes.set(274, orientation)
  if (gps || (remove.has('gps') && root.raw(34853))) changes.set(34853, gps || null)
  const updates = []
  if (image) {
    const dirs = [root]
    if (root.num(34665)) dirs.push(index.directory(root.num(34665)))
    for (const d of dirs)
      for (const [id, value] of [
        [256, image.width],
        [257, image.height],
        [40962, image.width],
        [40963, image.height],
      ]) {
        const tag = d.tags.get(id)
        if (!tag || d.num(id) === value) continue
        check(
          [3, 4].includes(tag.type) && tag.n === 1 && Number.isInteger(value) && value > 0 && value < 65536,
          'EXIF 像素尺寸格式无效',
        )
        const data = new Uint8Array(tag.type === 3 ? 2 : 4)
        if (tag.type === 3) view(data).setUint16(0, value, little)
        else view(data).setUint32(0, value, little)
        if (d === root) changes.set(id, { type: tag.type, data })
        else updates.push([tag.offset, data])
      }
  }
  if (!changes.size && !noThumb && !updates.length) return
  check(!index.big, '暂不能单独改写 BigTIFF EXIF 目录')
  const erase = protectedRanges(index, changes, noThumb)
  const table = new Map()
  let p = root.offset + 2
  for (const id of root.tags.keys()) {
    table.set(id, bytes.subarray(p, p + 12))
    p += 12
  }
  let size = even(bytes.length)
  const parts = []
  for (const [id, value] of changes) {
    if (value === null) {
      table.delete(id)
      continue
    }
    if (id === 531 || id === 256 || id === 257 || id === 40962 || id === 40963) {
      table.set(id, entry(id, value.type, 1, little, value.data))
      continue
    }
    if (id === 274) {
      const t = new Uint8Array(2)
      view(t).setUint16(0, value, little)
      table.set(id, entry(id, 3, 1, little, t))
      continue
    }
    const gpsTag = id === 34853,
      body = gpsTag ? gpsBytes(value, little, size) : value
    table.set(
      id,
      entry(id, gpsTag ? 4 : 2, gpsTag ? 1 : body.length, little, body, body.length > 4 ? size : null),
    )
    if (body.length > 4) {
      parts.push([size, body])
      size += even(body.length)
    }
  }
  let start = root.offset
  if (table.size > root.tags.size) {
    start = size
    size += 6 + table.size * 12
  }
  check(size <= cap && table.size <= 4096, '修改后的 EXIF 超过写入上限')
  const out = new Uint8Array(size),
    v = view(out)
  out.set(bytes)
  for (const [a, b] of erase) out.fill(0, a, b)
  out.fill(0, root.offset, p + 4)
  for (const [offset, part] of [...parts, ...updates]) out.set(part, offset)
  v.setUint32(4, start, little)
  v.setUint16(start, table.size, little)
  p = start + 2
  for (const [, raw] of [...table].sort(([a], [b]) => a - b)) {
    out.set(raw, p)
    p += 12
  }
  if (!noThumb) v.setUint32(p, root.next, little)
  parseExif(out)
  return out
}
