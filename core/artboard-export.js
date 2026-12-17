import { syncLayerSlices } from './slice-layout.js'
import { findBoard, boardRegion } from './artboards.js'
import { boardLayers, guideIds, updateBoardIndex, pruneGuides } from './artboard-guides.js'
import { snapshot, flatten, applyOperation } from './document.js'
import { renderRegion } from './compositor.js'
import { pruneAssets } from './linked-data.js'
import { pruneSingleLinks } from './layer-options.js'
import { proofSheet } from './proof-sheet.js'
import { check } from './surface.js'

export function renderBoard(d, id) {
  const l = findBoard(d, id)
  return renderRegion(d, boardRegion(l), [{ ...l, hidden: false }])
}

export function boardSheet(d) {
  const items = boardLayers(d).map((l) => {
    const b = boardRegion(l)
    return { id: l.id, name: l.name, comment: b.width + ' × ' + b.height + ' px', aspect: b.width / b.height }
  })
  check(items.length, '请先创建画板')
  return proofSheet(items, Math.min(...items.map((x) => x.aspect)), (l) => renderBoard(d, l.id))
}

// Build a separate editable file without including the layers of surrounding
// boards. All changes are made on an export snapshot, including pruning
// links, guide ownership, layer IDs and embedded Smart Object assets.
export function boardDocument(d, id) {
  const doc = snapshot(d),
    l = findBoard(doc, id)
  const other = doc.layers.filter((r) => r !== l)
  if (other.length) {
    pruneAssets(doc, flatten(other), flatten([l]))
    doc.layers = [l]
    pruneSingleLinks(doc)
    const removed = new Set(other.flatMap(guideIds)),
      refs = guideIds(l)
    for (const i of refs) removed.delete(i)
    pruneGuides(doc, removed, (node, key) => {
      if (!node.fields.includes(key)) node.fields.push(key)
    })
  }
  if (l.hidden) {
    l.hidden = false
    if (!l.fields.includes('hidden')) l.fields.push('hidden')
  }
  doc.layersChanged = doc.recompose = doc.dirty = true
  updateBoardIndex(doc, { count: 1 }, ['Cnt '])
  syncLayerSlices(d, doc)
  applyOperation(doc, { op: 'crop', ...boardRegion(l), deletePixels: false })
  return doc
}
