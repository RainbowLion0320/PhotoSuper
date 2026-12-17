// IIM is an ordered stream of binary records. In particular, a repeated
// dataset is not a delimiter-separated string. Keep every unedited record,
// including its length representation and any private datasets.
import { md5 } from '@noble/hashes/legacy.js'
import { concatBytes as join } from './channel-bytes.js'
import { infoFields, infoLists } from './info-fields.js'
import { be16, view } from './resources.js'
import { check } from './surface.js'

const encoder = new TextEncoder()
const utf8 = new TextDecoder('utf-8', { fatal: true })
const western = new TextDecoder('windows-1252')
const codes = new Map(Array.from({ length: 256 }, (_, i) => [western.decode(Uint8Array.of(i)), i]))
const charset = Uint8Array.of(27, 37, 71)
const known = new Map(
  Object.entries(infoFields)
    .filter(([, v]) => v[3])
    .map(([k, v]) => [v[3], k]),
)
const hasHigh = (bytes) => bytes.some((c) => c >= 128)
const rec = (id, bytes, group = 2) => join([Uint8Array.of(28, group, id), be16(bytes.length), bytes])
export const equalBytes = (a, b) =>
  a === b || (!a && !b) || !!(a && b && a.length === b.length && a.every((v, i) => b[i] === v))
export const hex = (b) =>
  Array.from(b, (v) => v.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()
// Adobe's legacy IPTCDigest resource is the MD5 of the exact IIM bytes.
// It is used only to detect reconciliation differences between IIM and XMP.
export const iptcDigest = (bytes) => md5(bytes)
const cap = 16 * 1024 * 1024
function parseDate(d, t) {
  if (!/^\d{8}$/.test(d)) return d
  const value = d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6)
  if (!t || !/^\d{6}(?:[+-]\d{4})?$/.test(t)) return value
  return (
    value +
    'T' +
    t.slice(0, 2) +
    ':' +
    t.slice(2, 4) +
    ':' +
    t.slice(4, 6) +
    (t.length === 6 ? '' : t.slice(6, 9) + ':' + t.slice(9))
  )
}
export function parseIptc(bytes) {
  check(bytes.length <= cap, 'IPTC 记录超过 16 MiB')
  const data = view(bytes),
    rows = [],
    fields = {},
    warnings = []
  let p = 0
  while (p < bytes.length) {
    if (bytes.length - p <= 4 && !bytes.subarray(p).some(Boolean)) break
    check(bytes[p] === 28 && p + 5 <= bytes.length && rows.length < 65536, 'IPTC 数据集头无效或数量过多')
    const start = p,
      group = bytes[p + 1],
      id = bytes[p + 2]
    let n = data.getUint16(p + 3)
    p += 5
    if (n & 32768) {
      const digits = n & 32767
      check(digits >= 1 && digits <= 4 && p + digits <= bytes.length, 'IPTC 扩展长度无效')
      n = 0
      for (let i = 0; i < digits; i++) n = n * 256 + bytes[p++]
    }
    check(p + n <= bytes.length, 'IPTC 字段长度越界')
    const value = bytes.subarray(p, p + n)
    p += n
    rows.push({ group, id, value, raw: bytes.subarray(start, p) })
  }
  const declarations = rows.filter((r) => r.group === 1 && r.id === 90)
  const encoding = declarations.length
    ? declarations.every((r) => equalBytes(r.value, charset))
      ? 'utf8'
      : 'unknown'
    : rows.some((r) => r.group === 2 && r.id && hasHigh(r.value))
      ? 'latin'
      : 'ascii'
  if (encoding === 'unknown') warnings.push('旧 IPTC 使用了其他字符集，仅显示 ASCII 文本')
  if (encoding === 'latin') warnings.push('IPTC 未声明字符集，按西欧字符集预览，非 ASCII 内容保留原编码')
  let time
  for (const { group, id, value } of rows) {
    if (group !== 2 || (!known.has(id) && id !== 60)) continue
    if (encoding === 'unknown' && hasHigh(value)) continue
    let v
    try {
      v = (encoding === 'latin' ? western : utf8).decode(value).replace(/\0+$/, '').replace(/\r\n?/g, '\n')
    } catch {
      warnings.push('IPTC 字段编码无效 · 2:' + id)
      continue
    }
    if (id === 60) {
      time = v
      continue
    }
    const k = known.get(id),
      type = infoFields[k][2]
    if (infoLists.has(type)) {
      const list = (fields[k] ??= [])
      if (list.length < 2048) list.push(v.slice(0, 65535))
    } else if (!(k in fields)) {
      if (type === 'urgency' && !/^\d$/.test(v)) continue
      fields[k] = type === 'urgency' ? Number(v) : v.slice(0, 65535)
    }
  }
  if (fields.created) fields.created = parseDate(fields.created, time)
  return { rows, fields, encoding, tail: bytes.subarray(p), warnings }
}
function encodeText(s, encoding) {
  const bytes = encoder.encode(String(s).replace(/\r\n?|\n/g, '\r'))
  if (encoding === 'utf8' || !hasHigh(bytes)) return bytes
  if (encoding !== 'latin') return
  const v = Array.from(String(s).replace(/\r\n?|\n/g, '\r'), (c) => codes.get(c))
  if (!v.includes(undefined)) return Uint8Array.from(v)
}
export function patchIptc(src, fields, policy, warnings, remove = new Set()) {
  const rows = src?.rows || []
  const encoding = src?.encoding === 'ascii' || !src ? 'utf8' : src.encoding
  const edits = new Map()
  if (remove.has('location')) for (const id of [26, 27]) edits.set(id, [])
  if (remove.has('contact')) edits.set(118, [])
  for (const [k, value] of Object.entries(fields)) {
    const [label, , , id, limit] = infoFields[k]
    if (!id) continue
    let list = value == null ? [] : Array.isArray(value) ? value : [value]
    if (k === 'created') {
      const date = value?.slice(0, 10).replaceAll('-', '')
      const time = value?.split('T')[1]
      const m = time?.match(/^(\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/)
      const stamp =
        m && m[1] + m[2] + (m[3] || '00') + (m[4] === 'Z' ? '+0000' : (m[4] || '').replace(':', ''))
      if (time && time.includes('.')) {
        if (policy === 'strict') throw Error('旧 IPTC 创作时间精度为秒')
        warnings.push('旧 IPTC 创作时间精度为秒，XMP 保留小数秒')
      }
      edits.set(60, stamp ? [rec(60, encoder.encode(stamp))] : [])
      if (value && date.length !== 8) {
        if (policy === 'strict') throw Error('旧 IPTC 创作日期需要完整年月日')
        warnings.push('旧 IPTC 需要完整年月日，创作时间仅写入 XMP')
        list = []
      } else list = date ? [date] : []
    }
    const items = list.map((s) => encodeText(s, encoding))
    if (items.some((v) => !v || v.length > limit)) {
      const reason = items.some((v) => !v) ? '旧字符集无法表示' : '旧 IPTC 每项最多 ' + limit + ' 字节'
      if (policy === 'strict') throw Error(label + ' · ' + reason)
      warnings.push(label + ' · ' + reason + '，仅写入 XMP 并移除该项旧副本')
      edits.set(id, [])
    } else
      edits.set(
        id,
        items.map((b) => rec(id, b)),
      )
  }
  if (!edits.size) return
  const material = [...edits.values()].some((a) => a.length)
  if (!material && !rows.some((r) => r.group === 2 && edits.has(r.id))) return
  const out = []
  let header = !material || encoding !== 'utf8' || src?.encoding === 'utf8',
    version = !material || rows.some((r) => r.group === 2 && !r.id)
  const beforeData = () => {
    if (!header) {
      out.push(rec(90, charset, 1))
      header = true
    }
    if (!version) {
      out.push(rec(0, be16(4)))
      version = true
    }
  }
  const append = () => {
    for (const id of [...edits.keys()].sort((a, b) => a - b)) out.push(...edits.get(id))
    edits.clear()
  }
  const updated = new Set(edits.keys())
  for (const row of rows) {
    if (row.group >= 2) beforeData()
    if (row.group > 2) append()
    if (row.group === 2 && updated.has(row.id)) {
      if (edits.has(row.id)) out.push(...edits.get(row.id))
      edits.delete(row.id)
    } else out.push(row.raw)
  }
  beforeData()
  append()
  if (src?.tail.length) out.push(src.tail)
  const size = out.reduce((n, b) => n + b.length, 0)
  check(size <= cap, '修改后的 IPTC 超过 16 MiB')
  return join(out)
}
