// Photoshop can discard an unsupported adjustment on resave. Keep the
// adjustment together with its inputs, not just its isolated (empty)
// pixels. The working document and its editable stack are never replaced.
import { check } from './surface.js'
import { flatten, snapshot, renderDocument } from './document.js'
import { assetById } from './linked-data.js'
import { packForDelivery } from './smart-convert.js'
import { captureLayer } from './layer-comps.js'
import { sliceItems, isLayerSlice } from './slice-layout.js'
import { canSaveAppearance, photoshopRisks } from './adjustment-risk.js'
import { compareCanvases } from './difference.js'
import { displayCanvas } from './color-view.js'

export const protectedName = '调整层 · 请用 PhotoSuper 编辑内容'

// The stack is bottom first. Cutting a clipping chain, a link group or
// instances sharing one smart source changes how a later edit propagates.
// Record the last dependent root just once, then close over dependencies.
export function protectionPlan(doc, photoshop = photoshopRisks(doc)) {
  const roots = doc.layers.map((l) => flatten([l]))
  const sourceLayers = roots.reduce((n, group) => n + group.length, 0)
  const unsafe = new Set(photoshop.map((r) => r.id))
  const links = new Map(),
    instances = new Map()
  let count = 0,
    embeddedLayers = 0
  for (const [i, group] of roots.entries())
    for (const l of group) {
      if (unsafe.has(l.id)) count = i + 1
      if (l.linkGroup) links.set(l.linkGroup, i + 1)
      if (l.placedLayer?.id) instances.set(l.placedLayer.id, i + 1)
    }
  const embedded = new Set()
  let board = false
  for (let i = 0; i < count; i++) {
    for (const l of roots[i]) {
      embedded.add(l.id)
      embeddedLayers++
      if (l.artboard) board = true
      count = Math.max(count, links.get(l.linkGroup) || 0, instances.get(l.placedLayer?.id) || 0)
    }
    if (doc.layers[i + 1]?.clipping) count = Math.max(count, i + 2)
  }
  let blocked
  if (!count) blocked = '当前文档没有检测到需要保护的图层，可直接保存分层稿。'
  else if (!canSaveAppearance(doc)) blocked = '需要完整且可编辑的 RGB、灰度、CMYK 或 Lab 文档。'
  else if (board) blocked = '保护范围包含画板。请先将相应画板导出为独立文档。'
  else if (doc.videoMode || doc.frameMode || doc.framesBlocked || doc.timelineBlocked)
    blocked = '时间轴或帧动画依赖原始图层，请保留分层原稿或单独导出当前帧。'
  else if (doc.compBlocked) blocked = '请先检查无法隔离的图层复合记录。'
  else if (sliceItems(doc).some((s) => isLayerSlice(s) && embedded.has(s.associatedLayerId)))
    blocked = '保护范围含有图层切片，请先把关联切片转换为用户切片。'
  return {
    count,
    sourceLayers,
    embeddedLayers,
    remainingLayers: sourceLayers - embeddedLayers,
    top: doc.layers[count - 1]?.name,
    photoshop,
    blocked,
  }
}

// A parent comp selects the identically numbered comp in the embedded
// object. Retain the original settings for unaffected layers.
function mapComps(source, copy, l) {
  if (!source.layerComps?.list.length) return
  const compStates = { 0: captureLayer(l) }
  const list = source.layerComps.list.map((comp, i) => {
    compStates[comp.id] = { ...captureLayer(l), placedLayerCompId: comp.id }
    return comp.capturedInfo & 8
      ? comp
      : {
          ...comp,
          _origin: comp._origin ?? i,
          capturedInfo: comp.capturedInfo | 8,
          _changes: [...(comp._changes || []), 'capturedInfo'],
        }
  })
  l.compStates = compStates
  l.fields.push('compData')
  copy.layerComps = { ...source.layerComps, list }
  copy.compIndexChanged = true
  copy.compWarnings = source.compWarnings
}

export function protectedCopy(source) {
  const { blocked, ...plan } = protectionPlan(source)
  check(!blocked, blocked)
  const doc = snapshot(source)
  const name = plan.photoshop.some((r) => r.code === 'gradientStopLimit')
    ? '兼容图层 · 请用 PhotoSuper 编辑内容' : protectedName
  const { id, child, cached, previews } = packForDelivery(doc, plan.count, name)
  const layer = doc.layers[0]
  check(layer.id === id && layer.placedLayer, '未能建立兼容图层智能对象')
  mapComps(source, doc, layer)
  const file = assetById(doc, layer.placedLayer.id)
  const inner = photoshopRisks(child)
  check(
    !photoshopRisks(doc).length &&
      inner.length === plan.photoshop.length &&
      inner.every(
        (r, i) =>
          r.kind === plan.photoshop[i].kind &&
          r.id === plan.photoshop[i].id &&
          r.code === plan.photoshop[i].code,
      ),
    '相关图层未能完整移入智能对象，已取消生成副本',
  )
  return {
    doc,
    report: {
      ...plan,
      id,
      name: layer.name,
      cached,
      previews,
      format: child.psb ? 'PSB' : 'PSD',
      layers: plan.remainingLayers + 1,
      mode: doc.mode,
      depth: doc.depth,
      bytes: file.data.byteLength,
      extraChannels: doc.plates?.length ?? 0,
      comps: doc.layerComps?.list.length ?? 0,
    },
  }
}

// This compares the displayed copy, separately from the exact native
// adjustment and embedded-byte checks performed on both saves.
export function protectedReport(source, saved, report, review) {
  const view = (d) => displayCanvas(d, renderDocument(d))
  const a = view(source),
    b = view(saved)
  if (review) {
    review.before = review.thumbnail(a)
    review.after = review.thumbnail(b)
    const { width, height } = review.after
    review.peakMap = { width, height, data: new Uint8Array(width * height) }
    delete review.thumbnail
  }
  return { ...report, display: compareCanvases(a, b, { peakMap: review?.peakMap }) }
}
