// One Photoshop action set. Action Manager references in a .atn have a class
// even for Idnt and indx. Keep the original dictionary and descriptor bytes
// separate from the subset we can replay. No event here is executable code.
import { check } from './surface.js'
import { concatBytes as join } from './channel-bytes.js'
import { be16, be32, signature, unicode, view } from './resources.js'
import { float64 } from './descriptor-bytes.js'

const maxBytes = 32 * 1024 * 1024
const byte = (v) => Uint8Array.of(Number(v))
function bounded(n, max, reason) {
  check(Number.isInteger(n) && n >= 0 && n <= max, reason)
  return n
}
function textAt(b) {
  let s = ''
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192))
  return s
}
export const atnText = (bytes) => btoa(textAt(bytes))
export function atnBytes(value) {
  check(typeof value === 'string' && value.length <= Math.ceil(maxBytes / 3) * 4, '无效的 ATN 记录')
  return Uint8Array.from(atob(value), (s) => s.charCodeAt(0))
}

function reader(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  check(bytes.length <= maxBytes, 'ATN 文件超过 32 MiB')
  let pos = 0,
    budget = 300000
  const v = view(bytes)
  function take(n) {
    const p = pos
    check(n >= 0 && pos + n <= bytes.length, '动作文件不完整 · ' + pos)
    pos += n
    return p
  }
  const part = (n) => bytes.subarray(take(n), pos)
  const u8 = () => bytes[take(1)]
  const u16 = () => v.getUint16(take(2))
  const u32 = () => v.getUint32(take(4))
  const i32 = () => v.getInt32(take(4))
  const real = () => v.getFloat64(take(8))
  const str = (size) => textAt(part(bounded(size, 65535, 'ATN 标识过长')))
  const code = () => str(4)
  const text = () => {
    const n = bounded(u32(), 1048576, 'ATN 文本过长')
    const offset = take(n * 2)
    let value = ''
    for (let i = 0; i < n; i++) value += String.fromCharCode(v.getUint16(offset + i * 2))
    return value.endsWith('\0') ? value.slice(0, -1) : value
  }
  const many = (limit, fn) => {
    const n = bounded(u32(), Math.min(limit, budget), 'ATN 记录太多')
    budget -= n
    const rows = []
    for (let i = 0; i < n; i++) rows.push(fn(i))
    return rows
  }
  const version = u32()
  check(version === 16 || version === 12, '不支持的动作文件版本 · ' + version)
  const legacy = version === 12
  const id = () => (legacy ? code() : str(u32() || 4))
  const klass = () => ({ name: legacy ? '' : text(), classId: id() })
  const enumeration = () => ({ category: id(), key: id() })
  function ref() {
    const kind = code()
    const base = { kind, ...klass() }
    switch (kind) {
      case 'prop':
        return { ...base, key: id() }
      case 'Clss':
        return base
      case 'Enmr':
        return { ...base, ...enumeration() }
      case 'rele':
        return { ...base, value: i32() }
      case 'indx':
      case 'Idnt':
        return { ...base, value: u32() }
      case 'name':
        return { ...base, value: text() }
      default:
        throw Error('未知 ATN 引用 · ' + kind + ' · ' + (pos - 4))
    }
  }
  function object(level, top = false) {
    const p = pos
    const base = legacy && top ? { name: '', classId: 'null' } : klass()
    const items = many(65536, () => ({ key: id(), ...entry(level) }))
    return { ...base, items, raw: bytes.subarray(p, pos) }
  }
  function entry(level) {
    check(level < 64, 'ATN 对象嵌套过深')
    const type = code()
    return { type, value: value(type, level + 1) }
  }
  function value(type, level) {
    switch (type) {
      case 'Objc':
      case 'GlbO':
        return object(level)
      case 'VlLs':
        return many(100000, () => entry(level))
      case 'obj ':
        return many(4096, ref)
      case 'enum':
        return enumeration()
      case 'TEXT':
        return text()
      case 'type':
      case 'GlbC':
        return klass()
      case 'bool':
        return !!u8()
      case 'long':
        return i32()
      case 'comp':
        return v.getBigInt64(take(8)).toString()
      case 'doub':
        return real()
      case 'UntF':
        return { unit: code(), value: real() }
      case 'UnFl':
        return { unit: code(), values: many(100000, real) }
      case 'alis':
      case 'Pth ':
      case 'tdta':
        return part(u32())
      case 'ObAr': {
        const count = legacy ? null : u32()
        const base = klass()
        return { ...base, count: count ?? u32(), items: many(65536, () => ({ key: id(), ...entry(level) })) }
      }
      default:
        throw Error('未知 ATN 值类型 · ' + type + ' · ' + (pos - 4))
    }
  }
  function step() {
    const p = pos
    const expanded = u8(),
      enabled = u8(),
      dialog = u8(),
      mode = u8(),
      format = code()
    check(format === 'long' || format === 'TEXT', '未知 ATN 事件标识 · ' + (pos - 4))
    const event = format === 'long' ? code() : str(u32())
    const label = str(u32())
    const present = i32()
    check(present === -1 || present === 0, 'ATN 描述符标记异常 · ' + (pos - 4))
    const descriptor = present ? object(0, true) : null
    return { expanded, enabled, dialog, mode, format, event, label, descriptor, raw: bytes.subarray(p, pos) }
  }
  function action() {
    const p = pos
    const key = u16(),
      shift = u8(),
      command = u8(),
      color = u16(),
      name = text(),
      expanded = u8()
    const header = bytes.subarray(p, pos)
    const steps = many(32768, step)
    return { key, shift, command, color, name, expanded, header, steps }
  }
  function set() {
    const name = text(),
      expanded = u8(),
      header = bytes.subarray(0, pos)
    const actions = many(4096, action)
    return { version, name, expanded, actions, header, trailing: bytes.subarray(pos) }
  }
  return { set, step, done: () => pos === bytes.length }
}
export const readAtn = (input) => reader(input).set()
export function readAtnStep(bytes, version = 16) {
  const r = reader(join([be32(version), bytes]))
  const step = r.step()
  check(r.done(), 'ATN 步骤后含多余数据')
  return step
}

function ascii(text, code = false) {
  check(
    typeof text === 'string' &&
      (code ? text.length === 4 : text.length <= 65535) &&
      !/[^\x00-\xff]/.test(text),
    '无效的 ATN 标识',
  )
  const b = signature(text)
  return code ? b : join([be32(b.length), b])
}
const typeId = (s) => (s.length === 4 ? join([be32(0), ascii(s, true)]) : ascii(s))
const klass = (d) => join([unicode(d.name || ''), typeId(d.classId)])
const list = (rows, encode) => join([be32(rows.length), ...rows.map(encode)])
const enumValue = (v) => join([typeId(v.category), typeId(v.key)])
function reference(v) {
  const base = [ascii(v.kind, true), klass(v)]
  switch (v.kind) {
    case 'Enmr':
      base.push(enumValue(v))
      break
    case 'prop':
      base.push(typeId(v.key))
      break
    case 'name':
      base.push(unicode(v.value))
      break
    case 'rele':
    case 'indx':
    case 'Idnt':
      base.push(be32(v.value))
      break
    case 'Clss':
      break
    default:
      throw Error('无法写入 ATN 引用 · ' + v.kind)
  }
  return join(base)
}
function field(item) {
  const { type, value: v } = item
  const head = ascii(type, true)
  let data
  switch (type) {
    case 'TEXT':
      data = unicode(v)
      break
    case 'bool':
      data = byte(!!v)
      break
    case 'doub':
      data = float64(v)
      break
    case 'long':
      data = be32(v)
      break
    case 'UntF':
      data = join([ascii(v.unit, true), float64(v.value)])
      break
    case 'enum':
      data = enumValue(v)
      break
    case 'Objc':
    case 'GlbO':
      data = descriptor(v)
      break
    case 'GlbC':
    case 'type':
      data = klass(v)
      break
    case 'VlLs':
      data = list(v, field)
      break
    case 'obj ':
      data = list(v, reference)
      break
    case 'alis':
    case 'tdta':
    case 'Pth ':
      data = join([be32(v.length), v])
      break
    default:
      throw Error('无法写入 ATN 值类型 · ' + type)
  }
  return join([head, data])
}
function descriptor(d) {
  if (d.raw) return d.raw
  return join([klass(d), list(d.items, (x) => join([typeId(x.key), field(x)]))])
}
export function writeAtnStep(s, version = 16) {
  const legacy = version === 12
  const { event, label = '', format = 'TEXT', descriptor: d } = s
  check(format === 'long' || format === 'TEXT', '无效的动作类型')
  check(!legacy || !d || d.raw, '旧版动作只能保留已有描述符')
  return join([
    byte(s.expanded ?? 0),
    byte(s.enabled ?? 1),
    byte(s.dialog ?? 0),
    byte(s.mode ?? 0),
    ascii(format, true),
    ascii(event, format === 'long'),
    ascii(label),
    be32(d ? -1 : 0),
    d ? descriptor(d) : new Uint8Array(),
  ])
}
function setHeader(row) {
  const ver = row.version ?? 16
  if (row.header) {
    const h = reader(join([row.header, be32(0)]))
    const old = h.set()
    if (h.done() && old.version === ver && old.name === row.name && old.expanded === row.expanded)
      return row.header
  }
  return join([be32(ver), unicode(row.name), byte(row.expanded ?? 1)])
}
function actionHeader(a, version) {
  if (a.header) {
    const h = reader(join([be32(version), unicode(''), byte(0), be32(1), a.header, be32(0)]))
    const [old] = h.set().actions
    if (h.done() && ['key', 'shift', 'command', 'name', 'expanded', 'color'].every((k) => old[k] === a[k]))
      return a.header
  }
  return join([
    be16(a.key || 0),
    byte(a.shift || 0),
    byte(a.command || 0),
    be16(a.color || 0),
    unicode(a.name),
    byte(a.expanded ?? 0),
  ])
}
export function writeAtn(row) {
  const ver = row.version ?? 16
  check(ver === 16 || ver === 12, '无效的 ATN 版本')
  const out = join([
    setHeader(row),
    list(row.actions, (a) => join([actionHeader(a, ver), list(a.steps, (s) => writeAtnStep(s, ver))])),
    row.trailing || new Uint8Array(),
  ])
  check(out.length <= maxBytes, 'ATN 文件超过 32 MiB')
  return out
}
