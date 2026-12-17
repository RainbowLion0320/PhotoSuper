// Read only caller-supplied, hash-pinned ATN fixtures. Never execute scripts,
// contact Photoshop, follow an embedded path or replace an existing output.
import '../cli/engine.js'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { readAtn } from '../core/atn-file.js'
import { atnSummary, actionFromAtn } from '../core/atn-import.js'
import { exportAtn } from '../core/atn-export.js'
import { compileAction } from '../core/action-sequence.js'
import { createDocument, applyOperation, saveDocument, flatten } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { trial } from '../app/canvas-actions.js'
import assert from 'node:assert/strict'

const [, , manifest, output] = process.argv
if (!manifest || !output) throw Error('Usage: node scripts/atn-roundtrip.js MANIFEST.sha256 NEW_DIR')
const root = dirname(resolve(manifest))
mkdirSync(output)
const store = (file, content) => writeFileSync(join(output, file), content, { flag: 'wx' })
const lines = readFileSync(manifest, 'utf8').trim().split(/\r?\n/)
for (const line of lines) {
  const m = /^([a-f0-9]{64})  (.+\.atn)$/i.exec(line)
  assert(m && resolve(root, m[2]).startsWith(root + sep))
  const [, digest, name] = m
  const data = readFileSync(resolve(root, name))
  assert.equal(createHash('sha256').update(data).digest('hex'), digest)
  const set = readAtn(data)
  const info = atnSummary(set)
  const recipes = set.actions.map((_, i) => actionFromAtn(set, i))
  const { bytes } = exportAtn(JSON.parse(JSON.stringify(recipes)))
  assert(data.equals(bytes), name)
  store(digest + '.atn', bytes)
  for (const entry of info.actions) {
    if (entry.blocked || entry.prompts || !entry.enabled) continue
    entry.trials = []
    for (const selected of [false, true]) {
      const result = { selected }
      entry.trials.push(result)
      const d = createDocument(192, 128, '#e3a76a')
      const active = applyOperation(d, {
        op: 'rect',
        name: 'Probe',
        x: 13,
        y: 11,
        width: 166,
        height: 106,
        color: '#28335e',
      })
      d.layers[0].name = 'Background'
      if (selected) applyOperation(d, { op: 'select', kind: 'ellipse', x: 64, y: 40, width: 64, height: 48 })
      try {
        const plan = compileAction(recipes[entry.index], d, { active })
        const { doc } = await trial(JSON.stringify(plan.ops), d, { action: true })
        const saved = saveDocument(doc)
        const checked = verifySaved(doc, saved)
        const file = digest + '-' + entry.index + (selected ? '-select' : '') + '.psd'
        store(file, saved)
        Object.assign(result, {
          output: file,
          width: doc.width,
          height: doc.height,
          layers: flatten(checked.layers).length,
        })
      } catch (e) {
        result.error = e.message
      }
    }
    const first = entry.trials.find((r) => r.output)
    if (first) entry.output = first.output
    else entry.error = entry.trials[0].error
  }
  console.log(JSON.stringify({ file: name, digest, ...info }))
}
