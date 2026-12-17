// Photoshop count tool (1080) and colour samplers (1038, 1073).
// Keep every imported object's own fields when moving or reordering it.
import { check } from './surface.js'
import { be16, be32, view, signature, unicode } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { descriptorRows } from './layer-metadata.js'
import {
  readDescriptor,
  patchDescriptor,
  descriptorField,
  replaceField,
  float64,
} from './descriptor-bytes.js'
import { parseHex, hexColor } from './colors.js'

const entries = [
  ['r', 'Rd  '],
  ['g', 'Grn '],
  ['b', 'Bl  '],
]
const groupKeys = { name: 'Nm  ', size: 'Rds ', fontSize: 'fontSize', visible: 'Vsbl' }
function get(row, key, type) {
  const f = row.at(key)
  check(f?.type === type, '计数描述符字段异常 · ' + key)
  const v = view(f.payload)
  if (type === 'long') return v.getInt32(0)
  if (type === 'doub') return v.getFloat64(0)
  if (type === 'bool') return !!f.payload[0]
  if (type === 'TEXT') return new TextDecoder('utf-16be').decode(f.payload.subarray(4)).replace(/\0$/, '')
}
export function readCountRecords(bytes) {
  const d = readDescriptor(bytes)
  check(get(d, 'Vrsn', 'long') === 1, '计数描述符版本不支持')
  let total = 0
  const groups = descriptorRows(d.at('countGroupList')).map((source) => {
    const row = source.d
    const color = hexColor(Object.fromEntries(entries.map(([k, id]) => [k, get(row, id, 'long')])))
    const name = get(row, 'Nm  ', 'TEXT'),
      visible = get(row, 'Vsbl', 'bool'),
      size = get(row, 'Rds ', 'long'),
      fontSize = get(row, 'fontSize', 'long')
    const points = descriptorRows(row.at('countObjectList')).map((src) => {
      const x = get(src.d, 'X   ', 'doub'),
        y = get(src.d, 'Y   ', 'doub')
      check(Number.isFinite(x) && Number.isFinite(y), '计数点坐标异常')
      return { x, y, source: { raw: src.raw, x, y } }
    })
    total += points.length
    check(total <= 100000, '计数点过多')
    const original = { color, name, size, fontSize, visible }
    return { ...original, points, source: { original, raw: source.raw } }
  })
  return { groups, bytes }
}
function object(source, name, items, top = false) {
  const type = top ? be32(16) : signature('Objc')
  if (source) {
    const row = readDescriptor(source, top ? 0 : 4, top)
    const changes = new Map()
    for (const [key, kind, payload] of items) {
      const f = row.at(key)
      changes.set(key, f ? replaceField(f, payload) : descriptorField(key, kind, payload))
    }
    return join([...(top ? [] : [type]), patchDescriptor(row, changes), source.subarray(row.end)])
  }
  return join([
    type,
    unicode(''),
    be32(name.length === 4 ? 0 : name.length),
    signature(name),
    be32(items.length),
    ...items.map((args) => descriptorField(...args)),
  ])
}
const list = (items) => join([be32(items.length), ...items])
function point(p) {
  const s = p.source
  if (s && s.x === p.x && s.y === p.y) return s.raw
  return object(s?.raw, 'countObject', [
    ['X   ', 'doub', float64(p.x)],
    ['Y   ', 'doub', float64(p.y)],
  ])
}
function group(g) {
  const o = g.source?.original,
    changes = []
  if (!o || o.color !== g.color) {
    const color = parseHex(g.color)
    for (const [k, id] of entries) changes.push([id, 'long', be32(color[k])])
  }
  for (const [k, id] of Object.entries(groupKeys)) {
    if (o && o[k] === g[k]) continue
    if (k === 'name') changes.push([id, 'TEXT', unicode(g.name)])
    else if (k === 'visible') changes.push([id, 'bool', Uint8Array.of(Number(g.visible))])
    else changes.push([id, 'long', be32(g[k])])
  }
  changes.push(['countObjectList', 'VlLs', list(g.points.map(point))])
  return object(g.source?.raw, 'countGroup', changes)
}
export function writeCountRecords(groups, source) {
  if (!groups.length) return null
  return object(
    source?.bytes,
    'Cnt ',
    [
      ['Vrsn', 'long', be32(1)],
      ['countGroupList', 'VlLs', list(groups.map(group))],
    ],
    true,
  )
}
const valid = (x, y) => Number.isFinite(x) && Number.isFinite(y) && Math.max(Math.abs(x), Math.abs(y)) <= 1e7
export function readSamplers(data, legacy = false) {
  const v = view(data),
    version = v.getUint32(0),
    n = v.getUint32(4)
  check([1, 2, 3].includes(version) && (!legacy || version === 1) && n <= 256, '取样器版本或数量超出范围')
  let pos = 8
  const samples = []
  for (let i = 0; i < n; i++) {
    const start = pos
    // A native 1073 v3 entry starts with its 16-bit length, followed by
    // two floats. Older PhotoSuper streams used a 32-bit coordinate tag.
    const native = version === 3 && v.getUint16(pos) === 14
    const type = native ? 14 : version === 3 ? v.getUint32(pos) : version
    if (version === 3) pos += native ? 2 : 4
    check(type === 1 || type === 2 || native, '取样点坐标版本不受支持')
    const scale = version === 1 ? 32 : 16
    const y = type === 1 ? v.getInt32(pos) / scale : v.getFloat32(pos)
    const x = type === 1 ? v.getInt32(pos + 4) / scale : v.getFloat32(pos + 4)
    const colorSpace = v.getInt16(pos + 8),
      depth = version === 1 ? 1 : v.getInt16(pos + 10)
    pos += version === 1 ? 10 : 12
    check(valid(x, y), '取样点超出范围')
    samples.push({
      x,
      y,
      colorSpace,
      depth,
      source: { x, y, colorSpace, depth, version, type, raw: data.subarray(start, pos) },
    })
  }
  return { version, samples, tail: data.subarray(pos) }
}
function sampler(p, version) {
  const { source: s, x, y, colorSpace, depth } = p
  if (
    s &&
    s.version === version &&
    (version !== 3 || s.type === 14) &&
    x === s.x &&
    y === s.y &&
    colorSpace === s.colorSpace &&
    depth === s.depth
  )
    return s.raw
  const type = version === 3 ? 14 : version
  check(valid(x, y), '取样点超出范围')
  const raw = new Uint8Array(8),
    v = view(raw)
  if (type === 1) {
    v.setInt32(0, Math.round(y * 32))
    v.setInt32(4, Math.round(x * 32))
  } else {
    v.setFloat32(0, y)
    v.setFloat32(4, x)
  }
  return join([
    ...(version === 3 ? [be16(type)] : []),
    raw,
    be16(colorSpace),
    ...(version === 1 ? [] : [be16(depth)]),
  ])
}
export function writeSamplers(samples, source, legacy = false) {
  if (!samples.length) return null
  const version = legacy ? 1 : source?.version || 3
  return join([
    be32(version),
    be32(samples.length),
    ...samples.map((p) => sampler(p, version)),
    source?.tail || new Uint8Array(),
  ])
}
