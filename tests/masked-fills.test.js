import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument as create,
  applyOperation as edit,
  saveDocument,
  snapshot,
  surface,
  renderDocument,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { paintBounds } from '../core/fills.js'
import { attachData } from '../core/precision.js'
import { gradientLine } from '../core/gradient-tool.js'
import { makePattern, writePAT } from '../core/pattern-library.js'
import { gradientAxis, angularPhase } from '../core/gradient-grid.js'
const reopen = (d) => verifySaved(d, saveDocument(d))
const select = { x: 23, y: 35, width: 87, height: 56 }
const line = [31, 39, 92, 65]
const pattern = writePAT([
  makePattern(
    2,
    2,
    Uint8Array.from({ length: 16 }, (_, i) => (i % 4 === 3 ? 255 : ((i * 33) % 247) + 8)),
    'Plaid',
  ),
])
function make(kind, depth) {
  const d = create(145, 112, '#010101', { depth, psb: depth === 16 })
  if (kind === 'pattern') edit(d, { op: 'pattern', action: 'import', bytes: pattern })
  edit(d, { op: 'select', kind: 'rectangle', ...select })
  if (kind === 'pattern')
    edit(d, { op: 'patternLayer', scale: 2.5, angle: 45, patternId: '@last', x: 5, y: 2 })
  if (kind === 'gradient')
    edit(d, { op: 'gradientLayer', gradient: { align: true }, color: '#ff4010', end: '#23befe', line })
  if (kind === 'color') edit(d, { op: 'shape', kind: 'fill', color: '#12eb41', maskSelection: true })
  edit(d, { op: 'select', kind: 'none' })
  return reopen(d)
}
const geometry = (l) => [l.left, l.top, l.canvas.width, l.canvas.height]
const pixel = (d) =>
  Array.from(
    renderDocument({ ...d, recompose: true })
      .getContext('2d')
      .getImageData(12, 17, 1, 1).data,
  )
for (const depth of [8, 16, 32])
  for (const kind of ['color', 'pattern', 'gradient']) {
    test(kind + ' compatibility raster follows mask edits at ' + depth + ' bit', () => {
      let src = make(kind, depth),
        l = src.layers[1],
        id = l.id
      assert.deepEqual(geometry(l), [23, 35, 87, 56])
      assert.deepEqual(pixel(src), [1, 1, 1, 255])
      if (kind === 'gradient') assert.ok(gradientLine(src, l).every((v, i) => Math.abs(v - line[i]) < 1e-7))
      const moved = snapshot(src)
      edit(moved, { op: 'transform', id, target: 'mask', x: 54, y: 22, width: 87, height: 56 })
      const a = reopen(moved).layers[1]
      assert.deepEqual(geometry(a), [54, 22, 87, 56])
      if (kind === 'pattern') assert.deepEqual(a.vectorFill.phase, { x: 5, y: 2 })
      if (kind === 'gradient')
        assert.ok(gradientLine(moved, a).every((v, i) => Math.abs(v - line[i] - (i % 2 ? -13 : 31)) < 1e-7))
      for (let op of [
        { op: 'maskOptions', disabled: true },
        { op: 'maskOptions', density: 0.45 },
        { op: 'maskOptions', feather: 5 },
        { op: 'removeMask' },
        { op: 'invertMask' },
      ]) {
        let d = snapshot(src)
        edit(d, { id, ...op })
        d = reopen(d)
        assert.deepEqual(geometry(d.layers[1]), [0, 0, 145, 112])
        if (!op.feather) assert.notDeepEqual(pixel(d), pixel(src))
        if (op.op === 'maskOptions') {
          edit(d, { id, op: 'maskOptions', disabled: false, density: 1, feather: 0 })
          assert.deepEqual(geometry(reopen(d).layers[1]), [23, 35, 87, 56])
        }
      }
      assert.deepEqual(geometry(l), [23, 35, 87, 56])
    })
  }
test('a cropped Photoshop cache cannot hide a lowered-density fill after reopening', () => {
  for (let kind of ['pattern', 'gradient']) {
    const d = make(kind, 8),
      l = d.layers[1]
    l.mask = { ...l.mask, userMaskDensity: 0.5 }
    const expected = snapshot(d)
    edit(expected, { op: 'maskOptions', id: l.id, density: 0.5 })
    assert.deepEqual(pixel(d), pixel(expected))
    assert.notDeepEqual(pixel(d), [1, 1, 1, 255])
  }
})
test('an aligned gradient finds a padded native mask even below a visible byte', () => {
  const canvas = surface(40, 20),
    v = new Uint16Array(40 * 20 * 4)
  v[4 * (3 * 40 + 6)] = 1
  v[4 * (11 * 40 + 28)] = 65535
  attachData(canvas, { data: v, width: 40, height: 20 })
  const box = paintBounds(
    { vectorFill: { type: 'solid' }, mask: { left: 9, top: 2, canvas, defaultColor: 0 } },
    { width: 52, height: 34 },
  )
  assert.deepEqual([box.x, box.y, box.w, box.h], [15, 5, 23, 9])
})
test('native scaled ramp endpoints use fixed percentages and wrap the angular seam', () => {
  const d = make('gradient', 16)
  const l = d.layers[1]
  assert.deepEqual(gradientAxis(l.vectorFill, paintBounds(l, d), true), { ox: 31, oy: 39, vx: 60, vy: 26 })
  assert.equal(angularPhase(29, -17), angularPhase(41, -24))
  assert.equal(angularPhase(29, 12), angularPhase(41, 17))
  assert.equal(angularPhase(1, 1), 511)
  assert.equal(angularPhase(-1, -1), 2559)
})
