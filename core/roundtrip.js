import { saveDocument, renderDocument } from './document.js'
import { verifySaved, structureDifferences } from './audit.js'
import { compareCanvases } from './difference.js'

// Run the same serialization and structural checks as Save. No file is
// created. Compare visible RGB on black and white, and alpha separately.
// The screen comparison does not certify the precision of hidden samples.
export function roundtrip(doc, psb = !!doc.psb) {
  const bytes = saveDocument(doc, { psb })
  const copy = verifySaved(doc, bytes)
  const structure = structureDifferences(doc, copy, 16)
  const metrics = compareCanvases(renderDocument(doc), renderDocument(copy), { tolerance: 2 })
  return {
    engine: 'PhotoSuper', format: copy.psb ? 'PSB' : 'PSD',
    bytes: bytes.byteLength, originalBytes: bytes === doc.original,
    structure, metrics,
  }
}
