// Global Anno block v2.1. An annotation has its own record length, a
// second block length and a payload length. Retain non-text blocks, private
// trailers, Pascal padding and the original colour model independently.
import { check } from './surface.js'
import { be16, be32, view, signature } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { parseHex, hexColor, hue, labToRgb } from './colors.js'
import { tagData } from './descriptor-bytes.js'

const chars = (b) => String.fromCharCode(...b)
const legacy = (b) => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b)
  } catch {
    return new TextDecoder('macintosh').decode(b)
  }
}
const text = (v) => v.replace(/\r\n?/g, '\n')
function pascal(s = '') {
  const data = new TextEncoder().encode(s)
  check(data.length <= 255 && !s.includes('\0'), '注释的作者、名称和日期各限 255 字节')
  return join([Uint8Array.of(data.length), data, new Uint8Array((data.length + 1) % 2)])
}
function noteColor(input) {
  const d = view(input),
    space = d.getUint16(0)
  const [a, b, c, k] = [2, 4, 6, 8].map((i) => d.getUint16(i) / 65535)
  let rgb
  if (space === 0) rgb = [a, b, c]
  else if (space === 1) rgb = [0, -1 / 3, 1 / 3].map((x) => c * (1 - b + b * hue(a + x)))
  else if (space === 2) rgb = [a * k, b * k, c * k]
  else if (space === 7) rgb = labToRgb(d.getUint16(2) / 10000, d.getInt16(4) / 12800, d.getInt16(6) / 12800)
  else if (space === 8) rgb = Array(3).fill(d.getUint16(2) / 10000)
  else return '#ffff84'
  return hexColor({ fr: rgb[0], fg: rgb[1], fb: rgb[2] })
}
function rgbBlock(color) {
  const { r, g, b } = parseHex(color)
  return join([be16(0), be16(257 * r), be16(257 * g), be16(257 * b), be16(0)])
}
function rect(v, p) {
  const y = v.getInt32(p),
    x = v.getInt32(p + 4)
  return { x, y, height: v.getInt32(p + 8) - y, width: v.getInt32(p + 12) - x }
}
function rectangle({ x, y, width, height }) {
  const pos = [y, x, y + height, x + width]
  check(
    pos.every((n) => Number.isInteger(n) && n >= -2147483648 && n <= 2147483647),
    '注释范围无效',
  )
  return join(pos.map(be32))
}
function readNote(raw) {
  const v = view(raw),
    kind = chars(raw.subarray(4, 8))
  check(raw.length >= 72 && ['txtA', 'sndA', 'sndM'].includes(kind), '不支持的注释类型或长度')
  let p = 54
  function take(n) {
    const i = p
    check(Number.isSafeInteger(n) && n >= 0 && p + n <= raw.length, '注释数据越界')
    p += n
    return raw.subarray(i, p)
  }
  const strings = [],
    names = []
  for (let i = 0; i < 3; i++) {
    const n = raw[p] + 1,
      b = take(n + (n % 2))
    strings.push(b)
    names.push(legacy(b.subarray(1, n)))
  }
  const content = p
  const head = take(12)
  const blockLength = v.getUint32(content),
    marker = chars(head.subarray(4, 8)),
    n = v.getUint32(content + 8)
  check(blockLength >= 12 + n && content + blockLength <= raw.length, '注释内容块长度无效')
  const body = take(n)
  let message
  if (kind === 'txtA') {
    check(marker === 'txtC' && n <= 4194304, '文字注释过长或数据标记异常')
    const pair = body[0] * 256 + body[1]
    message = text(
      [65534, 65279].includes(pair)
        ? new TextDecoder(pair === 65279 ? 'utf-16be' : 'utf-16le', { fatal: true }).decode(body)
        : legacy(body),
    )
  }
  const { x, y, width, height } = rect(v, 12)
  const note = {
    kind: kind === 'txtA' ? 'text' : 'sound',
    x,
    y,
    width,
    height,
    popup: rect(v, 28),
    color: noteColor(raw.subarray(44, 54)),
    open: !!raw[8],
    author: names[0],
    name: names[1],
    date: names[2],
    text: message,
  }
  return {
    ...note,
    source: {
      raw,
      strings,
      original: note,
      body,
      content,
      tail: raw.subarray(p),
      extra: blockLength - 12 - n,
    },
  }
}
export function readAnnotations(data) {
  const v = view(data)
  check(data.length >= 8 && v.getUint16(0) === 2 && v.getUint16(2) === 1, '不支持的注释版本')
  const count = v.getUint32(4)
  check(count <= 10000, '注释数超过 10000')
  const notes = []
  let pos = 8
  for (let i = 0; i < count; i++) {
    check(pos + 4 <= data.length, '注释记录头不完整')
    const length = v.getUint32(pos)
    check(length >= 72 && pos + length <= data.length, '注释记录长度无效')
    notes.push(readNote(data.subarray(pos, pos + length)))
    pos += length
  }
  return { notes, tail: data.subarray(pos) }
}
function encodeText(s) {
  const value = s.replace(/\r\n?|\n/g, '\r')
  const bytes = new Uint8Array(2 + value.length * 2),
    v = view(bytes)
  v.setUint16(0, 65279)
  for (let i = 0; i < value.length; i++) v.setUint16(2 + i * 2, value.charCodeAt(i))
  return bytes
}
function noteBytes(note) {
  const s = note.source,
    old = s?.original
  const parts = [
    s ? s.raw.subarray(4, 8) : signature('txtA'),
    Uint8Array.of(Number(note.open)),
    s ? s.raw.subarray(9, 12) : Uint8Array.of(28, 0, 1),
    rectangle(note),
    rectangle(note.popup),
    old?.color === note.color ? s.raw.subarray(44, 54) : rgbBlock(note.color),
  ]
  for (const [i, k] of ['author', 'name', 'date'].entries())
    parts.push(old && note[k] === old[k] ? s.strings[i] : pascal(note[k]))
  if (s && note.text === old.text) parts.push(s.raw.subarray(s.content))
  else {
    check(note.kind === 'text' && typeof note.text === 'string', '只能编辑文字注释内容')
    const b = encodeText(note.text)
    parts.push(be32(12 + b.length + (s?.extra || 0)), signature('txtC'), be32(b.length), b)
    if (s) parts.push(s.tail)
  }
  const size = parts.reduce((a, b) => a + b.length, 4)
  return join([be32(size), ...parts])
}
export function annotationBlock(notes, source = {}) {
  if (!notes.length && !source.tail?.some((v) => v)) return null
  const list = notes.map(noteBytes)
  const bytes = join([be16(2), be16(1), be32(notes.length), ...list, source.tail || new Uint8Array()])
  return tagData('Anno', bytes, { global: true, large: !!source.large })
}
export function noteSummary(note, includeText = false) {
  const { source, text, ...item } = note
  if (note.kind === 'sound') item.audioBytes = source.body.length
  if (includeText) item.text = text
  else if (note.kind === 'text') item.characters = text.length
  return item
}
