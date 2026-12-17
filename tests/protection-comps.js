// Four native comps. Front and Dull differ inside the Smart Object.
// Back and Plain differ only above it and must share the same preview.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { mkdirSync as mkdir, readFileSync as read, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import {
  openDocument as open,
  saveDocument as save,
  renderDocument,
  applyOperation as edit,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { modeCopy } from '../app/save-copy.js'
import { compareCanvases } from '../core/difference.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { openContents } from '../core/smart-contents.js'
const [root, source] = process.argv.slice(2)
const input = join(root, 'input'),
  reference = join(root, 'reference')
mkdir(root)
mkdir(input)
mkdir(reference)
const rows = JSON.parse(read(join(source, 'input', 'cases.json'))).filter((r) => r.risk)
const cases = []
for (const row of rows) {
  const { mode, depth, kind } = row
  const expected = depth === 32 ? 'invert' : mode === 'Grayscale' ? 'black & white' : 'exposure'
  if (kind !== expected) continue
  const psb = cases.length % 2 === 0
  const stem = 'versions-' + mode.toLowerCase() + depth
  const filename = stem + (psb ? '.psb' : '.psd')
  let d = open(read(join(source, 'input', row.file)))
  const id = edit(d, { op: 'rect', x: 5, y: 11, width: 23, height: 18, color: '#fed62a', name: 'Badge' })
  const adjustment = d.layers[1].id
  const comp = (name, smart = false) => edit(d, { op: 'comp', action: 'add', name, smart })
  comp('Front')
  edit(d, { op: 'set', id: adjustment, visible: false })
  edit(d, { op: 'set', id, visible: false })
  comp('Back')
  edit(d, { op: 'set', id, visible: true })
  comp('Plain', true)
  edit(d, { op: 'set', id: adjustment, visible: true, opacity: 0.65 })
  comp('Dull')
  d = verifySaved(d, save(d, { psb }))
  const { bytes, protection } = modeCopy(d, {
    op: 'saveVersion',
    psb,
    protectAdjustments: true,
    photoshop16: depth === 16,
  })
  assert.equal(protection.comps, 4)
  assert.ok(protection.previews <= 4)
  const parent = open(bytes)
  write(join(input, filename), bytes, { flag: 'wx' })
  for (const i of [0, 1, 2, 3]) {
    for (const view of [d, parent]) edit(view, { op: 'comp', action: 'apply', index: i })
    assert.ok(compareCanvases(renderDocument(d), renderDocument(parent)).max <= 1)
    const selected = await openContents(parent, parent.layers[0])
    assert.equal(selected.doc.layers[1].hidden, i === 1 || i === 2)
    let result = save(parent, { psb: false })
    if (depth === 16) result = photoshopCopy16(result).bytes
    verifySaved(parent, result)
    write(join(reference, stem + '-' + i + '.psd'), result, { flag: 'wx' })
  }
  cases.push({ filename, stem, depth, mode, kind, previews: protection.previews, psb })
}
assert.equal(cases.length, 8)
write(join(input, 'cases.json'), JSON.stringify(cases))
console.log(cases.map((c) => c.previews))
