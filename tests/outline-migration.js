// Generate live shapes, or edit widths and opacity after a native round trip.
import assert from 'node:assert/strict'
import { readFileSync as read, writeFileSync as write, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { outlineSample } from './outline-samples.js'
import { openDocument, saveDocument, applyOperation as edit } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
const [dir, previous] = process.argv.slice(2)
if (!dir) throw Error('Provide a new output directory.')
const input = join(dir, 'input')
mkdirSync(dir)
mkdirSync(input)
const cases = []
function make(name, params) {
  const file = name + '.psd'
  const {
    position = 'inside',
    strokeOpacity = 1,
    clip = true,
    overlay = true,
    frame = false,
    depth = 8,
  } = params
  const doc = previous ? openDocument(read(join(previous, 'returned', file))) : outlineSample(params).doc
  const layer = doc.layers.find((l) => l.vectorStroke)
  assert.equal(layer.vectorStroke.lineAlignment, position)
  assert.ok(Math.abs((layer.vectorStroke.opacity ?? 1) - strokeOpacity) <= 1 / 255)
  const width = previous ? 6 : 8
  const alpha = previous ? (strokeOpacity === 1 ? 0.35 : 1) : strokeOpacity
  if (previous) edit(doc, { op: 'editShape', id: layer.id, strokeWidth: width, strokeOpacity: alpha })
  const bytes = saveDocument(doc)
  verifySaved(doc, bytes)
  write(join(input, file), bytes)
  cases.push({ file, position, width, alpha, clip, overlay, frame, depth })
}
for (const position of ['inside', 'center', 'outside']) {
  const add = (key, params) => make(position + '-' + key, { position, ...params })
  add('clip', { overlay: false })
  add('style', { clip: false })
  add('combined', {})
  add('half', { strokeOpacity: 0.5 })
  add('clear', { strokeOpacity: 0 })
  add('opaque-fill', { fillOpacity: 0.5 })
  add('fade', { opacity: 0.5 })
  add('frame', { frame: true })
  add('multiply', { blendMode: 'multiply', overlay: false })
  add('deep', { depth: 16, strokeOpacity: 0.5 })
}
write(join(input, 'cases.json'), JSON.stringify(cases, null, 2) + '\n')
console.log(cases.length, 'vector stroke cases')
