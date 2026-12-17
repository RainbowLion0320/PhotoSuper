// Reuse the exact sampled channel values on another part of the layer.
// Reopen in Photoshop, move the layer, paint it a second time and save.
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

const fixtures = [
  ['CMYK', 8, [1, 2, 3, 75]],
  ['CMYK', 16, [14, 1737, 18, 778]],
  ['Lab', 8, [63, 230, 18]],
  ['Lab', 16, [34567, 111, 45678]],
  ['RGB', 16, [123, 567, 33333]],
  ['RGB', 32, [-1.25, 0.018, 2.78]],
  ['Grayscale', 16, [30927]],
  ['Grayscale', 32, [0.35799]],
]
const [, , root, ...args] = process.argv
if (!root) throw Error('Supply a new directory')
const second = args.includes('--edit')
const rows = []
const path = join(root, second ? 'edited' : '', 'input')
mkdir(path, { recursive: true })
for (const [mode, depth, values] of fixtures) {
  const psb = depth === 16
  const name = 'edge-tip-' + mode.toLowerCase() + depth
  const file = name + (psb ? '.psb' : '.psd')
  const channels = depth === 32 ? values.map(Math.fround) : values
  const d = second
    ? open(read(join(root, 'returned', name + '.psd')))
    : create(320, 160, '#eeeeee', { mode, depth, psb })
  const id = second ? d.layers[1].id : edit(d, { op: 'layer', name: 'Canvas' })
  if (!second) {
    edit(d, { op: 'fill', id, color: '#ffffff' })
    edit(d, {
      op: 'fill',
      id,
      color: { mode, depth, channels },
      selection: { x: 8, y: 12, width: 48, height: 46 },
    })
  }
  const [point] = sampleColors(d, [{ x: 25, y: 32 }])
  const color = point.pixelColor
  assert.ok(color)
  if (!second) assert.deepEqual(color.channels, channels)
  if (second) edit(d, { op: 'move', id, x: -7, y: -5 })
  const points = second
    ? [
        [210, 115, 1],
        [269, 115, 1],
      ]
    : [
        [75, 32, 1],
        [158, 32, 1],
      ]
  const brush = { pressureSize: true, spacing: 0.1, shape: 'pencil' }
  edit(d, { op: 'stroke', id, color, points, size: 19, brush })
  if (!second) {
    edit(d, {
      op: 'stroke',
      id,
      color,
      points: [
        [30, 78],
        [115, 80],
      ],
      size: 12,
    })
    edit(d, {
      op: 'stroke',
      id,
      color,
      size: 48,
      points: [
        [36, 132, 0.3],
        [111, 124, 0.92],
        [188, 136, 0.61],
      ],
      brush: { pressureOpacity: true, hardness: 0.23, opacity: 0.417, flow: 0.25 },
    })
    edit(d, {
      op: 'stroke',
      id,
      color,
      size: 27,
      points: [
        [120, 37],
        [124, 30],
      ],
      erase: true,
      brush: { hardness: 0.89, opacity: 0.32 },
    })
  } else {
    edit(d, {
      op: 'stroke',
      id,
      color,
      points: [[238, 115, 1]],
      size: 5,
      brush: { ...brush, opacity: 0.5 },
      erase: true,
    })
  }
  const bytes = save(d)
  const result = verifySaved(d, bytes)
  assert.equal(result.layers.length, 2)
  assert.equal(result.layers[1].name, 'Canvas')
  write(join(path, file), bytes, { flag: 'wx' })
  rows.push({ file, name, mode, depth, channels: color.channels, second })
}
write(join(path, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
console.log(rows.length + ' native brush samples')
