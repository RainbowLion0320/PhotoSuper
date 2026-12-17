// Synthetic color ramps, thin gaps, transparency and two adjacent native
// swatches. Photoshop recomputes the same masks in photoshop-similar.jsx.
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
  ['Near', false, 0, false, 12, 13, 10, 13],
  ['Edge', true, 0, true, 12, 13, 21, 18],
  ['Global', false, 32, false, 97, 94, 44, 23],
  ['Band', true, 24, true, 72, 88, 71, 29],
  ['Wide', false, 103, true, 11, 35, 10, 10],
  ['Islands', true, 9, false, 131, 87, 101, 52],
  ['Clear', false, 38, true, 2, 214, 5, 5],
  ['Feather', false, 25, false],
  ['Soft', true, 32, true],
  ['Deciles', false, 0, false, 2, 156, 85, 53],
  ['Edges', false, 40, true, 12, 162, 66, 21],
  ['Grow', true, 0, false, 12, 13, 10, 13],
]

const [, , root, ...args] = process.argv
if (!root) throw Error('Supply a new test directory')
const second = args.includes('--edit')
const dir = join(root, second ? 'edited' : '', 'input')
mkdir(dir, { recursive: true })
const rows = []
for (const [mode, depth, left, right] of samples) {
  const name = 'edge-similar-' + mode.toLowerCase() + depth
  const file = name + (depth === 16 ? '.psb' : '.psd')
  const d = second ? open(read(join(root, 'returned', name + '.psd'))) : createRamp(mode, depth, left, right)
  const id = d.layers[1].id
  const masks = []
  const keep = (label) => {
    const s = coverageBytes(d.selection, d)
    const index = d.plates?.length || 0
    masks.push({ label, s, index })
    edit(d, { op: 'saveSelection', name: label })
  }
  const select = (kind, opts) => edit(d, { op: 'select', kind, id, ...opts })
  if (!second) {
    const x = 51,
      y = 80,
      width = 170,
      height = 102
    const mask = Uint8ClampedArray.from(
      { length: width * height },
      (_, i) => (255 * (i % width)) / (width - 1),
    )
    select('coverage', { coverage: { x, y, width, height, mask } })
    keep('Seed')
    for (const [label, grow, tolerance, antialias, x, y, width, height] of specs) {
      if (x != null) select('rectangle', { x, y, width, height })
      else select('channel', { index: 0 })
      select(grow ? 'grow' : 'similar', { tolerance, antialias, merged: false })
      keep(label)
    }
  } else {
    select('channel', { index: 1 + specs.length + 3 })
    keep('Copied')
  }
  select('rectangle', { x: 12, y: 13, width: 10, height: 13 })
  select(second ? 'grow' : 'similar', { colorMatch: 'channels', tolerance: 0, merged: false })
  const exact = coverageBytes(d.selection, d)
  assert.equal(exact[12 * d.width + 18], 255)
  assert.equal(exact[12 * d.width + 86], 0)
  if (second) {
    assert.equal(d.selection.width, 60)
    assert.equal(d.selection.height, 56)
  }
  keep(second ? 'Local' : 'Native')
  const bytes = save(d)
  const e = verifySaved(d, bytes)
  assert.equal(e.layers.length, 2)
  for (const { s, index } of masks) {
    const actual = plateSamples(e, index)
    assert.deepEqual(
      Uint8Array.from(actual, (v) => Math.round((v * 255) / maxSample(depth))),
      new Uint8Array(s),
    )
  }
  write(join(dir, file), bytes, { flag: 'wx' })
  rows.push({ name, file, mode, depth, second, left, right, labels: specs.map((s) => s[0]) })
}
write(join(dir, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
console.log(rows.length + ' similarity fixtures')
