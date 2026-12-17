// Validate that the worker graph has precisely the same output as a normal
// save. This also catches loss of weak references and aliased masks.
import { readFileSync } from 'node:fs'
import { relative } from 'node:path'
import { openDocument, flatten, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { runCorpus } from './corpus.js'

async function measure(path) {
  const row = { file: relative(process.cwd(), path) }
  try {
    const doc = openDocument(readFileSync(path))
    row.mode = doc.mode
    row.depth = doc.depth
    if (doc.fixedChannels)
      applyOperation(doc, {
        op: 'fill',
        id: doc.layers[0].id,
        color: '#ac8e3f',
        selection: { x: 0, y: 0, width: 1, height: 1 },
      })
    else
      applyOperation(doc, {
        op: 'rect',
        name: 'Saved revision',
        color: '#302060',
        x: 0,
        y: 0,
        width: Math.min(doc.width, 53),
        height: Math.min(doc.height, 38),
      })
    const { payload, transfer } = await packDocument(doc)
    row.surfaces = payload.surfaces.length
    row.slices = payload.text.length
    const copy = unpackDocument(structuredClone(payload, { transfer }))
    const a = saveDocument(doc),
      b = saveDocument(copy)
    verifySaved(copy, b)
    row.layers = flatten(doc.layers).length
    row.ok = Buffer.compare(a, b) === 0
    if (!row.ok) row.at = a.findIndex((v, i) => v !== b[i])
  } catch (error) {
    row.error = String(error.message || error).slice(0, 280)
  }
  return row
}
await runCorpus(measure)
