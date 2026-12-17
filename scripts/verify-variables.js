// Round-trip local variable templates without touching any path in the XML.
// Each referenced picture is deliberately replaced by the same synthetic tile.
import '../cli/engine.js'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
import {
  applyOperation as edit,
  openDocument,
  saveDocument,
  createDocument,
  renderDocument,
} from '../core/document.js'
import { variableFiles } from '../core/variable-image.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { resources } from '../core/resources.js'
import { bindingBytes, dataSetBytes } from '../core/variable-xml.js'

const [dir, ...paths] = process.argv.slice(2)
if (!paths.length) throw Error('Pass a new output directory and one or more local layered PSD templates.')
mkdirSync(dir)
for (const [i, path] of paths.entries()) {
  const input = readFileSync(path)
  const d = openDocument(input)
  const { bindings, sets } = d.variables
  assert.deepEqual(saveDocument(d), input)
  const records = resources(input, scanPSD(input))
  const original = (id) => records.find((r) => r.id === id).payload
  const equal = [bindingBytes(bindings), dataSetBytes(sets, d.variableDataPath)].map((bytes, i) =>
    Buffer.from(bytes).equals(original(7000 + i)),
  )
  const tile = createDocument(236, 106, '#7f325f')
  edit(tile, { op: 'ellipse', x: 6, y: 4, width: 84, height: 58, color: '#aabbbc' })
  const image = renderDocument(tile)
  const variableAssets = new Map(variableFiles(d.variables, sets).map((key) => [key, image]))
  edit(d, { op: 'dataSet', action: 'apply', name: sets[0].name }, { variableAssets })
  const out = saveDocument(d)
  const v = verifySaved(d, out)
  writeFileSync(join(dir, i + '-apply.psd'), out, { flag: 'wx' })
  const first = bindings.find((x) => x.type === 'text')
  edit(v, { op: 'variable', action: 'rename', name: first.name, newName: 'MyTitle' })
  edit(v, {
    op: 'dataSet',
    action: 'set',
    name: 'PhotoSuper',
    values: { MyTitle: 'Météo 3/21\n晴 <x> & "test"' },
  })
  const edited = saveDocument(v, { psb: true })
  verifySaved(v, edited)
  writeFileSync(join(dir, i + '-edit.psb'), edited, { flag: 'wx' })
  console.log(JSON.stringify({ index: i, bindings: bindings.length, sets: sets.length, equal }))
}
