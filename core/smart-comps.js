// A single PSD resource may back many different Smart Object instances.
// Never edit the linked payload merely to change one instance's comp.
import { check } from './surface.js'
import { view, resources } from './resources.js'
import { readDescriptor } from './descriptor-bytes.js'
import { descriptorRows } from './layer-metadata.js'
import { applyComp, sourceComp, compByRef } from './layer-comps.js'
import { openDocument } from './document.js'
import { smartCanvas } from './smart-pixels.js'
import { assetById } from './linked-data.js'
import { renderSmart, assetFormat, cachedSource, cacheSource } from './smart.js'
import { renderStack } from './stack-statistics.js'

const compIndexes = new WeakMap()
const decoder = new TextDecoder('utf-16be')
function readIndex(bytes) {
  // Only read the layer comp index. Do not decode any child pixels, links,
  // or layers on every refresh of the parent Properties panel.
  const v = view(bytes)
  const size = 30 + v.getUint32(26)
  const end = size + 4 + v.getUint32(size)
  check(end <= bytes.length, '智能对象的图像资源越界')
  const item = resources(bytes, { resources: size, layerMask: end }).find((r) => r.standard && r.id === 1065)
  if (!item) return
  const info = readDescriptor(item.payload)
  const list = descriptorRows(info.at('list')).map(({ d }, index) => {
    const name = d.at('Nm  '),
      id = d.at('compID')
    check(name?.type === 'TEXT' && id?.type === 'long', '复合索引不完整')
    return {
      index,
      id: view(id.payload).getInt32(0),
      name: decoder.decode(name.payload.subarray(4)).replace(/\0+$/, ''),
    }
  })
  const current = info.at('lastAppliedComp')
  return { list, lastApplied: current && view(current.payload).getInt32(0) }
}
export function smartCompIndex(file) {
  if (!file?.data || !['psd', 'psb'].includes(assetFormat(file))) return
  if (!compIndexes.has(file)) {
    let info
    try {
      info = readIndex(file.data)
    } catch {
      info = { list: [], blocked: true }
    }
    compIndexes.set(file, info)
  }
  return compIndexes.get(file)
}
export function describeInstance(file, p) {
  const info = smartCompIndex(file)
  if (!info && !(sourceComp(p) > 0)) return
  const selected = sourceComp(p)
  return { selected, ...info, missing: selected > 0 && !info?.list.some((i) => i.id === selected) }
}
function mark(l, ...fields) {
  for (const f of fields) if (!l.fields.includes(f)) l.fields.push(f)
}
export function variantCanvas(file, p, depth = 0) {
  check(p.type !== 'image stack' || p.stackMode, '此智能对象的堆栈参数受保护，无法重算')
  const cached = cachedSource(file, p)
  if (cached) return cached
  if (!file?.data || !['psd', 'psb'].includes(assetFormat(file))) return
  check(depth < 12, '嵌入智能对象的复合层级过深')
  const child = selectChildComp(openDocument(file.data), p, depth)
  return cacheSource(
    file,
    p.stackMode ? renderStack(child, { mode: p.stackMode }, { native: true }).canvas : smartCanvas(child),
    p,
  )
}
// Both the rendered placement and a conversion to live layers use the
// selected instance state, not whichever comp the source last displayed.
export function selectChildComp(child, p, depth = 0) {
  const id = sourceComp(p)
  if (id !== -1 && id !== 0) {
    check(!child.compBlocked && child.compatibility.editable, '无法读取智能对象中的图层复合')
    if (child.layerComps?.lastApplied !== id) {
      applyComp(child, { action: 'apply', compId: id }, { mark, smart: selectSmartComp, depth: depth + 1 })
      child.dirty = child.layersChanged = true
    } else compByRef(child, { compId: id })
  }
  return child
}
function placement(p, id, info) {
  return { ...p, comp: id, compInfo: { compID: id, originalCompID: info?.lastApplied ?? -1 } }
}
export function selectSmartComp(d, l, o, record, depth = 0) {
  const prev = l.placedLayer
  check(prev, '请选择智能对象')
  check(!prev.filter || !d.filterStoreProtected, '智能滤镜缓存受保护')
  const file = assetById(d, prev.id)
  check(file?.data && ['psd', 'psb'].includes(assetFormat(file)), '请先嵌入含图层复合的 PSD 或 PSB')
  const info = smartCompIndex(file)
  check(!info?.blocked, '该智能对象的复合索引受保护')
  const id = o.compId === 0 || o.compId === -1 ? -1 : compByRef({ layerComps: info }, o).comp.id
  const p = placement(prev, id, info)
  const src = variantCanvas(file, p, depth)
  check(src, '无法渲染智能对象内容')
  l.placedLayer = p
  Object.assign(l, renderSmart(d, l, src, o))
  record(l, 'smartComp', 'pixels')
  d.recompose = true
}
// A child "Save" refreshes each instance using its own choice. The child
// may have removed one of its own comps since the last parent save.
export function refreshVariant(file, n, p, defaultCanvas, record) {
  const id = sourceComp(p)
  const records = [
    ['compStates', 'compData'],
    ['frameStates', 'frameData'],
  ]
  const changed = id !== -1 && id !== 0
  if (!changed && !records.some(([k]) => n[k] && Object.values(n[k]).some((v) => v.placedLayerCompId > 0)))
    return defaultCanvas
  const info = smartCompIndex(file)
  check(!info?.blocked, '新素材的复合索引不完整')
  const available = new Set(info?.list.map((t) => t.id) || [])
  for (const [k, field] of records) {
    if (!n[k]) continue
    let missing = false
    const states = {}
    for (const [key, s] of Object.entries(n[k])) {
      const ref = s.placedLayerCompId
      const absent = ref != null && ref !== -1 && ref !== 0 && !available.has(ref)
      if (absent) missing = true
      states[key] = absent ? { ...s, placedLayerCompId: -1, _smart: true } : s
    }
    if (missing) {
      n[k] = states
      record(n, field)
    }
  }
  if (!changed) return defaultCanvas
  const exists = available.has(id)
  Object.assign(p, placement(p, exists ? id : -1, info))
  record(n, 'smartComp')
  return exists ? variantCanvas(file, p) : defaultCanvas
}
