// Byte ranges for Photoshop Action Descriptor fields. Retaining the original
// key, OSType, class metadata and uninterpreted neighbours avoids normalizing
// the whole descriptor when editing a single property.
import { check } from './surface.js'
import { view, be32, signature } from './resources.js'
import { concatBytes } from './channel-bytes.js'

export function withDescriptorLookup(record) {
  const items = record.items
  record.at = (key) => items.find((entry) => entry.key === key)
  return record
}
export function readDescriptor(bytes, start = 0, versioned = true) {
  const v = view(bytes)
  let pos = start,
    nodes = 0
  const skip = (n) => {
    check(n >= 0 && pos + n <= bytes.length, '描述符边界异常')
    const p = pos
    pos += n
    return p
  }
  const uint = () => v.getUint32(skip(4))
  function ascii(n) {
    const p = skip(n)
    check(n <= 65535, '描述符键过长')
    let s = ''
    for (let i = 0; i < n; i++) s += String.fromCharCode(bytes[p + i])
    return s
  }
  const id = () => ascii(uint() || 4)
  const unicode = () => skip(uint() * 2)
  const klass = () => {
    unicode()
    id()
  }
  const budget = (count, depth) => {
    nodes += count
    check(nodes <= 1000000 && depth < 128, '描述符过大或嵌套过深')
    return count
  }
  function value(type, depth) {
    switch (type) {
      case 'GlbO':
      case 'Objc':
        return object(depth + 1)
      case 'VlLs': {
        const n = budget(uint(), depth + 1)
        for (let i = 0; i < n; i++) value(ascii(4), depth + 1)
        break
      }
      case 'TEXT':
        unicode()
        break
      case 'bool':
        skip(1)
        break
      case 'long':
        skip(4)
        break
      case 'comp':
      case 'doub':
      case 'UnFl':
        skip(8)
        break
      case 'UntF':
        skip(12)
        break
      case 'enum':
        id()
        id()
        break
      case 'GlbC':
      case 'type':
        klass()
        break
      case 'tdta':
      case 'alis':
      case 'Pth ':
        skip(uint())
        break
      case 'ObAr': {
        skip(4)
        klass()
        const n = budget(uint(), depth + 1)
        for (let i = 0; i < n; i++) {
          id()
          skip(8)
          skip(8 * uint())
        }
        break
      }
      case 'obj ': {
        const n = budget(uint(), depth + 1)
        for (let i = 0; i < n; i++) {
          const kind = ascii(4)
          if (kind === 'prop') {
            klass()
            id()
          } else if (kind === 'Clss') klass()
          else if (kind === 'Enmr') {
            klass()
            id()
            id()
          } else if (kind === 'rele') {
            klass()
            skip(4)
          } else if (kind === 'Idnt' || kind === 'indx') skip(4)
          else if (kind === 'name') {
            klass()
            unicode()
          } else throw Error('未知描述符引用 ' + kind)
        }
        break
      }
      default:
        throw Error('未知描述符类型 ' + type)
    }
  }
  function object(depth) {
    const header = pos
    klass()
    const countPos = pos
    const count = budget(uint(), depth)
    const items = []
    for (let i = 0; i < count; i++) {
      const start = pos,
        key = id(),
        type = ascii(4),
        data = pos
      const child = value(type, depth)
      items.push({
        start,
        key,
        type,
        data,
        end: pos,
        child,
        bytes: bytes.subarray(start, pos),
        payload: bytes.subarray(data, pos),
      })
    }
    return withDescriptorLookup({ header, countPos, items, end: pos, bytes })
  }
  if (versioned) check(uint() === 16, '不支持的动作描述符版本')
  const d = object(0)
  d.header = start
  return d
}
export function descriptorField(key, type, payload) {
  return concatBytes([be32(key.length === 4 ? 0 : key.length), signature(key), signature(type), payload])
}
export function replaceField(entry, payload) {
  return concatBytes([entry.bytes.subarray(0, entry.data - entry.start), payload])
}
export function patchDescriptor(old, replacements) {
  const edits = new Map(replacements)
  const entries = []
  for (const item of old.items) {
    if (!replacements.has(item.key)) {
      entries.push(item.bytes)
      continue
    }
    check(edits.has(item.key), '描述符键重复 ' + item.key)
    const entry = edits.get(item.key)
    if (entry) entries.push(entry)
    edits.delete(item.key)
  }
  for (const item of edits.values()) if (item) entries.push(item)
  return concatBytes([old.bytes.subarray(old.header, old.countPos), be32(entries.length), ...entries])
}
export function tagData(key, body, { large = false, global = false, alignment = 4 } = {}) {
  const n = (alignment - (body.length % alignment)) % alignment
  return concatBytes([
    signature(large ? '8B64' : '8BIM'),
    signature(key),
    ...(large ? [be32(0)] : []),
    be32(body.length + (global ? 0 : n)),
    body,
    new Uint8Array(n),
  ])
}
export function float64(n) {
  const b = new Uint8Array(8)
  view(b).setFloat64(0, n)
  return b
}

export function descriptorObjects(data, list) {
  if (list?.type !== 'VlLs') return []
  const dv = view(data),
    count = dv.getUint32(list.data),
    items = []
  if (count > 65535) return []
  let cursor = list.data + 4
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(cursor) !== 0x4f626a63) return []
    const obj = readDescriptor(data, cursor + 4, false)
    items.push(obj)
    cursor = obj.end
  }
  return cursor === list.end ? items : []
}
