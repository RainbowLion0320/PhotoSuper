// Stored ZIP entries for layered documents. The payload is already
// compressed. Write in bounded chunks and use ZIP64 for large PSBs or
// directory offsets. No input path is ever used to write a local file.
import crc32 from 'pako/lib/zlib/crc32.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { check } from './surface.js'

const utf8 = new TextEncoder()
const sentinel = 0xffffffff
const fold = (value) => value.normalize('NFC').toLowerCase()
function segment(s) {
  const safe =
    s
      .normalize('NFC')
      .replace(/[<>:"/\\|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '_')
      .replace(/[ .]+$/g, '') || '_'
  return /^(?:con|aux|prn|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:[ .]|$)/i.test(safe) ? '_' + safe : safe
}
function short(s, bytes) {
  let result = '',
    length = 0
  for (const c of s) {
    length += utf8.encode(c).length
    if (length > bytes) break
    result += c
  }
  return result.replace(/[ .]+$/g, '') || '_'
}
export function plainSourcePath(file) {
  const path = String(file.webkitRelativePath || file.relativePath || file.name)
  const parts = path.split(/[\\/]/)
  if (
    /^[\\/]|^[a-z]:/i.test(path) ||
    parts.some((p) => !p || p === '.' || p === '..') ||
    parts.at(-1) !== file.name
  )
    return segment(file.name)
  return parts.map(segment).join('/')
}

// Use the same destination directory for repeated exact input directories.
// Resolve case-only collisions and file-vs-directory collisions on Windows.
export function pathAllocator() {
  const used = new Set(),
    folders = new Map()
  function take(dir, label, ext) {
    let n = 1
    const stem = segment(short(segment(label), 212))
    for (;;) {
      const value = dir + '/' + stem + (n === 1 ? '' : '-' + n) + ext
      n++
      if (used.has(fold(value))) continue
      used.add(fold(value))
      return value
    }
  }
  return (source, psb, page = 0) => {
    const parts = source.split('/')
    let dir = 'Projects',
      key = ''
    const stem = parts.pop().replace(/\.[^.]+$/, '') || 'Untitled'
    for (const part of parts) {
      key += '/' + part
      if (!folders.has(key)) folders.set(key, take(dir, part, ''))
      dir = folders.get(key)
    }
    return take(dir, stem + (page ? '-p' + String(page).padStart(3, '0') : ''), psb ? '.psb' : '.psd')
  }
}
function block(length) {
  const bytes = new Uint8Array(length),
    v = new DataView(bytes.buffer)
  let at = 0
  return {
    bytes,
    word(n) {
      v.setUint16(at, n, true)
      at += 2
      return this
    },
    dword(n) {
      v.setUint32(at, n, true)
      at += 4
      return this
    },
    long(n) {
      v.setBigUint64(at, BigInt(n), true)
      at += 8
      return this
    },
    raw(a) {
      bytes.set(a, at)
      at += a.length
      return this
    },
  }
}
const field = (n) => (n >= sentinel ? sentinel : n)
const empty = new Uint8Array()
export function archiveHeader(entry, central) {
  const { name, size, offset, date, time, crc } = entry
  const huge = size >= sentinel,
    far = central && offset >= sentinel
  const extraSize = (huge ? 16 : 0) + (far ? 8 : 0)
  const extra = extraSize
    ? block(extraSize + 4)
        .word(1)
        .word(extraSize)
    : null
  if (huge) extra.long(size).long(size)
  if (far) extra.long(offset)
  const ext = extra?.bytes || empty
  const h = block((central ? 46 : 30) + name.length + ext.length)
  if (central) h.dword(0x02014b50).word(45)
  else h.dword(0x04034b50)
  const bytes = central || huge ? field(size) : 0
  // UTF-8 names, CRC and size in the trailing data descriptor.
  h.word(extraSize ? 45 : 20)
    .word(0x0808)
    .word(0)
    .word(time)
    .word(date)
    .dword(central ? crc : 0)
    .dword(bytes)
    .dword(bytes)
    .word(name.length)
    .word(ext.length)
  if (central) h.word(0).word(0).word(0).dword(0).dword(field(offset))
  return h.raw(name).raw(ext).bytes
}
export function archiveDescriptor({ size, crc }) {
  const wide = size >= sentinel
  const tail = block(wide ? 24 : 16)
    .dword(0x08074b50)
    .dword(crc)
  if (wide) tail.long(size).long(size)
  else tail.dword(size).dword(size)
  return tail.bytes
}
export function archiveEnding(n, start, length, large) {
  const wide = large || n >= 65535 || start >= sentinel || length >= sentinel
  const b = block(22 + (wide ? 76 : 0))
  if (wide) {
    b.dword(0x06064b50)
      .long(44)
      .word(45)
      .word(45)
      .dword(0)
      .dword(0)
      .long(n)
      .long(n)
      .long(length)
      .long(start)
      .dword(0x07064b50)
      .dword(0)
      .long(start + length)
      .dword(1)
  }
  const count = Math.min(n, 65535)
  return b.dword(0x06054b50).dword(0).word(count).word(count).dword(field(length)).dword(field(start)).word(0)
    .bytes
}

export function migrationZip(write, options = {}) {
  let offset = 0,
    finished = false
  const entries = [],
    used = new Set()
  const send = async (b) => {
    if (options.signal?.aborted) throw new DOMException('已停止迁移', 'AbortError')
    check(Number.isSafeInteger(offset + b.length), '迁移包超过可寻址范围')
    await write(b)
    offset += b.length
  }
  async function add(label, size, produce, modified = Date.now()) {
    const name = utf8.encode(label)
    check(
      !finished &&
        !used.has(fold(label)) &&
        name.length <= 65535 &&
        label.split('/').every((s) => s && s === segment(s)),
      '迁移包文件名不安全、重复或过长',
    )
    check(Number.isSafeInteger(size) && size > 0, '迁移包文件大小无效')
    used.add(fold(label))
    const stamp = new Date(modified || Date.now())
    const year = Math.min(2107, Math.max(1980, stamp.getFullYear()))
    const entry = {
      name,
      size,
      offset,
      crc: 0,
      date: ((year - 1980) << 9) | ((stamp.getMonth() + 1) << 5) | stamp.getDate(),
      time: (stamp.getHours() << 11) | (stamp.getMinutes() << 5) | (stamp.getSeconds() >> 1),
    }
    await send(archiveHeader(entry, false))
    const digest = options.digest?.() || sha256.create()
    let count = 0
    await produce(async (data) => {
      check(data instanceof Uint8Array && count + data.length <= size, '迁移文档数据大小发生了变化')
      for (let i = 0; i < data.length; i += 4194304) {
        const chunk = data.subarray(i, i + 4194304)
        digest.update(chunk)
        if (!digest.checksum) entry.crc = crc32(entry.crc, chunk, chunk.length, 0)
        await send(chunk)
        count += chunk.length
        options.progress?.(count, size)
      }
    })
    check(count === size, '迁移文档数据不完整')
    if (digest.checksum) entry.crc = digest.checksum()
    await send(archiveDescriptor(entry))
    entries.push(entry)
    return bytesToHex(digest.digest())
  }
  async function finish() {
    check(!finished, '迁移包已完成')
    finished = true
    const start = offset
    for (const entry of entries) await send(archiveHeader(entry, true))
    await send(
      archiveEnding(
        entries.length,
        start,
        offset - start,
        entries.some((e) => e.size >= sentinel),
      ),
    )
    return offset
  }
  return { add, finish }
}
