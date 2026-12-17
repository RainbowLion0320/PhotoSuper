// Continue editing the nested documents after Photoshop has saved the parent.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyOperation, openDocument, saveDocument, flatten } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { openContents, updateContents } from '../core/smart-contents.js'

async function roundTrip(data) {
  const d = openDocument(data)
  const outer = d.layers.at(-1)
  const { file, doc } = await openContents(d, outer)
  const title = flatten(doc.layers).find((l) => l.name === 'Headline')
  const target = doc.layers.at(-1)
  if (title) {
    assert.equal(title.text.text, 'PINE')
    applyOperation(doc, { op: 'editText', id: title.id, text: 'HILL' })
  } else {
    assert.equal(Math.round(target.opacity * 255), 163)
    applyOperation(doc, { op: 'set', id: target.id, opacity: 0.4 })
  }
  applyOperation(d, updateContents(outer.id, doc, file))
  const bytes = saveDocument(d)
  const reopened = verifySaved(d, bytes)
  const layer = reopened.layers.at(-1)
  const fresh = (await openContents(reopened, layer)).doc
  assert.equal(fresh.width, doc.width)
  assert.equal(fresh.height, doc.height)
  assert.deepEqual(layer.placedLayer.transform, outer.placedLayer.transform)
  if (title) assert.ok(flatten(fresh.layers).some((l) => l.text?.text === 'HILL'))
  else assert.equal(fresh.layers.at(-1).opacity, 0.4)
  return bytes
}

const root = process.argv[2]
if (!root) throw Error('Specify the folder containing the Photoshop returned copies')
const cases = JSON.parse(readFileSync(join(root, 'cases.json'), 'utf8'))
const dir = join(root, 'edited')
mkdirSync(dir)
for (const { name } of cases) {
  assert.match(name, /^[a-z0-9-]+$/i)
  const path = name + '.psd'
  try {
    const bytes = await roundTrip(readFileSync(join(root, 'returned', path)))
    writeFileSync(join(dir, path), bytes, { flag: 'wx' })
  } catch (e) {
    throw Error(path + ' — ' + e.message, { cause: e })
  }
}
console.log('Nested PSBs re-edited and verified', cases.length)
