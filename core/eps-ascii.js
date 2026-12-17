import { check } from './surface.js'
import { maxEps } from './eps-bytes.js'

// PostScript ASCII85 uses ~> termination, z only for a whole zero word,
// and a short, padded final word. Wrap at a tuple boundary for older readers.
export function ascii85(bytes) {
  const words = Math.ceil(bytes.length / 4)
  const size = words * 5 + Math.ceil(words / 14) + 4
  check(size <= maxEps, 'ASCII85 印刷数据过大')
  const out = new Uint8Array(size)
  let p = 0
  for (let i = 0; i < bytes.length; i += 4) {
    const n = Math.min(4, bytes.length - i)
    let a =
      bytes[i] * 16777216 + ((bytes[i + 1] || 0) << 16) + ((bytes[i + 2] || 0) << 8) + (bytes[i + 3] || 0)
    if (a === 0 && n === 4) out[p++] = 122
    else {
      for (let j = 4; j >= 0; j--) {
        out[p + j] = 33 + (a % 85)
        a = Math.floor(a / 85)
      }
      p += n + 1
    }
    if (i % 56 === 52) out[p++] = 10
  }
  out[p++] = 126
  out[p++] = 62
  out[p++] = 10
  return out.subarray(0, p)
}

export function un85(bytes, start, maximum) {
  const cap = Math.min(maximum, (bytes.length - start) * 4)
  check(cap >= 1 && cap <= maxEps, 'ASCII85 数据长度无效')
  let n = 0,
    word = 0,
    p = 0
  let buf = new Uint8Array(Math.min(cap, 65536))
  const emit = (count) => {
    check(word <= 0xffffffff && p + count <= cap, 'ASCII85 数据溢出')
    if (p + count > buf.length) {
      const next = new Uint8Array(Math.min(cap, 2 * buf.length))
      next.set(buf)
      buf = next
    }
    for (let i = 0; i < count; i++) buf[p++] = word >>> (24 - i * 8)
    word = 0
    n = 0
  }
  if (bytes[start] === 60 && bytes[start + 1] === 126) start += 2
  for (let i = start; i < bytes.length; i++) {
    const c = bytes[i]
    if (c === 0 || c === 9 || c === 10 || c === 12 || c === 13 || c === 32) continue
    if (c === 126) {
      check(bytes[i + 1] === 62 && n !== 1, 'ASCII85 截断')
      if (n) {
        for (let j = n; j < 5; j++) word = word * 85 + 84
        emit(n - 1)
      }
      return buf.subarray(0, p)
    }
    if (c === 122) {
      check(!n, 'ASCII85 缩写位置异常')
      emit(4)
      continue
    }
    check(c >= 33 && c <= 117, 'ASCII85 出现无效字符')
    word = word * 85 + c - 33
    if (++n === 5) emit(4)
  }
  throw Error('未找到 ASCII85 结束标记')
}
