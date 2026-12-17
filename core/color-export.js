// Replace ICC data before delivering a raster export. Pixel values must
// already belong to this profile. Keep unrelated metadata and data chunks.
import { deflate, Inflate } from 'pako'
import crc32 from 'pako/lib/zlib/crc32.js'
import { check, dimensions } from './surface.js'
import { be16, be32, signature, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { iccFile, maxProfileSize, profileOf } from './color-profile.js'
import { displayCanvas } from './color-view.js'

const code = (b, s, n = 4) => String.fromCharCode(...b.subarray(s, s + n))
const le32 = (n) => be32(n).reverse()
function inflate(data) {
  const decoder = new Inflate({ chunkSize: 65536 })
  let n = 0
  const parts = []
  decoder.onData = (part) => {
    n += part.byteLength
    check(n <= maxProfileSize, '压缩配置超过 16 MiB')
    parts.push(part)
  }
  check(decoder.push(data, true) && decoder.ended && !decoder.err, 'PNG 颜色配置压缩数据无效')
  return join(parts)
}
function png(bytes, profile) {
  let pos = 8,
    seen = false
  const v = view(bytes),
    parts = [bytes.subarray(0, 8)]
  while (pos + 12 <= bytes.length) {
    const start = pos,
      len = v.getUint32(pos),
      tag = code(bytes, pos + 4)
    pos += 12 + len
    check(pos <= bytes.length, 'PNG 区块长度错误')
    if (profile === undefined) {
      if (tag === 'iCCP') {
        const d = bytes.subarray(start + 8, pos - 4),
          end = d.indexOf(0)
        check(end > 0 && end <= 79 && d[end + 1] === 0, '无效的 PNG 颜色配置')
        return iccFile(inflate(d.subarray(end + 2)))
      }
      if (tag === 'sRGB') return profileOf('srgb')
      if (tag === 'IDAT') break
      continue
    }
    if (['iCCP', 'sRGB', 'gAMA', 'cHRM', 'cICP'].includes(tag)) continue
    parts.push(bytes.subarray(start, pos))
    if (tag === 'IHDR') {
      check(!seen, 'PNG 中包含重复文件头')
      seen = true
      if (!profile) continue
      const payload = join([signature('iCCPICC Profile'), Uint8Array.of(0, 0), deflate(profile.bytes)])
      parts.push(be32(payload.length - 4), payload, be32(crc32(0, payload, payload.length, 0)))
    }
    if (tag === 'IEND') break
  }
  if (profile !== undefined) {
    check(seen, 'PNG 文件头缺失')
    return join(parts)
  }
}
function jpeg(bytes, profile) {
  let frameMode
  const v = view(bytes),
    parts = [bytes.subarray(0, 2)],
    packets = new Map()
  let pos = 2,
    count = 0,
    total = 0
  while (pos + 4 <= bytes.length && bytes[pos] === 255) {
    if (bytes[pos + 1] === 255) {
      pos++
      continue
    }
    const tag = bytes[pos + 1]
    if (tag === 218 || tag === 217) break
    const len = v.getUint16(pos + 2),
      end = pos + 2 + len
    check(len >= 2 && end <= bytes.length, 'JPEG 元数据长度错误')
    if (tag >= 0xc0 && tag <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(tag) && len >= 8)
      frameMode = { 1: 'Grayscale', 3: 'RGB', 4: 'CMYK' }[bytes[pos + 9]]
    if (tag === 226 && len >= 16 && code(bytes, pos + 4, 12) === 'ICC_PROFILE\0') {
      if (profile === undefined) {
        const id = bytes[pos + 16],
          n = bytes[pos + 17]
        check(id > 0 && id <= n && (!count || n === count) && !packets.has(id), 'ICC 片段序号错误')
        count = n
        packets.set(id, bytes.subarray(pos + 18, end))
        total += len - 16
        check(total <= maxProfileSize, 'ICC 片段过大')
      }
    } else if (profile !== undefined) parts.push(bytes.subarray(pos, end))
    pos = end
  }
  if (profile === undefined) {
    if (!count) return
    check(packets.size === count, 'ICC 片段不完整')
    return iccFile(join(Array.from({ length: count }, (_, i) => packets.get(i + 1))))
  }
  if (!profile) return join([...parts, bytes.subarray(pos)])
  check(frameMode && frameMode === profile.mode, 'JPEG 颜色模式与 ICC 配置不一致')
  const size = 65519,
    n = Math.ceil(profile.bytes.length / size)
  check(n <= 255, 'JPEG ICC 配置过大')
  const headers = []
  for (let i = 0; i < n; i++) {
    const chunk = profile.bytes.subarray(size * i, size * (i + 1))
    headers.push(
      be16(0xffe2),
      be16(chunk.length + 16),
      signature('ICC_PROFILE\0'),
      Uint8Array.of(i + 1, n),
      chunk,
    )
  }
  // Some decoders collect the sequence only before the frame header.
  parts.splice(parts[1]?.[1] === 224 ? 2 : 1, 0, ...headers)
  parts.push(bytes.subarray(pos))
  return join(parts)
}
function webp(bytes, profile, w, h) {
  const v = view(bytes),
    parts = []
  let flags = 0,
    header
  for (let pos = 12; pos + 8 <= bytes.length; ) {
    const type = code(bytes, pos),
      n = v.getUint32(pos + 4, true),
      end = pos + 8 + n
    check(end <= bytes.length, 'WebP 区块越界')
    if (type === 'ICCP') {
      if (profile === undefined) return iccFile(bytes.subarray(pos + 8, end))
    } else if (type === 'VP8X') {
      check(n === 10, '扩展 WebP 文件头长度错误')
      header = new Uint8Array(bytes.subarray(pos + 8, end))
    } else {
      if (type === 'ALPH' || (type === 'VP8L' && n >= 5 && bytes[pos + 12] & 16)) flags |= 16
      if (type === 'EXIF') flags |= 8
      if (type === 'XMP ') flags |= 4
      if (type === 'ANIM') flags |= 2
      parts.push(bytes.subarray(pos, end + (n % 2)))
    }
    pos = end + (n % 2)
  }
  if (profile === undefined) return
  if (!profile) {
    if (header) header[0] &= ~32
    const data = join([signature('WEBP'), ...(header ? [signature('VP8X'), le32(10), header] : []), ...parts])
    return join([signature('RIFF'), le32(data.length), data])
  }
  if (!header) {
    dimensions(w, h)
    header = join([le32(flags), le32(w - 1).subarray(0, 3), le32(h - 1).subarray(0, 3)])
  }
  header[0] |= 32
  const data = join([
    signature('WEBPVP8X'),
    le32(10),
    header,
    signature('ICCP'),
    le32(profile.bytes.length),
    profile.bytes,
    new Uint8Array(profile.bytes.length % 2),
    ...parts,
  ])
  return join([signature('RIFF'), le32(data.length), data])
}
function handler(bytes) {
  if (bytes[0] === 137 && code(bytes, 1, 3) === 'PNG') return png
  if (bytes[0] === 255 && bytes[1] === 216) return jpeg
  if (code(bytes, 0) === 'RIFF' && code(bytes, 8) === 'WEBP') return webp
  throw Error('请选择 PNG、JPEG 或 WebP 文件')
}
export function imageProfile(bytes) {
  return handler(bytes)(bytes)
}
export function removeProfile(bytes) {
  return handler(bytes)(bytes, null)
}
export function embedProfile(bytes, profile, width, height) {
  if (bytes[0] === 255 && bytes[1] === 216 && profile) return jpeg(bytes, profile)
  const gray = isGrayPng(bytes)
  check(profile?.mode === (gray ? 'Grayscale' : 'RGB'), '导出颜色模式与 ICC 配置不一致')
  return handler(bytes)(bytes, profile, width, height)
}
function isGrayPng(bytes) {
  return bytes[0] === 137 && code(bytes, 1, 3) === 'PNG' && (bytes[25] === 0 || bytes[25] === 4)
}
export function rasterOutput(doc, bitmap, { colorSpace = 'srgb', proof } = {}) {
  check(['srgb', 'document', 'untagged'].includes(colorSpace), '导出空间无效')
  check(colorSpace === 'srgb' || !proof, '校样预览只能导出到 sRGB')
  if (colorSpace === 'untagged') return { canvas: doc.duotone ? displayCanvas(doc, bitmap) : bitmap }
  if (colorSpace === 'document') {
    check(
      doc.depth !== 32 && doc.profile?.mode === 'RGB' && !doc.profileIssue,
      '仅嵌入 RGB 配置的 8 或 16 位文档支持保留原配置导出',
    )
    return { canvas: bitmap, profile: doc.profile }
  }
  return { canvas: displayCanvas(doc, bitmap, proof), profile: profileOf('srgb') }
}
