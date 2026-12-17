import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  createDocument, applyOperation as edit, openDocument, saveDocument, renderDocument,
} from '../core/document.js'
import { replaceGlobalBlocks, scanPSD } from '../core/preserve.js'
import { tagData } from '../core/descriptor-bytes.js'
import { parseEngine, writeEngine } from '../core/engine-source.js'

// Old horizontal TySh records contain a trailing rectangle but can omit
// descriptor bounds. A multiline /PC tree still carries run rectangles.
function group(type, ...children) {
  return { 99: type, 6: children }
}
function glyph(box) {
  return { 99: '/G', 8: box }
}
export function oldWarp({ dx = 0, missing = false, box = false, broken = false } = {}) {
  const doc = createDocument(420, 240, '#ffffff')
  edit(doc, {
    op: 'text', text: 'Ink curves\nNew line', font: 'ArialMT', size: 42, x: 38, y: 104,
    color: '#100832', name: 'Warp', warp: 'arc', bend: 28,
  })
  const layer = doc.layers[1], t = layer.text
  // Independently choose the blend of the input preview. No original page
  // is used for the expected pixels after changing the background.
  const composite = renderDocument({
    ...doc,
    layers: [doc.layers[0], { ...layer, text: { ...t, warp: undefined } }],
    recompose: true,
  })
  const x = (t.left + t.right) / 2, y = (t.top + t.bottom) / 2
  const a = glyph([Math.fround(t.left) + dx, t.top, x, y]), b = glyph([x, t.top, t.right, y])
  const c = glyph([t.left + 20, y, t.right - 12, t.bottom])
  if (broken) delete b[8]
  const frame = group('/PC', group('/F', group('/R', group('/R',
    group('/L', group('/S', a, b)), group('/L', group('/S', c))))))
  if (!box) delete t.bounds
  delete t.boundingBox
  const bytes = saveDocument({ ...doc, composite, baseCount: doc.layers.length, recompose: undefined })
  if (missing) return bytes
  const block = scanPSD(bytes).globalBlocks.find((b) => b.key === 'Txt2')
  const root = parseEngine(bytes.subarray(block.data, block.end))
  const item = root[1][1][0]
  const story = { ...item, 1: { ...item[1], 2: [frame] } }
  const withLines = { ...root, 1: { ...root[1], 1: [story] } }
  return replaceGlobalBlocks(bytes, new Map([
    ['Txt2', tagData('Txt2', writeEngine(withLines, true), { global: true })],
  ]))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2]
  mkdirSync(dir, { recursive: true })
  const write = (name, bytes) => writeFileSync(join(dir, name), bytes)
  const original = oldWarp()
  write('before.psd', original)
  const d = openDocument(original)
  edit(d, { op: 'fill', id: d.layers[0].id, color: '#b9ebd7' })
  write('repaint.psd', saveDocument(d))
  const q = openDocument(saveDocument(d))
  edit(q, { op: 'editText', id: q.layers[1].id, text: 'Second pass' })
  write('edited.psb', saveDocument(q, { psb: true }))
}
