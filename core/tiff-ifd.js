// Read offsets relative to the TIFF header, including for subdirectories.
import { check } from './surface.js'
import { view } from './resources.js'

const sizes = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4, 0, 0, 8, 8, 8]
export const maxTiff = 512 * 1024 * 1024
const aligned = (n) => n + (n % 2)
export const isTiff = (bytes) =>
  bytes.length >= 8 &&
  ((bytes[0] === 73 && bytes[1] === 73 && bytes[3] === 0 && (bytes[2] === 42 || bytes[2] === 43)) ||
    (bytes[0] === 77 && bytes[1] === 77 && bytes[2] === 0 && (bytes[3] === 42 || bytes[3] === 43)))

export function readTiffIndex(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  check(isTiff(bytes) && bytes.length <= maxTiff, '文件没有有效的 TIFF 头或超过 512 MiB')
  const v = view(bytes),
    little = bytes[0] === 73
  const u16 = (p) => v.getUint16(p, little),
    u32 = (p) => v.getUint32(p, little)
  const big = u16(2) === 43
  if (big) check(bytes.length >= 16 && u16(4) === 8 && u16(6) === 0, '无法识别 BigTIFF 偏移格式')
  const countSize = big ? 8 : 2,
    ptr = big ? 8 : 4,
    stride = 4 + ptr * 2
  const u64 = (p) => {
    const x = Number(v.getBigUint64(p, little))
    check(Number.isSafeInteger(x), 'BigTIFF 偏移或长度超出安全范围')
    return x
  }
  const pointer = big ? u64 : u32
  const pages = [],
    cache = new Map()
  let total = 0
  function directory(offset) {
    if (cache.has(offset)) return cache.get(offset)
    check(offset >= ptr * 2 && offset + countSize <= bytes.length, 'TIFF 图像目录偏移越界')
    const count = big ? u64(offset) : u16(offset)
    total += count
    check(count <= 4096 && total <= 100000 && cache.size < 4096, 'TIFF 目录条目过多')
    const end = offset + countSize + count * stride
    check(end + ptr <= bytes.length, 'TIFF 目录长度越界')
    const tags = new Map()
    for (let p = offset + countSize; p < end; p += stride) {
      const id = u16(p),
        type = u16(p + 2),
        n = pointer(p + 4),
        size = sizes[type]
      if (!size) continue
      const length = n * size
      const value = p + 4 + ptr
      const at = length <= ptr ? value : pointer(value)
      check(at + length <= bytes.length, 'TIFF 标签数据越界 · ' + id)
      check(!tags.has(id), '存在重复的 TIFF 标签 · ' + id)
      tags.set(id, { id, type, n, data: bytes.subarray(at, at + length), offset: at, little })
    }
    function num(id, fallback, i = 0) {
      const t = tags.get(id)
      if (!t || i >= t.n) return fallback
      check(i >= 0 && Number.isInteger(i), 'TIFF 元素位置无效')
      const p = t.offset + i * sizes[t.type]
      switch (t.type) {
        case 1:
        case 7:
          return bytes[p]
        case 3:
          return u16(p)
        case 4:
        case 13:
          return u32(p)
        case 5:
          return u32(p) / u32(p + 4)
        case 6:
          return v.getInt8(p)
        case 8:
          return v.getInt16(p, little)
        case 9:
          return v.getInt32(p, little)
        case 10:
          return v.getInt32(p, little) / v.getInt32(p + 4, little)
        case 11:
          return v.getFloat32(p, little)
        case 12:
          return v.getFloat64(p, little)
        case 16:
        case 18:
          return u64(p)
        case 17:
          return Number(v.getBigInt64(p, little))
        default:
          throw Error('TIFF 标签数值类型无效 · ' + id)
      }
    }
    function list(id, max = 65536) {
      const n = tags.get(id)?.n || 0
      check(n <= max, 'TIFF 数值个数超出范围 · ' + id)
      return Array.from({ length: n }, (_, i) => num(id, null, i))
    }
    function raw(id) {
      return tags.get(id)?.data
    }
    function text(id) {
      const data = raw(id)
      if (!data) return
      return new TextDecoder().decode(data.subarray(0, 2048)).split('\0')[0]
    }
    const page = { offset, tags, num, raw, list, text, little, big, next: pointer(end) }
    cache.set(offset, page)
    return page
  }
  const seen = new Set()
  for (let p = pointer(ptr); p; ) {
    check(!seen.has(p) && pages.length < 1024, 'TIFF 页码存在循环或超过 1024 页')
    const d = directory(p)
    pages.push(d)
    seen.add(p)
    p = d.next
  }
  check(pages.length, 'TIFF 文件没有页面')
  return { bytes, little, big, pages, directory }
}
export function pageList(input) {
  const { pages } = readTiffIndex(input)
  return pages.map((p, i) => ({
    page: i + 1,
    name: p.text(285),
    width: p.num(256),
    height: p.num(257),
    bits: p.num(258, 1),
    channels: p.num(277, 1),
    orientation: p.num(274, 1),
    photometric: p.num(262),
    layered: !!p.raw(37724),
    thumbnail: !!(p.num(254, 0) & 1),
  }))
}

// Encode a regular TIFF within the editor size limit. Offset tables are
// prepared before emission so that the file can be streamed or re-opened.
export function fields(little = false) {
  const tags = new Map()
  const field = (id, type, data) => {
    check(data instanceof Uint8Array && data.length % sizes[type] === 0, 'TIFF 标签字节长度无效 · ' + id)
    tags.set(id, { id, type, data })
  }
  const ints = (id, values, wide = false) => {
    const list = typeof values === 'number' ? [values] : values,
      size = wide ? 4 : 2
    const data = new Uint8Array(size * list.length),
      v = view(data)
    for (let i = 0; i < list.length; i++) {
      const n = list[i]
      if (wide) v.setUint32(4 * i, n, little)
      else v.setUint16(2 * i, n, little)
    }
    field(id, wide ? 4 : 3, data)
    return data
  }
  const ratio = (id, x) => {
    const data = new Uint8Array(8),
      v = view(data),
      den = 10000
    v.setUint32(0, Math.round(x * den), little)
    v.setUint32(4, den, little)
    field(id, 5, data)
  }
  const ascii = (id, text) => field(id, 2, new TextEncoder().encode(text + '\0'))
  const add = (id, dir) => {
    const ptr = ints(id, 0, true)
    tags.get(id).child = dir
    return ptr
  }
  return { tags, little, field, ints, ratio, ascii, add }
}
export function assembleTiff(pages, little = false) {
  check(pages.length > 0 && pages.length <= 1024, 'TIFF 需要 1 至 1024 页')
  let cursor = 8
  const entries = []
  const layout = (dir, depth = 0) => {
    check(depth < 6 && dir.little === little && dir.tags.size <= 4096, 'TIFF 目录格式错误')
    const { segments, tiles } = dir
    if (segments) {
      dir.ints(
        tiles ? 325 : 279,
        segments.map((p) => p.length),
        true,
      )
      dir.pointers = dir.ints(tiles ? 324 : 273, new Uint32Array(segments.length), true)
    }
    const tags = [...dir.tags.values()].sort((a, b) => a.id - b.id)
    const start = cursor
    cursor += 6 + tags.length * 12
    const entry = { start, tags, segments, next: 0, locations: [] }
    entries.push(entry)
    for (const t of tags) {
      if (t.child) view(t.data).setUint32(0, layout(t.child, depth + 1).start, little)
      if (t.data.length > 4) {
        t.location = cursor
        cursor += aligned(t.data.length)
      }
    }
    if (segments) {
      const offsets = view(dir.pointers)
      for (let i = 0; i < segments.length; i++) {
        entry.locations.push(cursor)
        offsets.setUint32(i * 4, cursor, little)
        cursor += aligned(segments[i].length)
      }
    }
    check(cursor <= maxTiff, 'TIFF 输出将超过 512 MiB')
    return entry
  }
  let previous
  for (const page of pages) {
    const entry = layout(page)
    if (previous) previous.next = entry.start
    previous = entry
  }
  const out = new Uint8Array(cursor),
    v = view(out)
  out[0] = out[1] = little ? 73 : 77
  v.setUint16(2, 42, little)
  v.setUint32(4, 8, little)
  for (const { start, tags, segments, next, locations } of entries) {
    v.setUint16(start, tags.length, little)
    let p = start + 2
    for (const { id, type, data, location } of tags) {
      v.setUint16(p, id, little)
      v.setUint16(p + 2, type, little)
      v.setUint32(p + 4, data.length / sizes[type], little)
      if (data.length <= 4) out.set(data, p + 8)
      else {
        v.setUint32(p + 8, location, little)
        out.set(data, location)
      }
      p += 12
    }
    v.setUint32(p, next, little)
    if (segments) segments.forEach((s, i) => out.set(s, locations[i]))
  }
  return out
}
export function reorientField(tag, little) {
  const size = tag.type === 5 || tag.type === 10 ? 4 : sizes[tag.type]
  if (tag.little === little || size === 1) return tag.data
  const data = new Uint8Array(tag.data)
  for (let i = 0; i < data.length; i += size) data.subarray(i, i + size).reverse()
  return data
}
