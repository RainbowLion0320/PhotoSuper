// Generate editable geometric layers and matching saved marquee selections.
// Run again with --edit after running photoshop-ellipse.jsx.
import '../cli/engine.js'
import { readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  createDocument as create,
  openDocument as open,
  saveDocument as save,
  applyOperation as edit,
} from '../core/document.js'
import { sampleColors } from '../core/measurements.js'
import { verifySaved } from '../core/audit.js'
import { coverageBytes } from '../core/selection-mask.js'
import { plateSamples } from '../core/channels.js'
import { maxSample } from '../core/channel-bytes.js'

const samples = [
  ['RGB', 8, [176, 41, 13]],
  ['RGB', 16, [15677, 52147, 1177]],
  ['RGB', 32, [-1.25, 0.0139, 3.229]],
  ['Grayscale', 8, [51]],
  ['Grayscale', 16, [7747]],
  ['Grayscale', 32, [1.1127]],
  ['CMYK', 8, [255, 255, 255, 0]],
  ['CMYK', 16, [65535, 65535, 65535, 3357]],
  ['Lab', 8, [117, 0, 253]],
  ['Lab', 16, [47123, 137, 55555]],
]
const specs = [
  ['Tiny', 8, 9, 2, 3, true],
  ['Smooth', 14, 43, 153, 80, true],
  ['Odd', 197, 26, 76, 37, true],
  ['Hard', 101, 2, 228, 242, false],
  ['Narrow', 5, 196, 335, 33, true],
  ['Clip', -27, 41, 72, 113, true],
]
const rect = { x: 338, y: 6, width: 21, height: 179 }
const root = process.argv[2]
if (!root) throw Error('Supply a new test directory')
const second = process.argv.includes('--edit')
const dir = second ? join(root, 'edited') : root
mkdir(join(dir, 'input'), { recursive: true })
const rows = []
for (const [mode, depth, channels] of samples) {
  const name = 'edge-ellipse-' + mode.toLowerCase() + depth
  const file = name + (depth === 16 ? '.psb' : '.psd')
  const doc = second
    ? open(read(join(root, 'returned', name + '.psd')))
    : create(362, 249, '#ffffff', { mode, depth, psb: depth === 16 })
  const color = { mode, depth, channels: depth === 32 ? channels.map(Math.fround) : channels }
  const masks = []
  if (!second) {
    if (mode === 'RGB') edit(doc, { op: 'colorProfile', action: 'assign', profile: 'display-p3' })
    for (const [label, x, y, width, height, antialias] of specs) {
      const geometry = { x, y, width, height, antialias }
      edit(doc, { op: 'ellipse', name: label, color, ...geometry })
      edit(doc, { op: 'select', kind: 'ellipse', ...geometry })
      masks.push(coverageBytes(doc.selection, doc))
      edit(doc, { op: 'saveSelection', name: label })
      edit(doc, { op: 'select', kind: 'none' })
    }
    edit(doc, { op: 'rect', color, ...rect, name: 'Swatch' })
  } else {
    const sample = sampleColors(doc, [{ x: 346, y: 15 }])[0].pixelColor
    assert.equal(sample.mode, mode)
    sample.channels.forEach((v, i) => assert.ok(Math.abs(v - color.channels[i]) <= (depth === 16 ? 1 : 0)))
    edit(doc, { op: 'select', kind: 'channel', index: 1 })
    edit(doc, { op: 'saveSelection', name: 'Copied' })
    edit(doc, { op: 'select', kind: 'none' })
    edit(doc, { op: 'ellipse', x: 199, y: 94, width: 189, height: 173, name: 'Repeat', color: sample })
  }
  const bytes = save(doc, { psb: depth === 16 })
  const again = verifySaved(doc, bytes)
  assert.equal(again.layers.length, second ? 9 : 8)
  for (const [i, mask] of masks.entries())
    assert.deepEqual(
      Uint8Array.from(plateSamples(again, i), (v) => Math.round((v * 255) / maxSample(depth))),
      new Uint8Array(mask),
    )
  write(join(dir, 'input', file), bytes, { flag: 'wx' })
  rows.push({ name, file, mode, depth, channels: color.channels, specs, rect })
}
write(join(dir, 'input', 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
console.log(rows.length + ' geometric fixtures')
