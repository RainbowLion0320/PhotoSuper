// Derive a separate native-depth document through the same plane conversion
// and readback as Convert Mode. Do not change the source, undo state or path.
import { check } from './surface.js'
import { openDocument, saveDocument, flatten } from './document.js'
import { convertMode } from './mode-edit.js'
import { canSaveAppearance, photoshopRisks } from './adjustment-risk.js'

export function appearanceCopy(doc) {
  check(canSaveAppearance(doc), '外观副本需要可编辑的 RGB、灰度、CMYK 或 Lab 文档，且图层数据完整')
  const copy = convertMode(
    doc,
    { op: 'convertMode', mode: doc.mode, depth: doc.depth, flatten: true },
    { openDocument, saveDocument, flatten },
  )
  check(copy.layers.length === 1 && copy.layers[0].type === 'pixel', '外观副本未合并为单层图像')
  return {
    doc: copy,
    report: {
      sourceLayers: copy.conversion.sourceLayers,
      layers: 1,
      mode: copy.mode,
      depth: copy.depth,
      extraChannels: copy.plates?.length ?? 0,
      photoshop: photoshopRisks(doc),
    },
  }
}
