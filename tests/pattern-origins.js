// Synthetic alternating pattern origins for live fills and strokes.
import '../cli/engine.js'
import { readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import {
  createDocument as create,
  openDocument as open,
  applyOperation as edit,
  saveDocument as save,
} from '../core/document.js'
import assert from 'node:assert/strict'

import { makePattern, writePAT } from '../core/pattern-library.js'
import { shapeInfo } from '../core/shape-edit.js'
import { verifySaved } from '../core/audit.js'
function pstest(tag) {
  const root = tag + '/input/'
  mkdir(root, { recursive: true })
  const rows = []
  for (let depth of [8, 16, 32]) {
    const w = 16,
      h = 13,
      Type = depth === 8 ? Uint8Array : depth === 16 ? Uint16Array : Float32Array
    const data = new Type(w * h * 4)
    for (let i = 0; i < w * h; i++) {
      const x = i % w,
        y = Math.floor(i / w)
      data.set(
        [(x * 39 + y * 91) % 256, (x * 9 + y * 53) % 256, ((x * 117) ^ (y * 113)) % 256, 255].map((v) =>
          depth === 32 ? v / 255 : depth === 16 ? Math.round((v / 255) * 32768) : v,
        ),
        i * 4,
      )
    }
    const bytes = writePAT([makePattern(w, h, data, 'Dots')])
    for (const type of ['fill', 'stroke', 'masked']) {
      let d = create(6 * 96, 4 * 72, '#141414', { depth })
      edit(d, { op: 'pattern', action: 'import', bytes })
      let layers = []
      for (let i = 0; i < 24; i++) {
        const x = (i % 6) * 96,
          y = Math.floor(i / 6) * 72
        const [scale, angle] = [
          [1, 0],
          [1, 90],
          [1, 37],
          [0.7, 0],
          [0.7, -27],
          [1.5, 0],
        ][i % 6]
        const linked = i % 12 < 6,
          ox = i < 12 ? 0 : 7,
          oy = i < 12 ? 0 : -5
        const paint =
          type !== 'stroke'
            ? {
                patternId: '@last',
                patternScale: scale,
                patternAngle: angle,
                patternLinked: linked,
                patternX: ox,
                patternY: oy,
              }
            : {
                color: '#141414',
                strokeWidth: 14,
                strokePatternId: '@last',
                strokePatternScale: scale,
                strokePatternAngle: angle,
                strokePatternLinked: linked,
                strokePatternX: ox,
                strokePatternY: oy,
                position: 'inside',
              }
        const frame = { x: x + 11, y: y + 9, width: 74, height: 54 }
        const shape =
          type === 'masked'
            ? { kind: 'fill', maskSelection: true, selection: frame }
            : { kind: 'rectangle', ...frame }
        edit(d, { op: 'shape', ...shape, ...paint, name: 'Tile ' + i })
        layers.push({ x, y, scale, angle, linked, ox, oy })
      }
      let file = 'patterns-' + type + depth + '.psd'
      const buf = save(d)
      verifySaved(d, buf)
      write(root + file, buf, { flag: 'wx' })
      rows.push({ type, depth, layers, file })
    }
  }
  write(root + 'cases.json', JSON.stringify(rows), { flag: 'wx' })
}
function move(tag, scale) {
  const root = tag + (scale ? '/scaled/input/' : '/edited/input/')
  mkdir(root, { recursive: true })
  const rows = JSON.parse(read(tag + '/input/cases.json')).filter((r) => !scale || r.type !== 'masked')
  for (const row of rows) {
    const d = open(read(tag + '/returned/' + row.file))
    const stroke = row.type === 'stroke'
    for (let i = 0; i < row.layers.length; i++) {
      const l = d.layers[i + 1],
        v = shapeInfo(d, l),
        r = row.layers[i]
      assert.equal(l.name, 'Tile ' + i)
      assert.equal(stroke ? v.strokePatternLinked : v.patternLinked, r.linked)
      if (scale) {
        // Shrink about the path's top left, then translate. The odd
        // phase leaves a half-pixel offset on the linked rows.
        const matrix = [0.5, 0, 0, 0.5, (r.x + 11) * 0.5 + 3, (r.y + 9) * 0.5 + 4]
        edit(d, { op: 'transform', id: l.id, matrix })
        continue
      }
      edit(d, { op: 'move', id: l.id, x: l.left + 3, y: l.top + 4 })
      // Also move one row via numeric shape geometry.
      if (row.type !== 'masked' && i < 6) edit(d, { op: 'editShape', id: l.id, x: v.x + 4, y: v.y + 5 })
    }
    const buf = save(d)
    verifySaved(d, buf)
    write(root + row.file, buf, { flag: 'wx' })
  }
  write(root + 'cases.json', JSON.stringify(rows), { flag: 'wx' })
}
if (!process.argv[2]) throw Error('Supply a new directory')
if (process.argv.includes('--scale')) move(process.argv[2], true)
else if (process.argv.includes('--edit')) move(process.argv[2], false)
else pstest(process.argv[2])
