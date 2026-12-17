// Synthetic press-color swatches. Run with a new directory, then run
// photoshop-reopen.jsx on it. Repeat with --edit and the edited directory.
import '../cli/engine.js'
import { readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import {
  openDocument as open,
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { shapeInfo } from '../core/shape-edit.js'
import assert from 'node:assert/strict'
const base = process.argv[2]
if (!base) throw Error('Specify a new test directory')
const again = process.argv.includes('--edit')
const root = base + (again ? '/edited' : '')
if (again) mkdir(root)
mkdir(root + '/input', { recursive: !again })
const cases = []
for (const mode of ['CMYK', 'Lab'])
  for (const depth of [8, 16])
    for (const psb of [false, true]) {
      const stem = 'edge-ink-' + mode.toLowerCase() + depth + (psb ? '-large' : '')
      const name = stem + (psb ? '.psb' : '.psd')
      const d = again
        ? open(read(base + '/returned/' + stem + '.psd'))
        : create(96, 96, null, { mode, depth, psb })
      let seed = again ? 135227 : 69437123
      const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
      const value = (i, t) =>
        i < 8
          ? [0, 0.014731, 0.505112, 0.910058, 0.735005, 0.115645, 1, 0.3749999][(i + t + (again ? 4 : 0)) % 8]
          : random()
      function shade(i, j) {
        const r = Array.from({ length: 4 }, (_, k) => value(i, k + j))
        return mode === 'CMYK'
          ? { c: r[0] * 100, m: r[1] * 100, y: r[2] * 100, k: r[3] * 100 }
          : { l: r[0] * 100, a: r[1] * 255 - 128, b: r[2] * 255 - 128 }
      }
      const round = (obj) =>
        Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, Math.round(v * 100) / 100]))
      const paper = shade(3, 0)
      function apply(label, settings, geometry) {
        if (again) {
          const l = d.layers.find((l) => l.name === label)
          assert.ok(l?.vectorFill?.color, label)
          edit(d, { op: 'editShape', id: l.id, ...settings })
        } else edit(d, { op: 'shape', name: label, ...geometry, ...settings })
      }
      apply('Paper', { color: paper }, { kind: 'fill' })
      const data = []
      for (let i = 0; i < 64; i++) {
        const x = (i % 8) * 12,
          y = (i >> 3) * 12
        const fill = shade(i, 0),
          stroke = shade(i, 3),
          label = 'Swatch ' + i
        apply(
          label,
          { color: fill, strokeColor: stroke },
          { kind: 'rectangle', x: x + 2, y: y + 2, width: 8, height: 8, strokeWidth: 2, position: 'outside' },
        )
        data.push({ x, y, label, fill: round(fill), stroke: round(stroke) })
      }
      const bytes = save(d, { psb })
      const doc = open(bytes)
      verifySaved(d, bytes)
      assert.equal(doc.mode, mode)
      assert.equal(doc.depth, depth)
      for (const { label, fill, stroke } of data) {
        const l = doc.layers.find((l) => l.name === label)
        const v = shapeInfo(doc, l)
        assert.deepEqual(v.nativeColor, fill)
        assert.deepEqual(v.nativeStrokeColor, stroke)
      }
      write(root + '/input/' + name, bytes, { flag: 'wx' })
      cases.push({ name, mode, depth, data, paper: round(paper) })
    }
write(root + '/input/cases.json', JSON.stringify(cases), { flag: 'wx' })
console.log(cases.length, 'documents', cases.length * 64, 'shapes')

// Smaller, named fixtures for tests/browser.shape-color.js.
if (!again) {
  mkdir(root + '/ui')
  for (const mode of ['CMYK', 'Lab']) {
    const d = create(560, 350, '#efebe1', { mode, depth: mode === 'CMYK' ? 16 : 8 })
    const color = mode === 'CMYK' ? { c: 83, m: 37.5, y: 29.4, k: 5.2 } : { l: 63.15, a: -33.17, b: -18 }
    const strokeColor = mode === 'CMYK' ? { c: 0, m: 60, y: 85, k: 1 } : { l: 65, a: 42.24, b: 55 }
    edit(d, {
      op: 'shape',
      kind: 'rectangle',
      x: 72,
      y: 66,
      width: 306,
      height: 196,
      radius: [10, 84, 10, 84],
      color,
      strokeColor,
      strokeWidth: 12,
      position: 'outside',
      name: 'Sample',
    })
    edit(d, {
      op: 'shape',
      kind: 'ellipse',
      x: 338,
      y: 97,
      width: 161,
      height: 161,
      color: '#244a63',
      name: 'Legacy',
    })
    // Simulate an older file containing an RGB color descriptor.
    d.layers.at(-1).vectorFill.color = { r: 36, g: 74, b: 99 }
    write(root + '/ui/' + mode + '.psd', save(d), { flag: 'wx' })
  }
}
