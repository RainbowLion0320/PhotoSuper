// File information in PNG, JPEG and WebP. Only add metadata to a newly
// encoded bitmap. Never attach a PSD layer table, thumbnail or image preview.
import { Inflate } from 'pako'
import crc32 from 'pako/lib/zlib/crc32.js'
import { check, dimensions } from './surface.js'
import { be16, be32, resources, signature, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { metadataRecords, exportInfo, fileInfo } from './file-info.js'
import { equalBytes, hex, iptcDigest } from './info-iptc.js'
import { patchExif, parseExif } from './info-exif.js'
import { parseXmp, patchXmp, jpegPackets, joinExtendedXmp } from './info-xmp.js'

const limit = 16 * 1024 * 1024
const code = (bytes, i, n = 4) => String.fromCharCode(...bytes.subarray(i, i + n))
const starts = (d, x) => d.length >= x.length && x.every((v, i) => d[i] === v)
const exifHeader = signature('Exif\0\0')
const xmpHeader = signature('http://ns.adobe.com/xap/1.0/\0')
const extendedHeader = signature('http://ns.adobe.com/xmp/extension/\0')
const irbHeader = signature('Photoshop 3.0\0')
const pngHeader = signature('XML:com.adobe.xmp\0')
const le32 = (n) => be32(n).reverse()
const padded = (d) => (d.length % 2 ? join([d, Uint8Array.of(0)]) : d)
const guid = (bytes) => hex(iptcDigest(bytes))
const psir = [1028, 1034, 1035, 1061]
const body = (d) => (starts(d, exifHeader) ? d.subarray(exifHeader.length) : d)
export const rasterInfoModes = ['none', 'rights', 'all']
function kind(bytes) {
  if (bytes[0] === 255 && bytes[1] === 216) return 'jpeg'
  if (bytes[0] === 137 && code(bytes, 1, 3) === 'PNG') return 'png'
  if (code(bytes, 0) === 'RIFF' && code(bytes, 8) === 'WEBP') return 'webp'
}
function add(records, id, value) {
  check(value.length <= limit, '图像元数据单项超过 16 MiB')
  check(!records.has(id) || equalBytes(records.get(id), value), '图像中存在重复且不同的元数据 · ' + id)
  records.set(id, new Uint8Array(value))
}
function readWebp(bytes, records) {
  const v = view(bytes)
  for (let p = 12; p + 8 <= bytes.length; ) {
    const type = code(bytes, p),
      length = v.getUint32(p + 4, true),
      end = p + 8 + length
    check(end <= bytes.length, 'WebP 元数据偏移越界')
    const data = bytes.subarray(p + 8, end)
    if (type === 'EXIF') add(records, 1058, body(data))
    if (type === 'XMP ') add(records, 1060, data)
    p = end + (length % 2)
  }
}
function readPng(bytes, records) {
  const v = view(bytes)
  let p = 8
  while (p + 12 <= bytes.length) {
    const start = p,
      length = v.getUint32(p),
      type = code(bytes, p + 4),
      data = bytes.subarray(p + 8, p + 8 + length)
    p += 12 + length
    check(p <= bytes.length, 'PNG 元数据偏移越界')
    if (type === 'IEND') break
    if (type !== 'eXIf' && !(type === 'iTXt' && starts(data, pngHeader))) continue
    check(
      length <= limit && crc32(0, bytes, length + 4, start + 4) === v.getInt32(p - 4),
      'PNG 元数据校验错误',
    )
    if (type === 'eXIf') {
      add(records, 1058, body(data))
      continue
    }
    const n = pngHeader.length,
      flag = data[n],
      lang = data.indexOf(0, n + 2),
      caption = data.indexOf(0, lang + 1)
    check(flag <= 1 && data[n + 1] === 0 && lang >= 0 && caption > lang, 'PNG iTXt 头无效')
    const packet = data.subarray(caption + 1)
    if (!flag) {
      add(records, 1060, packet)
      continue
    }
    const decoder = new Inflate({ chunkSize: 65536 })
    let total = 0
    const parts = []
    decoder.onData = (chunk) => {
      total += chunk.length
      check(total <= limit, 'PNG 压缩的 XMP 超过 16 MiB')
      parts.push(chunk)
    }
    check(decoder.push(packet, true) && decoder.ended && !decoder.err, 'PNG XMP 解压失败')
    add(records, 1060, join(parts))
  }
}
function readJpeg(bytes, records, art) {
  const v = view(bytes)
  const irb = [],
    chunks = []
  let p = 2,
    n = 0,
    extra = 0
  while (p + 4 <= bytes.length && bytes[p] === 255) {
    const marker = bytes[p + 1]
    if (marker === 255) {
      p++
      continue
    }
    if (marker === 218 || marker === 217) break
    if (marker === 1 || (marker >= 208 && marker <= 215)) {
      p += 2
      continue
    }
    const length = v.getUint16(p + 2),
      end = p + 2 + length
    check(length >= 2 && end <= bytes.length, 'JPEG 元数据段越界')
    const data = bytes.subarray(p + 4, end)
    p = end
    if (art && marker === 224 && data.length >= 12 && code(data, 0, 5) === 'JFIF\0') {
      const unit = data[7]
      if (unit === 1 || unit === 2) art.dpi = view(data).getUint16(8) * (unit === 1 ? 1 : 2.54)
    } else if (marker === 237 && starts(data, irbHeader)) {
      const value = data.subarray(irbHeader.length)
      n += value.length
      check(n <= limit * 2 && irb.length < 4096, 'JPEG 图像资源过多')
      irb.push(value)
    } else if (marker === 225) {
      if (starts(data, exifHeader)) {
        if (art) art.exif ??= body(data)
        add(records, 1058, body(data))
      }
      else if (starts(data, xmpHeader)) add(records, 1060, data.subarray(xmpHeader.length))
      else if (starts(data, extendedHeader)) {
        const offset = extendedHeader.length
        check(data.length > offset + 40, 'JPEG 扩展 XMP 头不完整')
        const key = code(data, offset, 32).toUpperCase(),
          size = view(data).getUint32(offset + 32),
          start = view(data).getUint32(offset + 36)
        const block = data.subarray(offset + 40)
        extra += block.length
        check(size <= limit && extra <= limit && chunks.length < 4096, 'JPEG 扩展 XMP 过大')
        chunks.push({ key, size, start, block })
      }
    }
  }
  if (irb.length) {
    const section = join([be32(n), ...irb])
    for (const r of resources(section, { resources: 0, layerMask: section.length })) {
      if (!r.standard) continue
      if (psir.includes(r.id) || [1058, 1059, 1060].includes(r.id)) add(records, r.id, r.payload)
      if (!art) continue
      if (r.id === 1005 && r.length === 16) art.resolution = view(r.payload).getUint32(0) / 65536
      if (r.id === 1025 || (r.id >= 2000 && r.id <= 2999))
        (art.paths ??= []).push(section.subarray(r.start, r.end))
    }
  }
  if (chunks.length) {
    const { key, size } = chunks[0]
    let next = 0
    for (const part of chunks.sort((a, b) => a.start - b.start)) {
      check(
        part.key === key && part.start === next && part.size === size,
        '扩展 XMP 存在重叠、断点或不同标识符',
      )
      next += part.block.length
    }
    const ext = join(chunks.map((c) => c.block))
    check(records.has(1060) && size === next && guid(ext) === key, 'JPEG 扩展 XMP 校验失败')
    records.set(1060, joinExtendedXmp(records.get(1060), key, ext))
  }
}
export function readRasterInfo(bytes, art) {
  const records = new Map()
  const reader = { webp: readWebp, jpeg: readJpeg, png: readPng }[kind(bytes)]
  reader?.(bytes, records, art)
  return records
}
export function attachRasterInfo(doc, bytes) {
  try {
    const map = readRasterInfo(bytes)
    if (!map.size) return doc
    for (const id of [1058, 1059, 1060]) {
      if (!map.has(id)) continue
      try {
        const data = map.get(id)
        const normalized =
          id === 1060
            ? patchXmp(parseXmp(data), { image: { width: doc.width, height: doc.height } })
            : patchExif(parseExif(data), { orientation: 1, image: doc })
        if (normalized) map.set(id, normalized)
      } catch (e) {
        doc.compatibility.warnings.push('图像元数据保留原样 · ' + e.message)
      }
    }
    doc.metadataSource = map
  } catch (e) {
    doc.compatibility.warnings.push('未能转入图像的文件简介，原稿请保留 · ' + e.message)
  }
  return doc
}
function segment(marker, data) {
  check(data.length <= 65533, 'JPEG 单段元数据过大，请改用 TIFF 或仅导出版权')
  return join([be16(0xff00 + marker), be16(data.length + 2), data])
}
function writeJpeg(bytes, map, width, height, layout) {
  const parts = []
  let p = 2
  if (bytes[2] === 255 && bytes[3] === 224) p = 4 + view(bytes).getUint16(4)
  if (map.has(1058)) parts.push(segment(225, join([exifHeader, map.get(1058)])))
  if (map.has(1060)) {
    const { main, ext, guid: key } = jpegPackets(map.get(1060), guid)
    parts.push(segment(225, join([xmpHeader, main])))
    if (ext)
      for (let i = 0; i < ext.length; i += 65458) {
        parts.push(
          segment(
            225,
            join([extendedHeader, signature(key), be32(ext.length), be32(i), ext.subarray(i, i + 65458)]),
          ),
        )
      }
  }
  const entries = layout ? [...layout] : []
  for (const id of psir) {
    const d = map.get(id)
    if (d) entries.push(signature('8BIM'), be16(id), be16(0), be32(d.length), padded(d))
  }
  if (entries.length) {
    const data = join(entries)
    check(data.length <= limit * 2, 'JPEG 图像资源过大')
    const max = 65533 - irbHeader.length
    for (let i = 0; i < data.length; i += max)
      parts.push(segment(237, join([irbHeader, data.subarray(i, i + max)])))
  }
  return join([bytes.subarray(0, p), ...parts, bytes.subarray(p)])
}
function writePng(bytes, map) {
  const parts = []
  const chunk = (type, data) => {
    const payload = join([signature(type), data])
    parts.push(be32(data.length), payload, be32(crc32(0, payload, payload.length, 0)))
  }
  if (map.has(1058)) chunk('eXIf', map.get(1058))
  if (map.has(1060)) chunk('iTXt', join([pngHeader, new Uint8Array(4), map.get(1060)]))
  check(code(bytes, 12) === 'IHDR' && view(bytes).getUint32(8) === 13, '缺少 PNG 文件头')
  return join([bytes.subarray(0, 33), ...parts, bytes.subarray(33)])
}
function writeWebp(bytes, map, width, height) {
  const header = code(bytes, 12) === 'VP8X'
  dimensions(width, height)
  const parts = []
  const flags =
    (header ? bytes[20] : code(bytes, 12) === 'VP8L' && bytes[24] & 16 ? 16 : 0) |
    (map.has(1058) ? 8 : 0) |
    (map.has(1060) ? 4 : 0)
  const chunk = (type, data) => parts.push(signature(type), le32(data.length), padded(data))
  chunk('VP8X', join([le32(flags), le32(width - 1).subarray(0, 3), le32(height - 1).subarray(0, 3)]))
  parts.push(bytes.subarray(header ? 30 : 12))
  if (map.has(1058)) chunk('EXIF', map.get(1058))
  if (map.has(1060)) chunk('XMP ', map.get(1060))
  const data = join([signature('WEBP'), ...parts])
  return join([signature('RIFF'), le32(data.length), data])
}
function recordsFor(doc, mode, width, height, profile, jpeg) {
  if (mode === 'rights') {
    const data = exportInfo(doc, 'rights')
    return new Map([[1060, data]])
  }
  const map = metadataRecords(doc)
  check(!map.has(1058) || !map.has(1059), '文档包含两份 EXIF，请选择仅版权或另存 PSD')
  if (map.has(1059)) map.set(1058, map.get(1059))
  if (map.has(1058)) {
    const data = map.get(1058),
      exif = parseExif(data)
    const clean = patchExif(exif, {
      orientation: 1,
      jpeg,
      remove: new Set(['thumbnails']),
      image: { width, height },
    })
    if (clean) map.set(1058, clean)
  }
  const src = map.has(1060) ? parseXmp(map.get(1060)) : undefined
  const fallback = {}
  const { fields } = fileInfo(doc)
  for (const [k, v] of Object.entries(fields)) if (!Object.hasOwn(src?.fields || {}, k)) fallback[k] = v
  const changed = patchXmp(src, {
    fields: fallback,
    remove: new Set(['thumbnails']),
    image: { width, height, profile },
  })
  if (changed || src) {
    const xml = (changed ? parseXmp(changed) : src).xml.replace(/^\s*<\?xml[^?]*\?>/, '')
    map.set(1060, new TextEncoder().encode(xml))
  }
  return map
}
export function embedRasterInfo(doc, bytes, mode = 'none', width = doc.width, height = doc.height, profile, layout) {
  check(rasterInfoModes.includes(mode), '图像文件简介导出选项无效')
  if (mode === 'none') return layout?.length ? writeJpeg(bytes, new Map(), width, height, layout) : bytes
  const writer = { png: writePng, jpeg: writeJpeg, webp: writeWebp }[kind(bytes)]
  check(writer, '仅可在 PNG、JPEG 和 WebP 中嵌入文件简介')
  const records = recordsFor(doc, mode, width, height, profile, writer === writeJpeg)
  if (!layout?.length && !records.has(1058) && !records.has(1060) && !psir.some((id) => records.has(id))) return bytes
  const out = writer(bytes, records, width, height, layout)
  const read = readRasterInfo(out)
  if (records.has(1060)) {
    const saved = parseXmp(read.get(1060)),
      expected = parseXmp(records.get(1060))
    for (const [k, v] of Object.entries(expected.fields))
      check(JSON.stringify(saved.fields[k]) === JSON.stringify(v), '图像 XMP 回读不一致 · ' + k)
  }
  if (records.has(1058)) check(equalBytes(read.get(1058), records.get(1058)), '图像 EXIF 回读不一致')
  if (writer === writeJpeg)
    for (const id of psir) check(equalBytes(read.get(id), records.get(id)), '图像 IPTC 回读不一致 · ' + id)
  return out
}
