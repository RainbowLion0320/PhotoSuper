// Photoshop stores smart filters as nested action descriptors inside SoLd.
// Keep stable source indices across copies, reorders and undo. Third-party
// filters that the codec skipped must remain in the stack, in the right slot.
import { check } from './surface.js'
import { be32, signature, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { readDescriptor, replaceField, patchDescriptor } from './descriptor-bytes.js'

function records(entry) {
  check(entry?.type === 'VlLs', '缺少智能滤镜列表')
  const buf = entry.payload,
    v = view(buf),
    count = v.getUint32(0)
  check(count <= 4096, '滤镜数量超出范围')
  let at = 4
  const result = []
  for (let i = 0; i < count; i++) {
    check(v.getUint32(at) === 0x4f626a63, '无法识别的滤镜记录')
    const descriptor = readDescriptor(buf, at + 4, false)
    result.push({ descriptor, raw: buf.subarray(at, descriptor.end) })
    at = descriptor.end
  }
  check(at === buf.length, '智能滤镜长度异常')
  return result
}
function unknownItem({ descriptor: d }) {
  const name = d.at('Nm  ')?.payload
  const color = d.at('blendOptions')?.child
  const opacity = color?.at('Opct')?.payload
  return {
    type: 'unknown',
    name: name ? new TextDecoder('utf-16be').decode(name.subarray(4)).replace(/\0+$/, '') : '外部滤镜',
    enabled: d.at('enab')?.payload[0] !== 0,
    opacity: opacity?.length === 12 ? view(opacity).getFloat64(4) / 100 : 1,
    blendMode: 'normal',
    hasOptions: false,
  }
}
function align(parsed, raw) {
  if (parsed.length === raw.length) return parsed
  const items = raw.map(unknownItem)
  // Disallow an ambiguous alignment, including duplicate localized names
  // where only one of the same-named filters was recognized.
  let i = 0,
    k = items.length - 1
  const match = (n, j) => items[n].name === parsed[j].name && items[n].enabled === parsed[j].enabled
  const slots = []
  for (let j = 0; j < parsed.length; j++) {
    while (i < items.length && !match(i, j)) i++
    check(i < items.length, '滤镜顺序不一致')
    slots.push(i++)
  }
  for (let j = parsed.length - 1; j >= 0; j--) {
    while (k >= 0 && !match(k, j)) k--
    check(k === slots[j], '存在同名且无法区分的滤镜')
    items[k--] = parsed[j]
  }
  return items
}
export function trackFilters(l, r, bytes, warn) {
  const filter = l.placedLayer?.filter
  if (!filter) return
  try {
    const block = r?.blocks.find((b) => b.key === 'SoLd' || b.key === 'SoLE')
    check(block, '缺少置入记录')
    const desc = readDescriptor(bytes.subarray(block.data, block.end), 8)
    const raw = records(desc.at('filterFX')?.child.at('filterFXList'))
    const list = align(filter.list, raw)
    if (filter.list.length !== list.length) warn('文件中有外部滤镜。其参数已保留，重新渲染可能需要原插件。')
    filter.sourceCount = raw.length
    filter.list = list.map((f, sourceIndex) => ({ ...f, sourceIndex }))
  } catch {
    filter.protected = true
    warn('无法安全匹配智能滤镜列表，已保留此滤镜组的全部记录。')
  }
}

// A temporary, normalized encoding of both the current and initial settings
// lets us identify the exact changed wires without hardcoding plug-in keys.
// Neither the extra comparisons nor placeholders ever enter the saved list.
export function filterForWriter(filter) {
  if (!filter || filter.sourceCount == null) return filter
  const comparisons = []
  const list = filter.list.map((f) => {
    if (f.sourceIndex == null) return f
    if (f.original && f.filter !== f.original.filter) {
      comparisons.push(f.original)
      return f
    }
    return {
      ...f,
      type: 'average',
      foregroundColor: f.foregroundColor || { r: 0, g: 0, b: 0 },
      backgroundColor: f.backgroundColor || { r: 255, g: 255, b: 255 },
    }
  })
  return { ...filter, list: list.concat(comparisons) }
}
const same = (a, b) => a?.length === b?.length && a?.every((v, i) => v === b[i])
function mergeChanges(old, from, to) {
  const edits = new Map()
  for (const entry of to.items) {
    const before = from.at(entry.key)
    if (same(before?.bytes, entry.bytes)) continue
    const current = old.at(entry.key)
    if (current?.child && before?.child && entry.child)
      edits.set(entry.key, replaceField(current, mergeChanges(current.child, before.child, entry.child)))
    else edits.set(entry.key, entry.bytes)
  }
  for (const entry of from.items) if (!to.at(entry.key)) edits.set(entry.key, null)
  return patchDescriptor(old, edits)
}
function patchItem(old, next, f, comparison) {
  const orig = f.original
  if (!orig) return old.raw
  const a = old.descriptor,
    b = next.descriptor,
    edits = new Map()
  if (f.enabled !== orig.enabled) edits.set('enab', b.at('enab').bytes)
  if (f.opacity !== orig.opacity || f.blendMode !== orig.blendMode) {
    const before = a.at('blendOptions'),
      after = b.at('blendOptions')
    if (before?.child) {
      const changes = new Map()
      if (f.opacity !== orig.opacity) changes.set('Opct', after.child.at('Opct').bytes)
      if (f.blendMode !== orig.blendMode) changes.set('Md  ', after.child.at('Md  ').bytes)
      edits.set('blendOptions', replaceField(before, patchDescriptor(before.child, changes)))
    } else edits.set('blendOptions', after.bytes)
  }
  for (const [k, key] of [
    ['foregroundColor', 'FrgC'],
    ['backgroundColor', 'BckC'],
  ])
    if (f[k] !== orig[k]) edits.set(key, b.at(key).bytes)
  if (comparison) {
    const before = a.at('Fltr'),
      normalized = comparison.descriptor.at('Fltr'),
      after = b.at('Fltr')
    check(before?.child && normalized?.child && after?.child, '无法安全编辑该滤镜选项')
    edits.set('Fltr', replaceField(before, mergeChanges(before.child, normalized.child, after.child)))
  }
  return join([signature('Objc'), patchDescriptor(a, edits)])
}
export function patchFilters(current, updated, filter) {
  if (!current || !updated) return updated?.bytes
  check(!filter.protected && current.child && updated.child, '智能滤镜已受保护')
  const a = current.child,
    b = updated.child
  const before = a.at('filterFXList'),
    old = records(before),
    next = records(b.at('filterFXList'))
  check(old.length === filter.sourceCount, '滤镜原始记录数量已变化')
  let comp = filter.list.length
  const items = filter.list.map((f, i) => {
    if (f.sourceIndex == null) return next[i].raw
    check(old[f.sourceIndex], '智能滤镜已丢失')
    const comparison = f.original && f.filter !== f.original.filter ? next[comp++] : null
    return patchItem(old[f.sourceIndex], next[i], f, comparison)
  })
  check(comp === next.length, '编码的智能滤镜数量异常')
  const edits = new Map([['filterFXList', replaceField(before, join([be32(items.length), ...items]))]])
  for (const key of ['enab', 'filterMaskEnable', 'filterMaskLinked', 'filterMaskExtendWithWhite']) {
    const fresh = b.at(key)
    if (fresh && (!a.at(key) || !same(a.at(key).payload, fresh.payload))) edits.set(key, fresh.bytes)
  }
  return replaceField(current, patchDescriptor(a, edits))
}
