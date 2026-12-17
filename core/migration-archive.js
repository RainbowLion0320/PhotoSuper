// Accept the stored, UTF-8, sequential ZIP dialect emitted by migrationZip.
// Never write archive names to the filesystem or execute manifest content.
// Check the entire directory before making even a single file available.
import crc32 from 'pako/lib/zlib/crc32.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { check } from './surface.js'
import { archiveHeader, archiveDescriptor, archiveEnding, plainSourcePath } from './migration-zip.js'
import { readRange, cancelled, checkedRange } from './large-source.js'

const maxIndex = 128 * 1048576
const manifest = 'migration.json'
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const view = (a) => new DataView(a.buffer, a.byteOffset, a.byteLength)
const same = (a, b) => a.length === b.length && a.every((n, i) => n === b[i])
const sentinel = 0xffffffff
function wide(v, at) {
  const value = Number(v.getBigUint64(at, true))
  check(Number.isSafeInteger(value), '迁移包偏移超出支持范围')
  return value
}
function checkedName(path) {
  check(path.startsWith('Projects/') && /\.ps[db]$/i.test(path), '迁移文稿名称异常')
  const name = path.split('/').at(-1)
  check(plainSourcePath({ name, relativePath: path }) === path, '迁移包含不安全路径')
  return name
}

export async function isMigrationArchive(source, signal) {
  if (source.size < 52) return false
  const prefix = await readRange(source, 0, 46, signal)
  const v = view(prefix)
  if (v.getUint32(0, true) !== 0x04034b50 || v.getUint16(6, true) !== 0x0808 || v.getUint16(8, true) !== 0)
    return false
  const label = String.fromCharCode(...prefix.subarray(30))
  return label.startsWith('Projects/') || label.startsWith(manifest)
}
async function index(source, signal) {
  check(source.size >= 98, '迁移包文件过短')
  const bytes = await readRange(source, source.size - 98, 98, signal)
  const v = view(bytes)
  check(v.getUint32(76, true) === 0x06054b50, '迁移包缺少完整的目录尾记录')
  const zip64 = v.getUint32(56, true) === 0x07064b50 && v.getUint32(0, true) === 0x06064b50
  const count = zip64 ? wide(v, 32) : v.getUint16(86, true)
  const length = zip64 ? wide(v, 40) : v.getUint32(88, true)
  const offset = zip64 ? wide(v, 48) : v.getUint32(92, true)
  const ending = archiveEnding(count, offset, length, zip64)
  check(
    count > 0 &&
      count <= Math.floor(length / 46) &&
      length <= maxIndex &&
      offset === source.size - length - ending.length &&
      same(bytes.subarray(98 - ending.length), ending),
    '迁移包文件目录无效或过大',
  )
  const directory = await readRange(source, offset, length, signal)
  const dir = view(directory)
  const entries = [],
    names = new Set()
  let cursor = 0,
    start = 0
  for (let i = 0; i < count; i++) {
    check(cursor + 46 <= length && dir.getUint32(cursor, true) === 0x02014b50, '迁移包目录项不完整')
    const nameSize = dir.getUint16(cursor + 28, true)
    const extra = cursor + 46 + nameSize
    const end = extra + dir.getUint16(cursor + 30, true)
    check(nameSize > 0 && end <= length, '迁移包目录项过长')
    const name = directory.subarray(cursor + 46, extra)
    const path = decoder.decode(name)
    if (i === count - 1) check(path === manifest, '缺少迁移清单')
    else checkedName(path)
    const key = path.normalize('NFC').toLowerCase()
    check(!names.has(key), '迁移包中有重复文件')
    names.add(key)
    let size = dir.getUint32(cursor + 24, true)
    if (size === sentinel) {
      check(extra + 20 <= end, '缺少 ZIP64 长度')
      size = wide(dir, extra + 4)
    }
    const entry = {
      path,
      name,
      size,
      offset: start,
      crc: dir.getUint32(cursor + 16, true),
      date: dir.getUint16(cursor + 14, true),
      time: dir.getUint16(cursor + 12, true),
    }
    check(
      size > 0 && same(directory.subarray(cursor, end), archiveHeader(entry, true)),
      '迁移包目录长度、格式或顺序异常',
    )
    entry.start = start + archiveHeader(entry, false).length
    const trailer = archiveDescriptor(entry)
    check(entry.start <= offset - size - trailer.length, '迁移包中有重叠数据')
    start = entry.start + size + trailer.length
    entries.push(entry)
    cursor = end
  }
  check(cursor === length && start === offset, '迁移包中有未登记数据')
  return entries
}

async function verifyHeaders(source, entry, signal) {
  const header = archiveHeader(entry, false),
    trailer = archiveDescriptor(entry)
  check(
    same(await readRange(source, entry.offset, header.length, signal), header) &&
      same(await readRange(source, entry.start + entry.size, trailer.length, signal), trailer),
    '迁移包本地记录与目录不一致',
  )
}
async function readManifest(source, entry, signal) {
  check(entry.size <= maxIndex, '迁移清单过大')
  await verifyHeaders(source, entry, signal)
  const bytes = await readRange(source, entry.start, entry.size, signal)
  check(crc32(0, bytes, bytes.length, 0) >>> 0 === entry.crc, '迁移清单校验失败')
  const report = JSON.parse(decoder.decode(bytes))
  check(report?.schema === 'PhotoSuper.migration/1' && Array.isArray(report.files), '迁移清单版本不支持')
  return report
}

export async function verifyMigration(source, { signal, progress, digest, pause } = {}) {
  const entries = await index(source, signal)
  const report = await readManifest(source, entries.pop(), signal)
  const rows = report.files.filter((r) => r.status !== 'failed')
  check(
    rows.length === entries.length &&
      report.summary?.copies === entries.length &&
      report.summary.failed === report.files.length - rows.length,
    '迁移清单与目录数量不符',
  )
  const total = entries.reduce((s, e) => s + e.size, 0)
  let done = 0
  const accepted = [],
    rejected = []
  for (const [i, entry] of entries.entries()) {
    const row = rows[i]
    check(
      ['ok', 'review'].includes(row.status) &&
        row.output === entry.path &&
        row.bytes === entry.size &&
        typeof row.sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(row.sha256),
      '迁移清单与文件不符',
    )
    const name = checkedName(entry.path)
    await verifyHeaders(source, entry, signal)
    const advance = (n) => {
      done += n
      progress?.({ name, done, total, index: i + 1, count: entries.length })
    }
    let valid = false,
      sha,
      crc = 0
    const signature = (part) => {
      if (part.length < 26) return false
      const v = view(part)
      return v.getUint32(0) === 0x38425053 && v.getUint16(4) === (/\.psb$/i.test(name) ? 2 : 1)
    }
    if (typeof source.archiveDigest === 'function') {
      valid = signature(await readRange(source, entry.start, Math.min(26, entry.size), signal))
      const result = await source.archiveDigest(entry.start, entry.size, signal, advance)
      cancelled(signal)
      check(
        result && Number.isSafeInteger(result.crc32) && result.crc32 >= 0 && result.crc32 <= sentinel,
        '本机核对迁移包时返回无效数据',
      )
      crc = result.crc32
      sha = result.sha256
    } else {
      const hasher = digest?.() || sha256.create()
      // Overlap the next read with hashing, at most two bounded blocks.
      // A cancelled second read may finish after the consumer has left.
      const chunk = 8 * 1048576
      const next = (at) =>
        readRange(source, entry.start + at, Math.min(chunk, entry.size - at), signal).then(
          (part) => ({ part }),
          (error) => ({ error }),
        )
      let pending = next(0)
      for (let at = 0; at < entry.size; at += chunk) {
        const { part, error } = await pending
        if (error) throw error
        cancelled(signal)
        if (at + chunk < entry.size) pending = next(at + chunk)
        if (!at) valid = signature(part)
        if (!hasher.checksum) crc = crc32(crc, part, part.length, 0)
        hasher.update(part)
        advance(part.length)
        await pause?.()
      }
      cancelled(signal)
      if (hasher.checksum) crc = hasher.checksum()
      sha = bytesToHex(hasher.digest())
    }
    const relativePath = entry.path.slice(9)
    if (!valid || crc >>> 0 !== entry.crc || sha !== row.sha256) rejected.push(relativePath)
    else
      accepted.push({
        name,
        relativePath,
        size: entry.size,
        offset: entry.start,
        sha256: sha,
        lastModified: new Date(
          1980 + (entry.date >> 9),
          ((entry.date >> 5) & 15) - 1,
          entry.date & 31,
          entry.time >> 11,
          (entry.time >> 5) & 63,
          (entry.time & 31) * 2,
        ).getTime(),
        review: row.status === 'review',
      })
  }
  return {
    accepted,
    rejected,
    failed: report.files.length - rows.length,
    review: accepted.filter((f) => f.review).length,
  }
}

// Restrict even a nested reader to its own member. All native ranges stay
// relative to the existing read-only source, including large PSB write-back.
export function memberSource(source, entry) {
  checkedRange(source, entry.offset, entry.size)
  const local = {
    size: entry.size,
    read(offset, n) {
      checkedRange(local, offset, n)
      return source.read(entry.offset + offset, n)
    },
  }
  return local
}
