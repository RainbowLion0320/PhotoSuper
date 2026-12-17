// Compare applied Bézier coordinates after repeated edits in both programs.
import '../cli/engine.js'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createDocument, openDocument, applyOperation as edit, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { pagePathPoints } from '../core/type-path.js'

const root = process.argv[2]
const arc = [0, 0, 40, -46, 76, -41, 121, 0, 121, 0, 169, 33, 210, 33, 250, 2]
const shift = (a, x, y) => a.map((v, j) => v + (j % 2 ? y : x))
const line = [0, 12, 56, 12, 158, 12, 251, 12]
const variants = [
  {},
  { reverse: true, start: 0, end: 1.99 },
  { points: shift(arc, -22, 18) },
  { points: shift(arc, 16, -23), start: 0.25, end: 1.8 },
  { points: line },
  { points: shift(line, 17, -26) },
  { points: shift(arc, 31, 21), matrix: [1.2, 0.15, -0.15, 1, 84, 128] },
  { matrix: [0.93, -0.34, 0.34, 0.93, 61, 176] },
  { matrix: [1.1, 0, 0.12, 0.9, 60, 128], reverse: true },
  { points: arc.slice(0, 8), matrix: [1.3, 0, 0, 1.2, 100, 130] },
  { points: [0, 0, 0, -70, 50, -90, 90, -90, 90, -90, 155, -90, 195, -42, 242, 0] },
]

const source = (folder, name) => join(root, folder, name)
const again = existsSync(join(root, 'adobe'))
const output = again ? 'edited' : 'initial'
mkdirSync(root, { recursive: true })
mkdirSync(join(root, output))
const references = []
for (let [
  i,
  { points = arc, matrix = [1, 0, 0, 1, 56, 130], reverse = false, start = 0, end = points.length / 8 },
] of variants.entries()) {
  const name = 'path-' + i + '.psd'
  const expected = points.map((v, k) => {
    const idx = k - (k % 2)
    return matrix[k % 2] * points[idx] + matrix[2 + (k % 2)] * points[idx + 1] + matrix[4 + (k % 2)]
  })
  let doc
  if (!again) {
    doc = createDocument(498, 313, '#122837')
    edit(doc, {
      op: 'text',
      matrix,
      text: 'Arc in motion',
      size: 22,
      font: 'ArialMT',
      color: '#fff9e7',
      name: 'PathTag',
      path: { points, reverse, start, end },
    })
    references.push({ name, points, expected, reverse, start, end })
  } else {
    doc = openDocument(readFileSync(source('adobe', name)))
    const layer = doc.layers.find((l) => l.text)
    assert.equal(layer.text.text, 'Arc in motion P')
    edit(doc, { op: 'editText', id: layer.id, text: 'Arc in motion S' })
  }
  const bytes = saveDocument(doc),
    verified = verifySaved(doc, bytes)
  const path = pagePathPoints(verified.layers.find((l) => l.text).text)
  assert.equal(path.length, points.length)
  path.forEach((v, i) =>
    assert.ok(Math.abs(v - expected[i]) < 0.0001, name + ' coordinate ' + i + ' ' + v + ' vs ' + expected[i]),
  )
  writeFileSync(source(output, name), bytes, { flag: 'wx' })
}
if (!again) writeFileSync(join(root, 'expected.json'), JSON.stringify(references, null, 2), { flag: 'wx' })
console.log(output, variants.length)
