// PSD 'shmd' is a table, not a single timestamp. Preserve unrelated entries
// including animation, XMP extensions, private metadata and their copy flags.
import { mergeTimelineLayer } from './timeline-record.js'
import { check } from './surface.js'
import { view, be32, signature, resources, replaceResources } from './resources.js'
import { readDescriptor, replaceField, patchDescriptor, tagData } from './descriptor-bytes.js'
import { concatBytes as join } from './channel-bytes.js'

const text = (b, i) => String.fromCharCode(...b.subarray(i, i + 4))
export function metadataEntries(bytes, block) {
  if (!block) return []
  const v = view(bytes),
    limit = block.data + block.length,
    count = v.getUint32(block.data)
  check(count <= 65535 && limit <= bytes.length, '图层元数据表超出范围')
  const list = []
  let pos = block.data + 4
  for (let i = 0; i < count; i++) {
    check(pos + 16 <= limit && ['8BIM', '8ELE'].includes(text(bytes, pos)), '图层元数据项损坏')
    const length = v.getUint32(pos + 12)
    const end = pos + 16 + length
    check(end <= limit, '图层元数据长度无效')
    list.push({
      key: text(bytes, pos + 4),
      header: bytes.subarray(pos, pos + 12),
      data: bytes.subarray(pos + 16, end),
      raw: bytes.subarray(pos, end),
    })
    pos = end
  }
  check(!bytes.subarray(pos, limit).some((v) => v), '图层元数据尾部含有附加信息，无法安全重写')
  return list
}
export function descriptorRows(field) {
  check(field?.type === 'VlLs', '未找到描述符列表')
  const b = field.payload,
    v = view(b),
    n = v.getUint32(0),
    items = []
  check(n <= 65535, '描述符列表过长')
  let pos = 4
  for (let i = 0; i < n; i++) {
    check(text(b, pos) === 'Objc', '描述符列表项格式不匹配')
    const d = readDescriptor(b, pos + 4, false)
    items.push({ d, raw: b.subarray(pos, d.end) })
    pos = d.end
  }
  check(pos === b.length, '描述符列表边界无效')
  return items
}
export function descriptorList(field, items) {
  return replaceField(field, join([be32(items.length), ...items]))
}
export function descriptorLike(prior, latest, fields) {
  if (!prior) return latest.raw
  const edits = new Map()
  for (const k of fields) edits.set(k, latest.d.at(k)?.bytes)
  if (!edits.size) return prior.raw
  return join([signature('Objc'), patchDescriptor(prior.d, edits)])
}
function composedSettings(previous, updated, plan, frame = false) {
  const key = frame ? 'LaSt' : 'layerSettings'
  const specific = frame ? 'LSpc' : 'layerSpecific'
  const vector = frame ? 'VMsk' : 'vectorMask'
  const layerId = frame ? 'LaID' : 'LyrI'
  const old = readDescriptor(previous),
    fresh = readDescriptor(updated)
  const before = descriptorRows(old.at(key)),
    encoded = descriptorRows(fresh.at(key))
  check(plan?.length === encoded.length, '复合索引与图层状态不一致')
  const output = encoded.map((item, i) => {
    const row = plan[i],
      prior = before[row._origin]
    if (!prior) return item.raw
    // Sparse records inherit individual fields. Materialise any values which
    // now come from a different predecessor. Keep unknown descriptor members.
    const fields = new Set(['enab', 'Ofst', vector, frame ? 'FrLs' : 'compList'])
    if (frame) fields.add('IMsk')
    for (const k of ['Lefx', frame ? 'FXRf' : 'FXRefPoint', 'blendOptions', specific]) {
      if (row._appearance || (!prior.d.at(k) && item.d.at(k))) fields.add(k)
    }
    if (row._smart) fields.add(specific)
    if (!fields.has('blendOptions') && !fields.has(specific)) return descriptorLike(prior, item, fields)
    const edits = new Map()
    for (const k of fields) edits.set(k, item.d.at(k)?.bytes)
    for (const k of ['blendOptions', specific, vector, 'IMsk']) {
      if (!fields.has(k)) continue
      const a = prior.d.at(k),
        b = item.d.at(k)
      if (!a?.child || !b?.child) continue
      const changed = new Map(b.child.items.map((e) => [e.key, e.bytes]))
      edits.set(k, replaceField(a, patchDescriptor(a.child, changed)))
    }
    return join([signature('Objc'), patchDescriptor(prior.d, edits)])
  })
  const changes = new Map([[key, descriptorList(old.at(key), output)]])
  if (fresh.at(layerId)) changes.set(layerId, fresh.at(layerId).bytes)
  if (fresh.at('origFXRefPoint') && !old.at('origFXRefPoint'))
    changes.set('origFXRefPoint', fresh.at('origFXRefPoint').bytes)
  return patchDescriptor(old, changes)
}
function metadataEntry(header, payload) {
  const pad = payload.length % 2
  return join([header, be32(payload.length + pad), payload, new Uint8Array(pad)])
}
export function patchMetadata(original, old, fresh, next, changes, entry, map) {
  const handlers = new Map()
  if (changes.has('compData')) handlers.set('cmls', (a, b) => composedSettings(a, b, entry.compRows))
  if (changes.has('timelineData')) handlers.set('tmln', (a, b) => mergeTimelineLayer(a, b, entry.timeline))
  if (changes.has('frameData')) handlers.set('mlst', (a, b) => composedSettings(a, b, entry.frameRows, true))
  if (changes.has('frameFlags'))
    handlers.set('mdyn', (a, b) => {
      check(a.length >= 4 && b.length >= 4, '帧统一标志不完整')
      const bytes = Uint8Array.from(a)
      bytes[2] = b[2]
      bytes[3] = (a[3] & 0xf8) | (b[3] & 7)
      return bytes
    })
  if (!handlers.size) return
  const get = (r) => {
    const blocks = r.blocks.filter((b) => b.key === 'shmd')
    check(blocks.length <= 1, '图层包含多个元数据表')
    return blocks[0]
  }
  const prior = get(old),
    updated = get(next)
  const before = metadataEntries(original, prior),
    after = metadataEntries(fresh, updated)
  const kept = [],
    used = new Set()
  for (const a of before) {
    if (!handlers.has(a.key)) {
      kept.push(a.raw)
      continue
    }
    check(!used.has(a.key), '元数据项重复 ' + a.key)
    used.add(a.key)
    const b = after.find((e) => e.key === a.key)
    if (b) kept.push(metadataEntry(a.header, handlers.get(a.key)(a.data, b.data)))
  }
  for (const b of after) {
    if (!handlers.has(b.key) || used.has(b.key)) continue
    kept.push(b.raw)
  }
  const data = join([be32(kept.length), ...kept])
  if (prior || kept.length)
    map.set('shmd', kept.length ? tagData('shmd', data, { large: prior?.large || false }) : new Uint8Array())
}

export function saveCompIndex(doc, bytes, scan, fresh, next) {
  if (!doc.compIndexChanged) return bytes
  const get = (b, s) => resources(b, s).find((r) => r.standard && r.id === 1065)?.payload
  const old = get(bytes, scan),
    base = get(fresh, next)
  let payload = base
  if (doc.layerComps?.list.length) {
    check(base, '写入复合列表失败')
    if (old) {
      const a = readDescriptor(old),
        b = readDescriptor(base)
      const before = descriptorRows(a.at('list')),
        after = descriptorRows(b.at('list'))
      const out = after.map((item, i) => {
        const comp = doc.layerComps.list[i]
        const changed = comp._changes || []
        return descriptorLike(before[comp._origin], item, changed)
      })
      payload = patchDescriptor(
        a,
        new Map([
          ['list', descriptorList(a.at('list'), out)],
          ['lastAppliedComp', b.at('lastAppliedComp')?.bytes],
        ]),
      )
    }
  } else payload = null
  return replaceResources(bytes, scan, new Map([[1065, payload]]))
}
