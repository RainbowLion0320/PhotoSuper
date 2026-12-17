// A known sRGB input painted into several tagged files. Include negative
// and above-white values on the unmodified 32-bit canvas for the eyedropper.
import '../cli/engine.js'
import { mkdirSync as mkdir, writeFileSync as write, readFileSync as read } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  createDocument as create,
  saveDocument as save,
  applyOperation as edit,
  openDocument as open,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { sampleColors } from '../core/measurements.js'
import { screenSamples } from '../core/paint-space.js'

const root = process.argv[2]
if (!root) throw Error('Supply a new test directory')
const second = process.argv.includes('--edit')
const dir = second ? join(root, 'edited') : root
mkdir(join(dir, 'input'), { recursive: true })
if (!second) mkdir(join(root, 'source'), { recursive: true })
const rows = []
const screen = second ? '#4284ab' : '#af5248'
for (const profile of ['display-p3', 'adobe-rgb', 'srgb', 'sgray'])
  for (const depth of [8, 16, 32]) {
    const mode = profile === 'sgray' ? 'Grayscale' : 'RGB'
    const name = 'edge-picker-' + profile + '-' + depth
    const file = name + (depth === 16 ? '.psb' : '.psd')
    let e, channels
    if (second) {
      e = open(read(join(root, 'returned', name + '.psd')))
      assert.ok(e.profile && !e.profileIssue)
      channels = sampleColors(e, [{ x: 52, y: 60 }])[0].pixelColor.channels
      edit(e, {
        op: 'stroke',
        id: e.layers[1].id,
        color: { screen },
        size: 25,
        points: [
          [13, 29],
          [129, 29],
        ],
        brush: { shape: 'pencil' },
      })
    } else {
      const d = create(240, 130, '#ffffff', { mode, depth, psb: depth === 16 })
      edit(d, { op: 'colorProfile', action: 'assign', profile })
      const id = edit(d, { op: 'layer', name: 'Canvas' })
      const raw =
        depth === 32
          ? [-1.25, 0.023, 3.27].map(Math.fround)
          : depth === 16
            ? [41111, 11777, 52443]
            : [121, 49, 185]
      channels = mode === 'Grayscale' ? [raw[0]] : raw
      edit(d, { op: 'fill', id, color: { mode, depth, channels } })
      const source = save(d)
      e = verifySaved(d, source)
      assert.equal(e.profile.id, profile)
      write(join(root, 'source', file), source, { flag: 'wx' })
      edit(e, { op: 'fill', id, color: { screen } })
    }
    const bytes = save(e, { psb: depth === 16 })
    const again = verifySaved(e, bytes)
    const [picked] = sampleColors(again, [{ x: 43, y: 29 }])
    const target = screenSamples(e, screen)
    assert.deepEqual(picked.pixelColor, target)
    if (mode === 'RGB' && !second) assert.equal(picked.hex, screen)
    write(join(dir, 'input', file), bytes, { flag: 'wx' })
    rows.push({
      name,
      file,
      depth,
      mode,
      profile,
      screen,
      channels,
      rendered: picked.hex,
      expected: target.channels,
    })
  }
write(join(dir, 'input', 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
console.log(rows.length + ' tagged color samples')
