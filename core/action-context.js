import { check } from './surface.js'

// Snapshots are local to one execution. Never put a stack of snapshots into
// the document or inherit it from a previous tab, file or batch row.
const archives = new WeakMap()
export function checkpoint(doc, o, session, snapshot) {
  const owner = session || doc
  const records = archives.get(owner) ?? new Map()
  if (o.action === 'mark') {
    check(o.replace || !records.has(o.name), '同名快照已存在 · ' + o.name)
    check(records.size < 32 || records.has(o.name), '单个批次最多保留 32 份快照')
    records.set(o.name, snapshot(doc))
    archives.set(owner, records)
    return
  }
  const original = records.get(o.name)
  check(original, '本次操作找不到快照 · ' + o.name)
  if (o.action === 'remove') {
    records.delete(o.name)
    return
  }
  check(o.action === 'restore', '未知快照操作')
  const next = snapshot(original)
  // Do not repurpose aliases still held by the calling action.
  next.nextId = Math.max(doc.nextId, next.nextId)
  for (const key of Object.keys(doc)) if (!Object.hasOwn(next, key)) delete doc[key]
  Object.assign(doc, next)
  return doc.layers.at(-1)?.id
}
export function targetLayer(doc, o, { locate, flatten }) {
  const relation = ['above', 'below'].includes(o.where)
  check(
    relation === (o.id != null) && Number(!!o.where) + Number(!!o.name) === 1,
    '按唯一名称、顶底位置或给定图层的相邻位置查找',
  )
  if (o.name) {
    const layers = flatten(doc.layers).filter((l) => l.name === o.name)
    check(layers.length > 0, '找不到图层 · ' + o.name)
    check(layers.length === 1, '找到多个同名图层 · ' + o.name)
    return layers[0]
  }
  if (relation) {
    const { list, index } = locate(doc, o.id)
    const l = list[index + (o.where === 'above' ? 1 : -1)]
    check(l, '该方向没有相邻的同级图层')
    return l
  }
  check(doc.layers.length && ['top', 'bottom'].includes(o.where), '找不到目标图层')
  return o.where === 'top' ? doc.layers.at(-1) : doc.layers[0]
}
