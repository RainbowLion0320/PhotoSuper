// Random access to a Blob, a Mac file chosen by the user or a CLI file
// descriptor. All offsets refer to the same unchanged source, in bytes.
import { check } from './surface.js'

export function checkedRange(source, offset, length) {
  check(
    Number.isSafeInteger(offset) &&
      Number.isSafeInteger(length) &&
      length >= 0 &&
      offset >= 0 &&
      offset <= source.size - length,
    '大文档区段越界或源文件已更改',
  )
}
export function byteSource(data) {
  return { size: data.byteLength, read: (off, n) => data.subarray(off, off + n) }
}
export function fileSource(file) {
  if (typeof file.read === 'function') return file
  return {
    size: file.size,
    read: async (off, n) => new Uint8Array(await file.slice(off, off + n).arrayBuffer()),
  }
}
export function cancelled(signal) {
  if (signal?.aborted) throw new DOMException('大文档操作已取消', 'AbortError')
}
export async function readRange(source, offset, length, signal) {
  cancelled(signal)
  checkedRange(source, offset, length)
  check(length <= 128 * 1024 * 1024, '读取范围过大，请缩小选区')
  const b = await source.read(offset, length)
  cancelled(signal)
  check(b instanceof Uint8Array && b.length === length, '大文档读取不完整，请重新打开原文件')
  return b
}
// Short fields and adjacent scanlines often share a page. A bounded cache
// avoids an IPC hop per PackBits count, without holding old pages by slices.
export function pageReader(source, signal, pageSize = 256 * 1024) {
  let data,
    pos = 0
  return async (off, n) => {
    checkedRange(source, off, n)
    cancelled(signal)
    if (!data || off < pos || off + n > pos + data.length) {
      const b = await readRange(source, off, Math.max(n, Math.min(source.size - off, pageSize)), signal)
      pos = off
      data = b
    }
    return data.subarray(off - pos, off - pos + n)
  }
}

export const planSize = (list) => list.reduce((n, p) => n + p.length, 0)
export function rangePart(start, end) {
  check(Number.isSafeInteger(start) && Number.isSafeInteger(end) && end >= start, '大文档写回位置无效')
  return { start, length: end - start }
}
// A part in a second edit addresses the prior *virtual* output. Resolve it
// immediately to original file spans and changed byte slices. The browser,
// CLI and desktop file bridge can then write every generation in a single
// pass over the same retained source, without a chain of temporary files.
const plans = new WeakMap()
function containing(offsets, offset) {
  let l = 0,
    r = offsets.length
  while (l + 1 < r) {
    const m = (l + r) >>> 1
    if (offsets[m] <= offset) l = m
    else r = m
  }
  return l
}
function* originalParts(source, pieces, prior) {
  for (const p of pieces) {
    if (!p.length) continue
    if (p instanceof Uint8Array) {
      yield p
      continue
    }
    checkedRange(source, p.start, p.length)
    if (!prior) {
      yield p
      continue
    }
    const { offsets, parts } = prior
    const end = p.start + p.length
    let offset = p.start
    for (let i = containing(offsets, offset); offset < end; i++) {
      const v = parts[i],
        skip = offset - offsets[i],
        n = Math.min(end - offset, v.length - skip)
      yield v instanceof Uint8Array ? v.subarray(skip, skip + n) : { start: v.start + skip, length: n }
      offset += n
    }
  }
}
// Keep unchanged spans as references all the way to the download or file
// writer. Provide a seekable view for verification before publishing.
export function assembledSource(source, pieces) {
  const prior = plans.get(source)
  const parts = [],
    offsets = []
  let size = 0
  for (const p of originalParts(source, pieces, prior)) {
    const prev = parts.at(-1)
    if (prev && prev.start !== undefined && p.start === prev.start + prev.length) prev.length += p.length
    else {
      offsets.push(size)
      parts.push(p instanceof Uint8Array ? p : { ...p })
    }
    size += p.length
  }
  check(size > 0 && Number.isSafeInteger(size), '大文档输出长度无效')
  return seekable(prior?.base || source, parts, offsets, size)
}
function seekable(source, parts, offsets, size) {
  const result = {
    size,
    parts,
    async read(offset, length) {
      checkedRange(result, offset, length)
      const out = new Uint8Array(length)
      let l = containing(offsets, offset)
      // One verified output page can span thousands of interleaved literal
      // rows and subranges of the original. Read nearby spans together,
      // bounded by the request, without caching across reads or sessions.
      const stop = offset + length
      let block, start = 0
      for (let pos = 0; pos < length; l++) {
        const skip = offset + pos - offsets[l],
          p = parts[l]
        const n = Math.min(length - pos, p.length - skip)
        if (p instanceof Uint8Array) out.set(p.subarray(skip, skip + n), pos)
        else {
          const at = p.start + skip
          if (!block || at < start || at + n > start + block.length) {
            start = at
            let end = at + n
            const limit = at + Math.min(256 * 1024, length * 2)
            for (let i = l + 1; end < limit && i < parts.length && offsets[i] < stop; i++) {
              const q = parts[i]
              if (q instanceof Uint8Array) continue
              if (q.start < end || q.start - end > 4096) break
              const last = q.start + Math.min(q.length, stop - offsets[i])
              if (last > limit) break
              end = last
            }
            block = await readRange(source, start, end - start)
          }
          out.set(block.subarray(at - start, at - start + n), pos)
        }
        pos += n
      }
      return out
    },
  }
  plans.set(result, { base: source, parts, offsets })
  return result
}
export function spliceSource(source, edits) {
  const pieces = []
  let pos = 0
  for (const { start, end, parts } of [...edits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    pieces.push(rangePart(pos, start))
    for (const p of parts) pieces.push(p)
    pos = end
  }
  pieces.push(rangePart(pos, source.size))
  return assembledSource(source, pieces)
}
