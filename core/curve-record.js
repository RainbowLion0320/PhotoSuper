// An ACV has a 2-byte mask/count. Inside a PSD, curv uses 4 bytes
// and an additional map flag. Photoshop can store the same channel in
// both the legacy bitmap and the extended table, with different bytes.
import { be16, be32, view, signature } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { check } from './surface.js'

export const sameBytes = (a, b) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((v, i) => v === b[i]))
export const linearPoints = [
  [0, 0],
  [255, 255],
]
export const linearMap = () => Array.from({ length: 256 }, (_, i) => i)
const pointIdentity = Uint8Array.of(0, 2, 0, 0, 0, 0, 0, 255, 0, 255)
const mapIdentity = Uint8Array.from(linearMap())
const tagged = (bytes, p, key) => [...key].every((ch, i) => bytes[p + i] === ch.charCodeAt(0))

export function readCurveRecords(bytes, file = false) {
  const v = view(bytes)
  let p = 0
  const read = (n) => {
    check(p + n <= bytes.length, '曲线记录不完整')
    const i = p
    p += n
    return i
  }
  const short = () => v.getUint16(read(2)),
    long = () => v.getUint32(read(4))
  const pencil = file ? false : !!bytes[read(1)]
  const version = short(),
    count = file ? short() : long()
  check(version === 1 || version === 4, '无法识别曲线记录版本')
  const table = () => {
    const start = p
    if (pencil) read(256)
    else read(short() * 4)
    return bytes.subarray(start, p)
  }
  const rows = new Map()
  if (version === 1) {
    for (let i = 0; i < (file ? 16 : 32); i++) if (count & (1 << i)) rows.set(i, table())
  } else {
    check(count <= 64, '曲线通道过多')
    for (let i = 0; i < count; i++) rows.set(i, table())
  }
  let extra, extraVersionOffset
  if (version === 1 && tagged(bytes, p, 'Crv ')) {
    read(4)
    extraVersionOffset = p
    const extraVersion = short()
    // Photoshop 27 writes v3 for 256-byte maps and v4 for point lists.
    // Accept older PhotoSuper files that marked both forms as v4.
    check(extraVersion === 4 || (pencil && extraVersion === 3), '曲线扩展记录版本无效')
    const total = long()
    check(total <= 256, '曲线扩展通道过多')
    extra = new Map()
    for (let i = 0; i < total; i++) {
      const id = short()
      check(!extra.has(id), '曲线扩展通道重复')
      extra.set(id, table())
    }
  }
  return {
    version,
    pencil,
    rows,
    extra,
    extraVersionOffset,
    active: new Map([...rows, ...(extra ?? [])]),
    tail: bytes.subarray(p),
  }
}
export function writeCurveRecords({ version = 4, pencil = false, rows, extra, tail }, file = false) {
  let count = 0
  if (version === 1) {
    for (const k of rows.keys()) {
      check(k >= 0 && k < (file ? 16 : 32), '旧式曲线通道超出范围')
      count |= 1 << k
    }
  } else count = Math.max(-1, ...rows.keys()) + 1
  const parts = [file ? new Uint8Array() : Uint8Array.of(+pencil), be16(version), (file ? be16 : be32)(count)]
  if (version === 1) {
    for (const i of [...rows.keys()].sort((a, b) => a - b)) parts.push(rows.get(i))
  } else {
    check(count <= 64, '曲线通道过多')
    for (let i = 0; i < count; i++) parts.push(rows.get(i) ?? (pencil ? mapIdentity : pointIdentity))
  }
  if (extra) {
    parts.push(signature('Crv '), be16(pencil ? 3 : 4), be32(extra.size))
    for (const [id, raw] of extra) parts.push(be16(id), raw)
  }
  if (tail) parts.push(tail)
  return join(parts)
}
export function mergeCurves(original, before, after) {
  const source = readCurveRecords(original),
    a = readCurveRecords(before),
    b = readCurveRecords(after)
  if (a.pencil !== b.pencil) {
    // Explicit change of representation. No mixing point records and
    // byte tables is possible in this one adjustment.
    source.pencil = b.pencil
    source.rows.clear()
    source.extra?.clear()
  }
  for (const id of new Set([...a.active.keys(), ...b.active.keys()])) {
    const old = a.active.get(id),
      raw = b.active.get(id)
    if (a.pencil === b.pencil && sameBytes(old, raw)) continue
    if (raw) {
      if (source.version === 4 || id < 32) source.rows.set(id, raw)
      if (source.version === 1 && id >= 32 && !source.extra) source.extra = new Map()
      source.extra?.set(id, raw)
    } else {
      source.rows.delete(id)
      source.extra?.delete(id)
    }
  }
  if (source.tail.length <= 3 && source.tail.every((x) => !x)) source.tail = undefined
  return writeCurveRecords(source)
}

export const levelKeys = ['shadowInput', 'highlightInput', 'shadowOutput', 'highlightOutput', 'midtoneInput']
export const levelDefaults = [0, 255, 0, 255, 1]
export function levelRecords(bytes) {
  const v = view(bytes)
  check(bytes.length >= 12 && v.getUint16(0) === 2, '色阶记录不完整或版本不受支持')
  let count = Math.min(29, Math.floor((bytes.length - 2) / 10))
  let extra = 292
  if (count === 29 && (tagged(bytes, 292, 'Lvls') || tagged(bytes, 292, 'ls\x00\x03'))) {
    const start = tagged(bytes, 292, 'Lvls') ? 296 : 294
    check(bytes.length >= start + 4 && v.getUint16(start) === 3, '色阶扩展记录不完整或版本无效')
    count = v.getUint16(start + 2)
    extra = start + 4
    check(count >= 29 && count <= 256 && extra + 10 * (count - 29) <= bytes.length, '色阶扩展通道数量不正确')
  }
  const slot = (id) => (id < 29 ? 2 + 10 * id : extra + 10 * (id - 29))
  const rows = Array.from({ length: count }, (_, i) => bytes.subarray(slot(i), slot(i) + 10))
  return { rows, tail: bytes.subarray(slot(count)) }
}

export function mergeLevels(original, before, after) {
  const out = new Uint8Array(original)
  const src = levelRecords(out).rows,
    prev = levelRecords(before).rows,
    next = levelRecords(after).rows
  for (const [id, row] of next.entries()) {
    if (sameBytes(row, prev[id])) continue
    check(src[id], '原始色阶缺少目标通道，无法原位编辑')
    for (let j = 0; j < 10; j += 2)
      if (row[j] !== prev[id][j] || row[j + 1] !== prev[id][j + 1]) src[id].set(row.subarray(j, j + 2), j)
  }
  return out
}
