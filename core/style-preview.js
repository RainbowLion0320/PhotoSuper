import { applyOperation, createDocument, renderDocument } from './document.js'
import { styleInfo } from './style-edit.js'
import { subsetStyles } from './style-library.js'
import { effectNames } from './styles.js'

export function styleSummary(lib, index) {
  const e = lib.entries[index]
  return {
    index,
    name: e.name,
    layerId: e.layerId,
    id: e.id,
    mode: e.mode,
    depth: e.depth,
    enabled: !e.effects?.disabled,
    effects: styleInfo(e)?.map(({ kind, index, enabled }) => ({ kind, index, enabled })) || [],
    blend: e.blend,
    error: e.error,
  }
}
export function sampleStyle(lib, index, blending = true) {
  const item = subsetStyles(lib, [index])
  const e = item.entries[0]
  const d = createDocument(180, 132, '#c9cbd0')
  applyOperation(d, { op: 'rect', x: 90, y: 0, width: 90, height: 132, color: '#35363b' })
  const id = applyOperation(d, {
    op: 'shape',
    kind: 'rectangle',
    x: 33,
    y: 28,
    width: 114,
    height: 76,
    color: '#9b9fa6',
    radius: 18,
  })
  applyOperation(d, { op: 'layerStyle', action: 'apply', library: item, id, blending })
  return {
    canvas: renderDocument(d),
    description: (styleInfo(e) || []).map((s) => effectNames[s.kind]).join(' · '),
  }
}
