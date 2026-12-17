// Create an isolated subdocument for the selection. Do not use a snapshot of the
// parent as the file template: it can include thumbnails, XMP, annotations,
// unrelated embedded sources and other project-level data.
import { check } from './surface.js'
import { transferStack } from './transfer.js'
import { pageRect } from './geometry-plan.js'
import { smartLayerBounds } from './smart-bounds.js'
import { cleanFilename, placeSmart } from './smart.js'
import { pruneAssets } from './linked-data.js'
import { smartCanvas } from './smart-pixels.js'
import { adjustmentObject } from './adjustment-object.js'
import { applyOperation, emptyDocument, flatten, locate, saveDocument } from './document.js'

// Only a derived copy gets these semantics. An ordinary conversion keeps
// its existing lock checks, single-layer defaults and fresh rendering.
const protectedBase = Symbol('protectedBase')
export function packForDelivery(d, count, name) {
  const state = {}
  const id = applyOperation(d, {
    op: 'convertSmart',
    ids: d.layers.slice(0, count).map((l) => l.id),
    bounds: 'canvas',
    name,
    [protectedBase]: state,
  })
  return { id, ...state }
}

function pack(d, selected, box, tight, ops) {
  const { left, top, right, bottom } = box
  const target = emptyDocument(right - left, bottom - top)
  Object.assign(target, {
    mode: d.mode,
    depth: d.depth,
    psb: tight || !d.original || !!d.psb,
    resolution: d.resolution,
    globalAngle: d.globalAngle,
    globalAltitude: d.globalAltitude,
    profile: d.profile,
    workingProfile: d.workingProfile,
    untagged: d.untagged,
    profileChanged: !!(d.profile || d.untagged),
    dirty: true,
    layersChanged: true,
    recompose: true,
  })
  // Existing whole-canvas recipes call smartComp after conversion. Carry
  // the index together with the selected layers' states, not the parent PSD.
  const keepComps = !tight && !!d.layerComps?.list.length
  if (keepComps) {
    check(!d.compBlocked, '无法隔离此文档的图层复合，请先检查复合记录')
    target.layerComps = {
      ...d.layerComps,
      list: d.layerComps.list.map((c, i) => ({ ...c, _origin: i })),
    }
    target.compIndexChanged = true
  }
  target.layers = transferStack(d, target, selected, -left, -top, { ...ops, keepLayerIds: true, keepComps })
  target.nextId = d.nextId
  return target
}

export function convertSmart(d, o, ops) {
  const { make, mark } = ops
  const delivery = o[protectedBase]
  const ids = o.ids ?? [o.id]
  const mode = o.bounds ?? 'canvas'
  check(mode === 'layers' || mode === 'canvas', '请选择图层范围或完整画布')
  check(o.ids == null || o.id == null, '请使用单个图层或一组图层')
  check(Array.isArray(ids) && ids.length > 0, '请先选择图层')
  const items = ids.map((id) => locate(d, id)).sort((a, b) => a.index - b.index)
  const { list, index } = items[0]
  check(
    items.every((row, i) => row.list === list && row.index === index + i),
    '请选择相邻的同级图层',
  )
  check(delivery || items.every((row) => !row.l.locked), '请先解除图层锁定')
  const selected = items.map((row) => row.l)
  const all = flatten(selected)
  if (d.txtCache && !d.textDocument) check(!all.some((a) => a.type === 'text'), '无法隔离此文档的文字索引')
  check(!all.some((l) => l.artboard), '请选中画板内的图层再转换')
  const tight = mode === 'layers'
  const box = tight ? smartLayerBounds(d, selected) : pageRect(d)
  const contents = pack(d, selected, box, tight, ops)
  if (delivery) {
    // If the prefix includes the complete cached base it can be used as
    // is. Never bake a higher layer into the cache for a shorter prefix.
    const reusable =
      d.composite &&
      !d.compositeIncomplete &&
      d.versionInfo?.hasRealMergedData !== false &&
      (!d.recompose || d.recompose.areas) &&
      selected.length >= d.baseCount &&
      !d.layers[d.baseCount]?.clipping
    if (reusable) {
      contents.composite = d.composite
      contents.baseCount = d.baseCount
      contents.recompose = d.recompose
    }
    delivery.cached = !!reusable
  }
  const one = !delivery && items.length === 1 ? contents.layers[0] : null
  const outer = {}
  if (one) {
    outer.blendMode = one.blendMode === 'pass through' ? 'normal' : one.blendMode
    // In the native command opacity and visibility stay inside the object.
    // Keep the original whole-page automation behavior for old recipes.
    if (!tight) {
      outer.opacity = one.opacity
      outer.hidden = one.hidden
      one.hidden = false
      one.opacity = 1
      if (one.blendMode !== 'pass through') one.blendMode = 'normal'
      mark(one, 'opacity', 'hidden', 'blendMode')
    }
  }
  const bottom = contents.layers[0]
  if (!delivery && bottom.clipping) {
    bottom.clipping = false
    mark(bottom, 'clipping')
    outer.clipping = true
  }
  const name = o.name ?? (tight || one ? selected.at(-1).name : '智能对象')
  const protectedFile = delivery && adjustmentObject(contents)
  if (delivery) {
    delivery.child = protectedFile.editable
    delivery.previews = protectedFile.previews
  }
  const placed = placeSmart(d, {
    data: protectedFile?.data ?? saveDocument(contents),
    filename: cleanFilename(name).slice(0, 251) + (contents.psb ? '.psb' : '.psd'),
    canvas: protectedFile?.canvas ?? smartCanvas(contents),
    resolution: d.resolution,
    fit: false,
    x: box.left,
    y: box.top,
  })
  const result = make(d, name, { ...placed, ...outer })
  list.splice(index, items.length, result)
  pruneAssets(d, all, flatten(d.layers))
  d.recompose = true
  return result.id
}
