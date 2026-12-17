import crc32 from 'pako/lib/zlib/crc32.js'
import { check } from './surface.js'
import { resources, view, be16, be32, signature } from './resources.js'
import { concatBytes } from './channel-bytes.js'
import { scanPSD } from './preserve.js'
import { equalBytes } from './info-iptc.js'
import { readBindings, readDataSets, bindingBytes, dataSetBytes } from './variable-xml.js'

const magic = signature('PsVF\0PhotoSuper\0')
const owned = (r) => r.standard && r.id >= 4001 && r.id <= 4999 && magic.every((x, i) => r.payload[i] === x)
const adobe = (b, r) =>
  [7000, 7001].includes(r.id) && (r.standard || view(b).getUint32(r.start) === 0x4d655361)
const crc = (b) => crc32(0, b, b.length, 0) >>> 0
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
function framesFrom(data) {
  if (!data) return {}
  const p = data.subarray(24)
  check(
    p.length && p.length <= 1048576 && view(data).getUint32(16) === 1 && crc(p) === view(data).getUint32(20),
    '变量图框记录损坏',
  )
  const rows = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(p))
  check(
    rows && typeof rows === 'object' && !Array.isArray(rows) && Object.keys(rows).length <= 4096,
    '图框数量无效',
  )
  for (const [key, v] of Object.entries(rows)) {
    check(
      /^[1-9]\d{0,9}$/.test(key) &&
        Array.isArray(v) &&
        v.length === 8 &&
        v.every((x) => Number.isInteger(x) && Math.abs(x) <= 1e7) &&
        [2, 3, 6, 7].every((i) => v[i] > 0 && v[i] <= 300000),
      '变量图框超出范围',
    )
  }
  return rows
}
function framesBytes(frames) {
  if (!Object.keys(frames).length) return null
  const payload = new TextEncoder().encode(JSON.stringify(frames))
  const b = concatBytes([magic, be32(1), be32(crc(payload)), payload])
  framesFrom(b)
  return b
}
export function loadVariables(d, scan, warn) {
  if (!scan) return
  const b = d.original
  let rows
  try {
    rows = resources(b, scan)
  } catch {
    return
  }
  const vars = rows.filter((r) => adobe(b, r) || owned(r))
  if (!vars.length) return
  d.variableRecords = vars.map((r) => ({ id: r.id, bytes: b.subarray(r.start, r.end) }))
  try {
    const map = new Map(vars.map((r) => [r.id, r.payload]))
    const frames = vars.filter(owned)
    check(map.size === vars.length && map.has(7000) && frames.length <= 1, '模板资源有重复或缺失')
    const bindings = readBindings(map.get(7000))
    const { sets, path } = readDataSets(map.get(7001), bindings)
    const layerIds = new Map()
    for (const r of scan.records)
      if (r.id && r.divider !== 3) layerIds.set(r.id, (layerIds.get(r.id) || 0) + 1)
    check(
      bindings.every((b) => (layerIds.get(b.id) || 0) < 2),
      '变量指向重复图层编号',
    )
    const missing = bindings.filter((b) => !layerIds.has(b.id))
    if (missing.length) {
      d.missingVariableIds = [...new Set(missing.map((b) => b.id))]
      d.reservedIds = new Set([...(d.reservedIds || []), ...d.missingVariableIds])
      while (d.reservedIds.has(d.nextId)) d.nextId++
      warn('模板中有 ' + missing.length + ' 项变量找不到原图层，请重新指定')
    }
    d.variables = { bindings, sets, frames: framesFrom(frames[0]?.payload) }
    d.variableDataPath = path
  } catch (e) {
    d.variableWarning = '保留原始变量记录。' + e.message
    warn(d.variableWarning)
  }
}
// Keep resource names, signatures, order and padded bytes for all untouched
// records. Photoshop chooses MeSa for the two XML resources. A private frame
// is only needed to keep the original placement box across successive swaps.
export function saveVariables(d, bytes) {
  const changes = d.variableChanges
  if (!changes) return bytes
  const scan = scanPSD(bytes),
    rows = resources(bytes, scan)
  const { bindings, sets, frames } = d.variables
  const edits = new Map()
  if (changes.sets) edits.set(7001, dataSetBytes(sets, d.variableDataPath))
  if (changes.bindings) edits.set(7000, bindingBytes(bindings))
  if (changes.frames) {
    const p = framesBytes(frames)
    let id = rows.find(owned)?.id
    if (p && id == null) {
      id = 4989
      const used = new Set(rows.map((r) => r.id))
      while (id >= 4001 && used.has(id)) id--
      check(id >= 4001, '没有空闲的变量图框记录位置')
    }
    if (id != null) edits.set(id, p)
  }
  const left = new Map(edits),
    sections = []
  const push = (head, payload) => {
    if (!payload) return
    sections.push(head, be32(payload.length), payload)
    if (payload.length % 2) sections.push(Uint8Array.of(0))
  }
  for (const r of rows) {
    if (!edits.has(r.id)) {
      sections.push(bytes.subarray(r.start, r.end))
      continue
    }
    check(left.has(r.id) && (adobe(bytes, r) || owned(r)), '变量资源编号冲突')
    push(bytes.subarray(r.start, r.size), left.get(r.id))
    left.delete(r.id)
  }
  for (const [id, p] of left)
    push(concatBytes([signature(id >= 7000 ? 'MeSa' : '8BIM'), be16(id), be16(0)]), p)
  return concatBytes([
    bytes.subarray(0, scan.resources),
    be32(sections.reduce((sum, p) => sum + p.length, 0)),
    ...sections,
    bytes.subarray(scan.layerMask),
  ])
}
export function verifyVariables(d, after) {
  if (!d.variableRecords && !d.variableChanges && !d.variables) return
  const untouched = (rec) => {
    const c = d.variableChanges
    return !(rec.id === 7000 ? c?.bindings : rec.id === 7001 ? c?.sets : c?.frames)
  }
  const before = (d.variableRecords || []).filter(untouched)
  const out = (after.variableRecords || []).filter(untouched)
  check(
    before.length === out.length && before.every((v, i) => equalBytes(v.bytes, out[i].bytes)),
    '未编辑的变量记录发生变化',
  )
  if (!d.variableChanges) return
  const current = d.variables
  if (!current.bindings.length && d.variableChanges.bindings) {
    check(!after.variableRecords?.length, '清除变量后仍有模板记录')
    return
  }
  check(same(current, after.variables), '数据组、图层绑定或图框回读不一致')
}
