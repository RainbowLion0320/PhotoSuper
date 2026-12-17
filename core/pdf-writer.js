import { zlibSync } from 'fflate'
import { concatBytes as join } from './channel-bytes.js'
import { check } from './surface.js'
import { signature } from './resources.js'
const encoder = new TextEncoder()
export function literal(value) {
  check(typeof value === 'string' && value.length <= 8192, 'PDF 文字字段过长')
  let s = '<feff'
  for (let i = 0; i < value.length; i++) s += value.charCodeAt(i).toString(16).padStart(4, '0')
  return s + '>'
}
export function nameToken(name) {
  const a = encoder.encode(name)
  check(a.length > 0 && a.length < 256, 'PDF 专色名称应在 255 字节内')
  return (
    '/' +
    Array.from(a, (b) =>
      b < 33 || b > 126 || '#%()/<>[]{}'.includes(String.fromCharCode(b))
        ? '#' + b.toString(16).padStart(2, '0')
        : String.fromCharCode(b),
    ).join('')
  )
}
export function dec(n) {
  check(Number.isFinite(n) && Math.abs(n) <= 1e9, 'PDF 坐标超出范围')
  // PDF real numbers do not support exponential notation. A nearly
  // upright text transform can contain tiny non-zero sine terms.
  const fixed = n.toFixed(7).replace(/\.?0+$/, '')
  return fixed === '-0' ? '0' : fixed
}
export const array = (numbers) => '[' + numbers.map(dec).join(' ') + ']'

// References are assigned before layout. Only the stream data is binary.
// User-controlled strings have their own hex or name encoding.
export function pdfWriter() {
  const output = [signature('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n')]
  const start = [0]
  let size = output[0].length
  const raw = (b) => {
    size += b.length
    check(size <= 512 * 1048576, '生成的 PDF 超过 512 MiB')
    output.push(b)
  }
  const line = (s) => raw(signature(s + '\n'))
  function reserve() {
    check(start.length < 250000, 'PDF 对象过多')
    start.push(0)
    return start.length - 1 + ' 0 R'
  }
  function object(s, ref = reserve(), stream) {
    const n = parseInt(ref)
    check(n > 0 && start[n] === 0, 'PDF 对象被重复写入')
    start[n] = size
    line(n + ' 0 obj')
    line(s)
    if (stream) {
      line('stream')
      raw(stream)
      line('\nendstream')
    }
    line('endobj')
    return ref
  }
  function stream(dictionary, bytes, zip = true) {
    const payload = zip ? zlibSync(bytes, { level: 5 }) : bytes
    return object(
      `<<${dictionary} ${zip ? '/Filter /FlateDecode ' : ''}/Length ${payload.length}>>`,
      undefined,
      payload,
    )
  }
  function finish(catalog, info) {
    const xref = size
    line('xref')
    line('0 ' + start.length)
    line('0000000000 65535 f ')
    for (const at of start.slice(1)) {
      check(at > 0, 'PDF 包含未写入的引用')
      line(String(at).padStart(10, '0') + ' 00000 n ')
    }
    line('trailer')
    line(`<</Size ${start.length}/Root ${catalog}/Info ${info}>>`)
    line('startxref')
    line(String(xref))
    line('%%EOF')
    return join(output)
  }
  return { reserve, object, stream, finish }
}
