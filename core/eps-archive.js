import { check } from './surface.js'
import { view } from './resources.js'
import { maxEps } from './eps-bytes.js'
import { inflateSync } from 'fflate'
import crc32 from 'pako/lib/zlib/crc32.js'

// DCS files are joined in memory by file name. Nothing is ever extracted
// onto disk. Check bounds, compression and CRC for every selected part.
export function dcsFiles(bytes, project = false) {
  const v = view(bytes),
    word = (p) => v.getUint16(p, true),
    long = (p) => v.getUint32(p, true)
  let end = bytes.length - 22
  for (; end >= 0 && bytes.length - end <= 65557; end--)
    if (long(end) === 0x06054b50 && end + 22 + word(end + 20) === bytes.length) break
  check(
    end >= 0 &&
      bytes.length - end <= 65557 &&
      long(end) === 0x06054b50 &&
      !long(end + 4) &&
      word(end + 8) === word(end + 10),
    'DCS ZIP 目录缺失或分卷',
  )
  const count = word(end + 10),
    files = new Map()
  let p = long(end + 16),
    total = 0
  check(count > 0 && count <= (project ? 2049 : 192) && p + long(end + 12) === end, 'ZIP 索引异常')
  for (let i = 0; i < count; i++) {
    check(p + 46 <= end && long(p) === 0x02014b50, 'DCS ZIP 索引截断')
    const method = word(p + 10),
      size = long(p + 20),
      n = long(p + 24),
      k = word(p + 28),
      at = long(p + 42)
    check(
      k > 0 && k <= 2048 && p + 46 + k <= end && !(word(p + 8) & 1) && [0, 8].includes(method),
      'DCS ZIP 不支持加密或这种压缩方式',
    )
    const checksum = long(p + 16)
    const label = bytes.subarray(p + 46, p + 46 + k)
    const name = new TextDecoder('utf-8', { fatal: true }).decode(label)
    check(
      at + 30 <= long(end + 16) &&
        long(at) === 0x04034b50 &&
        word(at + 8) === method &&
        word(at + 26) === k &&
        label.every((v, j) => bytes[at + 30 + j] === v),
      'DCS ZIP 索引与文件名不符',
    )
    p += 46 + k + word(p + 30) + word(p + 32)
    if (name.endsWith('/') || name.includes('__MACOSX/') || name.split('/').at(-1).startsWith('._')) continue
    if (name.split('/').at(-1) === '.DS_Store') continue
    const key = name.split('/').at(-1)
    check(
      !/[\x00-\x1f\x7f\\:]/.test(name) &&
        name.split('/').every((s) => s && s !== '.' && s !== '..') &&
        key.length <= 255,
      'DCS 包含非法文件名',
    )
    check(!project || key === name, '素材包中的文档和素材应位于同一目录')
    check(!files.has(key) && files.size < (project ? 2049 : 57), 'ZIP 内文件名重复或数量过多')
    const start = at + 30 + k + word(at + 28)
    check(
      n >= 12 && size > 0 && (total += n) <= maxEps && start + size <= long(end + 16),
      'DCS 文件包内容越界',
    )
    const raw = bytes.subarray(start, start + size)
    const part = method === 8 ? inflateSync(raw, { out: new Uint8Array(n + 1) }) : raw
    check(part.length === n && crc32(0, part, n, 0) >>> 0 === checksum, project ? '素材包校验失败' : 'DCS ZIP 色版校验失败')
    files.set(key, part)
  }
  check(p === end, 'DCS ZIP 索引结束位置异常')
  return files
}
