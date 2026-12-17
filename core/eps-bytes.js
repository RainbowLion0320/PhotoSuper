// Length-delimited EPS and DSC data only. PostScript procedures in input
// documents are never invoked and DSC file names never trigger disk reads.
import { check } from './surface.js'
import { view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'

const hex = Array.from('0123456789ABCDEF', (c) => c.charCodeAt(0))
const digit = new Int16Array(256).fill(-1)
for (const [i, c] of hex.entries()) {
  digit[c] = i
  if (i >= 10) digit[c + 32] = i
}
export const maxEps = 512 * 1024 * 1024
export const epsPath = (name) => /\.(eps|epsf|epsi|dcs|dcs2)$/i.test(name || '')
export const ascii = (data, start = 0, end = data.length) => {
  let value = ''
  for (let i = start; i < end; i += 8192)
    value += String.fromCharCode(...data.subarray(i, Math.min(end, i + 8192)))
  return value
}
const magic = 0xc5d0d3c6
export function isEps(b) {
  if (!b || b.length < 12) return false
  if (view(b).getUint32(0) === magic) return true
  const first = ascii(b, 0, Math.min(160, b.length)).replace(/^\x04/, '')
  return /^%!PS-(Adobe|EPSF)/.test(first) || /^%%Creator:\s*Adobe Photoshop/i.test(first)
}
export function container(b) {
  check(isEps(b) && b.length <= maxEps, '需要 EPS 或 DCS 文件，最大 512 MiB')
  if (view(b).getUint32(0) !== magic) return { data: b }
  check(b.length >= 30, 'EPS 二进制头截断')
  const v = view(b)
  const parts = []
  function part(at) {
    const start = v.getUint32(at, true),
      n = v.getUint32(at + 4, true)
    if (!n && !start) return
    check(
      start >= 30 &&
        n > 0 &&
        start + n <= b.length &&
        parts.every((p) => start >= p.end || start + n <= p.start),
      'EPS 预览或主体偏移异常',
    )
    parts.push({ start, end: start + n })
    return b.subarray(start, start + n)
  }
  const data = part(4),
    wmf = part(12),
    tiff = part(20)
  check(data && ascii(data, 0, 4) === '%!PS', 'EPS 主体格式无效')
  return { data, tiff, wmf, offset: v.getUint32(4, true) }
}
export function binaryEps(data, tiff) {
  check(30 + data.length + tiff.length <= maxEps, 'EPS 预览过大')
  const h = new Uint8Array(30),
    v = view(h)
  v.setUint32(0, magic)
  v.setUint32(4, 30, true)
  v.setUint32(8, data.length, true)
  v.setUint32(20, 30 + data.length, true)
  v.setUint32(24, tiff.length, true)
  v.setUint16(28, 0xffff, true)
  return join([h, data, tiff])
}
export function lines(b, end = b.length) {
  let pos = 0
  return {
    get pos() {
      return pos
    },
    line() {
      if (pos >= end) return null
      const start = pos
      while (pos < end && b[pos] !== 10 && b[pos] !== 13) pos++
      check(pos - start <= 1048576, 'EPS 头部单行过长')
      const txt = ascii(b, start, pos)
      if (pos < end && b[pos] === 13) pos++
      if (pos < end && b[pos] === 10) pos++
      return txt
    },
  }
}
export function hexLines(bytes, comment = false, columns = 64) {
  const prefix = comment ? 2 : 0,
    rows = Math.ceil(bytes.length / columns)
  const size = 2 * bytes.length + rows * (prefix + 1)
  check(size <= maxEps, 'EPS 十六进制数据过大，请选二进制')
  const out = new Uint8Array(size)
  let k = 0
  for (let i = 0; i < bytes.length; ) {
    if (comment) {
      out[k++] = 37
      out[k++] = 32
    }
    for (let n = 0; i < bytes.length && n < columns; n++) {
      const v = bytes[i++]
      out[k++] = hex[v >> 4]
      out[k++] = hex[v & 15]
    }
    out[k++] = 10
  }
  return out
}
export function readHex(bytes, n, start = 0) {
  check(n <= bytes.length / 2 && n <= maxEps, 'EPS 图像数据不足')
  const result = new Uint8Array(n)
  let upper = -1,
    p = 0
  for (let i = start; i < bytes.length && p < n; i++) {
    const c = bytes[i]
    if ([0, 9, 10, 12, 13, 32].includes(c)) continue
    if (c === 60 && p === 0 && upper === -1) continue
    const value = digit[c]
    check(value >= 0, 'EPS 图像出现无效十六进制字符')
    if (upper < 0) upper = value
    else {
      result[p++] = (upper << 4) | value
      upper = -1
    }
  }
  check(p === n, 'EPS 图像数据截断')
  return result
}
export function hexBlock(input, end, cap, expected) {
  check(
    expected == null || (Number.isInteger(expected) && expected >= 0 && expected <= cap),
    'EPS 附加数据过大',
  )
  const pieces = []
  let count = 0,
    last = -1
  const unit = new Uint8Array(65536)
  let p = 0
  for (;;) {
    const line = input.line()
    check(line !== null, 'EPS 附加数据不完整')
    if (end.test(line)) break
    if (!line.trim()) continue
    check(line[0] === '%', 'EPS 十六进制注释格式错误')
    for (let i = 1; i < line.length; i++) {
      const c = line.charCodeAt(i)
      if (c === 32 || c === 9) continue
      const v = digit[c]
      check(v >= 0, 'EPS 附加数据包含无效字符')
      if (last === -1) last = v
      else {
        check(++count <= cap, 'EPS 附加数据超限')
        unit[p++] = (last << 4) | v
        last = -1
        if (p === unit.length) {
          pieces.push(unit.slice())
          p = 0
        }
      }
    }
  }
  check(last === -1 && (expected == null || count === expected), 'EPS 附加数据长度不匹配')
  return join([...pieces, unit.slice(0, p)])
}
export function psName(name) {
  const bytes = new TextEncoder().encode(name)
  check(bytes.length > 0 && bytes.length <= 200, '印版名称需要 1–200 个字节')
  let out = '('
  for (const v of bytes) {
    if (v < 32 || v > 126) out += '\\' + v.toString(8).padStart(3, '0')
    else out += ([40, 41, 92].includes(v) ? '\\' : '') + String.fromCharCode(v)
  }
  return out + ')'
}
export function unquote(value) {
  if (!value.startsWith('(')) return value.trim()
  check(value.endsWith(')') && value.length <= 2048, 'EPS 名称不完整')
  const plain = value
    .slice(1, -1)
    .replace(/\\([0-7]{1,3}|.)/g, (_, v) =>
      /^[0-7]+$/.test(v) ? String.fromCharCode(parseInt(v, 8) & 255) : v,
    )
  const bytes = Uint8Array.from(plain, (c) => c.charCodeAt(0))
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('macintosh').decode(bytes)
  }
}
