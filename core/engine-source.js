// TextEngine streams use PostScript-like dictionaries. Parse ranges so
// unmodified branches (including path coordinates, custom fonts and writing
// system extensions) can be copied without rounding or re-encoding them.
import { check } from './surface.js'
import { concatBytes } from './channel-bytes.js'
import { signature } from './resources.js'

const wide = new TextDecoder('utf-16be', { ignoreBOM: true })
const whitespace = (x) => x === 32 || x === 9 || x === 10 || x === 13 || x === 12
const delimiter = (x) => whitespace(x) || x === 60 || x === 62 || x === 91 || x === 93 || x === 40 || x === 41
const symbols = new Set(['99', '98', 'StreamTag'])
const refs = new WeakMap()
// An in-memory render worker needs the same untouched PostScript slices.
export const engineBytes = (value) => refs.get(value)
export function rememberEngineBytes(value, bytes) {
  refs.set(value, bytes)
}
function textBytes(s) {
  const out = new Uint8Array(s.length * 4 + 4)
  out[0] = 40
  out[1] = 254
  out[2] = 255
  let pos = 3
  function put(c) {
    if (c === 40 || c === 41 || c === 92) out[pos++] = 92
    out[pos++] = c
  }
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i)
    put(code >> 8)
    put(code & 255)
  }
  out[pos++] = 41
  return out.subarray(0, pos)
}
export function parseEngine(bytes) {
  let i = 0,
    end = bytes.length,
    nodes = 0
  while (end > 0 && !bytes[end - 1]) end--
  const skip = () => {
    while (i < end && whitespace(bytes[i])) i++
  }
  function readAscii() {
    const start = i
    while (i < end && !delimiter(bytes[i])) i++
    check(i > start && i - start < 65536, '文字引擎标识无效')
    let s = ''
    for (let j = start; j < i; j++) s += String.fromCharCode(bytes[j])
    return s
  }
  function text() {
    const utf16 = bytes[i] === 254 && bytes[i + 1] === 255
    if (utf16) i += 2
    const start = i
    let length = 0
    while (i < end && bytes[i] !== 41) {
      if (bytes[i] === 92) i++
      i++
      length++
    }
    check(i < end && length <= 32 * 1024 * 1024, '文字引擎字符串截断或过长')
    const data = new Uint8Array(length)
    for (let j = 0, p = start; j < length; j++) {
      if (bytes[p] === 92) p++
      data[j] = bytes[p++]
    }
    i++
    if (utf16) return wide.decode(data)
    let s = ''
    for (const byte of data) s += String.fromCharCode(byte)
    return s
  }
  function token(depth, implicit = false) {
    check(depth < 128 && ++nodes <= 1000000, '文字引擎层级过深或对象过多')
    skip()
    const start = i
    const c = implicit ? 60 : bytes[i++]
    if (c === 40) return text()
    if (c === 47) {
      const n = readAscii()
      return n === 'nil' ? null : '/' + n
    }
    if (c === 60 || c === 91) {
      const array = c === 91
      if (!implicit && !array) check(bytes[i++] === 60, '文字字典起始符无效')
      const val = array ? [] : Object.create(null)
      skip()
      while (i < end && bytes[i] !== 93 && bytes[i] !== 62) {
        if (array) val.push(token(depth + 1))
        else {
          check(bytes[i++] === 47, '缺少文字字典键')
          const key = readAscii()
          check(!Object.hasOwn(val, key), '存在重复的文字属性 ' + key)
          val[key] = token(depth + 1)
        }
        skip()
      }
      if (!implicit)
        check(array ? bytes[i++] === 93 : bytes[i++] === 62 && bytes[i++] === 62, '文字字典未闭合')
      refs.set(val, bytes.subarray(start, i))
      return val
    }
    i--
    const atom = readAscii()
    if (atom === 'true' || atom === 'false') return atom === 'true'
    if (atom === 'null') return null
    const n = Number(atom)
    check(Number.isFinite(n), '文字字典数值无效')
    return n
  }
  skip()
  const result = token(0, bytes[i] === 47)
  skip()
  check(i === end && result && typeof result === 'object', '文字引擎数据不完整')
  return result
}
const floatKeys = new Set([
  'FontSize',
  'Leading',
  'HorizontalScale',
  'VerticalScale',
  'BaselineShift',
  'AutoLeading',
  'FirstLineIndent',
  'StartIndent',
  'EndIndent',
  'SpaceBefore',
  'SpaceAfter',
  'Zone',
  'Axis',
  'XY',
  'BoxBounds',
  'PointBase',
  'Values',
  'WordSpacing',
  'LetterSpacing',
  'GlyphSpacing',
  'TransformPoint0',
  'TransformPoint1',
  'TransformPoint2',
])
const space = Uint8Array.of(32)
// The numeric-key Txt2 format distinguishes 16.16 fixed values from
// integers lexically. For example a frame coordinate "40" means 40/65536
// to the compositor, while "40.0" means forty points. A bare numeric key
// has different types in character sheets, paragraphs and frame records.
function modernRealFields(root) {
  const fields = new WeakMap()
  const mark = (obj, keys) => {
    if (obj && typeof obj === 'object') fields.set(obj, keys)
  }
  const character = (style) => {
    mark(style, [1, 5, 6, 7, 9, 10, 17, 36, 49, 50, 63, 64, 65, 72, 73, 82, 83, 87, 92])
    for (const color of [53, 54, 79]) mark(style?.[color]?.[0], [1])
  }
  const paragraph = (style) => mark(style, [1, 2, 3, 4, 5, 7, 14, 16, 17, 18, 19, 31])
  character(root[1][2])
  paragraph(root[1][3])
  for (const item of root[0][5]?.[0] || []) character(item?.[0]?.[6])
  for (const item of root[0][6]?.[0] || []) paragraph(item?.[0]?.[5])
  for (const item of root[0][8][0]) {
    mark(item?.[0]?.[1], [0])
    mark(item?.[0]?.[2], [2, 6, 7, 8])
    // The frame's sentinel (4) is an integer. Writing -1.0 turns it into
    // -65536 on a native save. The related value in 18 is a real number.
    mark(item?.[0]?.[2]?.[11], [18, 22])
  }
  for (const item of root[1][1]) {
    for (const span of item?.[0]?.[6]?.[0] || []) character(span?.[0]?.[0]?.[6])
    for (const span of item?.[0]?.[5]?.[0] || []) paragraph(span?.[0]?.[0]?.[5])
  }
  return fields
}
export function writeEngine(root, condensed = false) {
  const parts = []
  // Numeric property names are normally enumerated in ascending order by
  // JS. Txt2 readers need version and composition resources before editors
  // and a view's version before its frame list. Keep native stream order.
  const order = new Map()
  let real
  if (condensed && Array.isArray(root[1]?.[1])) {
    real = modernRealFields(root)
    order.set(root[0], ['1', '2', '3', '4', '5', '9', '6', '8'])
    order.set(root[1], ['4', '0', '5', '1', '2', '3'])
    for (const item of root[1][1]) if (item?.[1]) order.set(item[1], ['4', '5', '0', '1', '2'])
  }
  function push(s) {
    parts.push(signature(s))
  }
  function emit(val, key, implicit = false, depth = 0, fixed = false) {
    check(depth < 128, '文字字典嵌套过深')
    if (!implicit && refs.has(val)) {
      parts.push(refs.get(val))
      return
    }
    if (val == null) push(condensed ? '/nil' : 'null')
    else if (typeof val === 'boolean') push(String(val))
    else if (typeof val === 'number') {
      check(Number.isFinite(val) && Math.abs(val) <= 1e18, '文字参数不是有限值')
      const s = Number.isInteger(val)
        ? String(val) + (fixed || floatKeys.has(key) ? '.0' : '')
        : val.toFixed(9).replace(/0+$/, '').replace(/\.$/, '')
      push(s)
    } else if (typeof val === 'string') {
      if (symbols.has(key) && /^\/[a-z0-9_.-]+$/i.test(val)) push(val)
      else parts.push(textBytes(val))
    } else if (Array.isArray(val)) {
      push('[')
      for (const v of val) {
        parts.push(space)
        emit(v, key, false, depth + 1, fixed)
      }
      push(' ]')
    } else {
      if (!implicit) push('<<')
      const keys = Object.keys(val)
      if (order.has(val)) {
        const fields = order.get(val).filter((k) => keys.includes(k))
        keys.splice(0, keys.length, ...fields, ...keys.filter((k) => !fields.includes(k)))
      }
      for (const k of ['98', '99']) if (keys.includes(k)) keys.unshift(...keys.splice(keys.indexOf(k), 1))
      for (const k of keys)
        if (val[k] !== undefined) {
          check(!/[\s<>\[\]()]/.test(k), '文字字典键包含分隔符')
          push(' /' + k + ' ')
          emit(val[k], k, false, depth + 1, real?.get(val)?.includes(Number(k)))
        }
      if (!implicit) push(' >>')
    }
  }
  if (!condensed) push('\n\n')
  emit(root, '', condensed)
  return concatBytes(parts)
}
