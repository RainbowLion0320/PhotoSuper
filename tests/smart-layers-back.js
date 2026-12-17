// Continue editing the PSD copies saved by photoshop-smart-layers.jsx.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyOperation, flatten, openDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { extractAsset } from '../core/linked-data.js'

const root = process.argv[2]
if (!root) throw Error('Specify the directory with the returned Photoshop files')
const cases = JSON.parse(readFileSync(join(root, 'cases.json'), 'utf8'))
const dir = join(root, 'edited')
mkdirSync(dir)
let titles = 0
for (const item of cases) {
  assert.match(item.file, /^[a-z0-9-]+$/i)
  const name = item.file + '.psd'
  const d = openDocument(readFileSync(join(root, 'returned', name)))
  const target = d.layers.at(-1)
  const original = extractAsset(d, d.layers.at(-2)).data
  if (item.text) {
    const title = flatten([target]).find((l) => l.text?.text === 'NORTH')
    assert.ok(title, name)
    applyOperation(d, { op: 'editText', id: title.id, text: 'SOUTH' })
    titles++
  } else {
    applyOperation(d, { op: 'set', id: target.id, opacity: 0.6 })
  }
  const bytes = saveDocument(d)
  const reopened = verifySaved(d, bytes)
  const last = reopened.layers.at(-1)
  if (item.text)
    assert.ok(
      flatten([last]).some((l) => l.text?.text === 'SOUTH'),
      name,
    )
  else assert.equal(last.opacity, 0.6, name)
  const backup = reopened.layers.at(-2)
  assert.ok(backup.hidden, name)
  assert.deepEqual(Buffer.from(extractAsset(reopened, backup).data), Buffer.from(original), name)
  writeFileSync(join(dir, name), bytes, { flag: 'wx' })
}
console.log({ files: cases.length, titles, opacity: cases.length - titles })
