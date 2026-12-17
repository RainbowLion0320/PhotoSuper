// Prepare two small browser and desktop fixtures. Keep each original
// Photoshop text layer's composition, including fractional advances.
import '../cli/engine.js'
import { mkdirSync, readFileSync as read, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { openDocument, saveDocument, applyOperation as edit } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const root = process.argv[2]
if (!root) throw Error('Specify the synthetic directory used by photoshop-type-digits.jsx')
const dest = 'output/playwright'
mkdirSync(dest, { recursive: true })
for (const [name, depth] of [
  ['Figure165', 8],
  ['Figure104', 16],
]) {
  const d = openDocument(read(join(root, 'authored', 'digits-' + depth + '.psd')))
  const ids = d.layers.filter((l) => l.text && l.name !== name).map((l) => l.id)
  assert.equal(ids.length, 95)
  edit(d, { op: 'deleteLayers', ids })
  const bytes = saveDocument(d)
  const saved = verifySaved(d, bytes)
  assert.equal(saved.layers.length, 2)
  assert.equal(saved.layers.at(-1).name, name)
  assert.ok(saved.layers.at(-1).text.composedLines?.length)
  write(join(dest, 'price-' + depth + '.psd'), bytes)
}
