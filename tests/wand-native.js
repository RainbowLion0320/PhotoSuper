// Synthetic color ramps, thin gaps, transparency and two adjacent native
// swatches. Photoshop recomputes the same masks in photoshop-wand.jsx.
import '../cli/engine.js'
import { readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { openDocument as open, saveDocument as save, applyOperation as edit } from '../core/document.js'
import { maxSample } from '../core/channel-bytes.js'
import { createRamp, samples } from './selection-swatches.js'
import { verifySaved } from '../core/audit.js'
import { coverageBytes } from '../core/selection-mask.js'
import { plateSamples } from '../core/channels.js'

const specs = [
  ['Exact', 12, 13, 0, false, true, false],
  ['Neighbor', 12, 13, 0, false, false, false],
  ['Low', 143, 112, 1, false, false, false],
  ['Odd', 143, 112, 21, false, false, false],
  ['Range', 143, 112, 47, false, false, false],
  ['Merge', 143, 112, 47, false, false, true],
  ['Smooth', 143, 112, 47, true, false, false],
  ['Flood', 143, 112, 47, false, true, false],
  ['Edge', 143, 112, 47, true, true, false],
  ['Wide', 143, 112, 137, true, false, false],
  ['Hole', 4, 218, 20, false, true, false],
  ['Clear', 4, 218, 20, true, false, false],
  ['All', 143, 112, 255, false, false, false],
]
const [, , root, ...args] = process.argv
if (!root) throw Error('Supply a new test directory.')
const second = args.includes('--edit')
const dir = join(root, second ? 'edited' : '', 'input')
mkdir(dir, { recursive: true })
const rows = []
for (const [mode, depth, left, right] of samples) {
  const name = 'edge-wand-' + mode.toLowerCase() + depth
  const file = name + (depth === 16 ? '.psb' : '.psd')
  const d = second ? open(read(join(root, 'returned', name + '.psd'))) : createRamp(mode, depth, left, right)
  const id = d.layers[1].id
  const selections = []
  const base = { id, x: 12, y: 13, tolerance: 0, colorMatch: 'channels', contiguous: true }
  if (!second) {
    for (const [label, x, y, tolerance, antialias, contiguous, merged] of specs) {
      edit(d, { op: 'select', kind: 'wand', id, x, y, tolerance, antialias, contiguous, merged })
      selections.push(coverageBytes(d.selection, d))
      edit(d, { op: 'saveSelection', name: label })
    }
    edit(d, { op: 'select', kind: 'wand', ...base, merged: true })
    assert.equal(d.selection.width, 60)
    assert.equal(d.selection.height, 56)
    selections.push(coverageBytes(d.selection, d))
    edit(d, { op: 'saveSelection', name: 'Native' })
  } else {
    edit(d, { op: 'select', kind: 'channel', index: specs.length })
    assert.equal(d.selection.width, 60)
    assert.equal(d.selection.height, 56)
    edit(d, { op: 'bucket', ...base, blendMode: 'clear', merged: false })
    edit(d, { op: 'select', kind: 'none' })
    edit(d, { op: 'bucket', ...base, x: 85, merged: false, color: '#ffffff' })
  }
  const bytes = save(d)
  const e = verifySaved(d, bytes)
  assert.equal(e.layers.length, 2)
  for (let index = 0; index < selections.length; index++) {
    const plane = plateSamples(e, index)
    assert.deepEqual(
      Uint8Array.from(plane, (v) => Math.round((255 * v) / maxSample(depth))),
      new Uint8Array(selections[index]),
    )
  }
  write(join(dir, file), bytes, { flag: 'wx' })
  rows.push({ name, file, mode, depth, second, left, right, labels: specs.map((row) => row[0]) })
}
write(join(dir, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
console.log(rows.length + ' wand fixtures')
