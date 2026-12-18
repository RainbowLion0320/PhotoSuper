import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createDocument, applyOperation, openDocument, saveDocument } from '../core/document.js'
import { shapeTile } from '../core/shape-paint.js'
import { curvedStroke } from '../core/bezier-stroke.js'
import { cornerDashes } from '../core/dash-corners.js'
import { strokeBoundaries } from '../core/vector-outlines.js'

test('A centered dash ending at a fractional box corner uses the outgoing pen', () => {
  const d = createDocument(360, 4800, null, { resolution: 144 })
  applyOperation(d, {
    op: 'shape',
    kind: 'rectangle',
    x: 33,
    y: 314,
    width: 294,
    height: 44,
    fillEnabled: false,
    strokeColor: '#f7231a',
    strokeWidth: 1.5,
    position: 'center',
    dashes: [8, 4],
  })
  // Native 144 ppi, 4/2 points. The first and the third horizontal
  // endpoints fall on opposite sides of a binary32 step after PSD storage.
  for (const psb of [false, true]) {
    const copy = openDocument(saveDocument(d, { psb })),
      l = copy.layers.at(-1)
    for (let dx of [0, 0.01, -0.01]) {
      let s = structuredClone(l.vectorStroke)
      s.lineDashOffset = { value: dx, units: 'Pixels' }
      const p = shapeTile(copy, { ...l, vectorStroke: s }, { x: 32, y: 358, w: 1, h: 1 })
      assert.equal(Math.round(255 * p[3]), dx < 0 ? 143 : 0)
    }
  }
})
test('Inset dashes on sharp curves stay editable and agree across tile boundaries', () => {
  const d = createDocument(128, 128, null)
  const knots = [
    [13, 15, 13, 15, 43, 15],
    [73, 37, 103, 81, 103, 81],
    [13, 81, 13, 81, 13, 81],
  ]
  applyOperation(d, {
    op: 'shape',
    kind: 'path',
    paths: [{ knots }],
    color: '#ff0000',
    strokeColor: '#000000',
    strokeWidth: 4.38,
    position: 'inside',
    dashes: [500, 1],
  })
  const l = d.layers.at(-1)
  const before = structuredClone(l.vectorMask)
  const paths = l.vectorMask.paths
  const rings = strokeBoundaries(paths, false)
  const box = { x: 0, y: 0, w: 128, h: 128 }
  assert.ok(cornerDashes(rings, l.vectorStroke, 4.38, [500, 1], 0))
  const a = shapeTile(d, l, box)
  for (let y = 0; y < 128; y += 32)
    for (let x = 0; x < 128; x += 32) {
      const tile = shapeTile(d, l, { x, y, w: 32, h: 32 })
      for (let k = 0; k < 32; k++) {
        let offset = 4 * ((y + k) * 128 + x)
        assert.deepEqual(tile.subarray(k * 128, k * 128 + 128), a.subarray(offset, offset + 128))
      }
    }
  assert.deepEqual(l.vectorMask, before)
  applyOperation(d, { op: 'editShape', id: l.id, dashes: [21, 7], strokeWidth: 3 })
  const b = shapeTile(d, d.layers.at(-1), box)
  assert.notDeepEqual(a, b)
  for (let psb of [false, true]) {
    const copy = openDocument(saveDocument(d, { psb }))
    assert.deepEqual(shapeTile(copy, copy.layers.at(-1), box), b)
  }
})
test('Tilted cubic joins are invalidated by changes to a control or a stroke', () => {
  const d = createDocument(128, 128, null)
  applyOperation(d, {
    op: 'shape',
    kind: 'path',
    paths: [
      {
        knots: [
          [30, 30, 30, 30, 46, 13],
          [90, 23, 99, 65, 99, 65],
          [84, 112],
          [21, 86],
        ],
      },
    ],
    color: '#802211',
    strokeColor: '#ffffff',
    strokeWidth: 2,
    position: 'inside',
  })
  const l = d.layers.at(-1)
  const a = curvedStroke(l, d)
  assert.ok(a)
  assert.equal(curvedStroke(l, d), a)
  l.vectorMask.paths[0].knots[0].points[4] += 3
  const b = curvedStroke(l, d)
  assert.ok(b)
  assert.notDeepEqual(b, a)
  l.vectorStroke.lineWidth.value += 2
  assert.notDeepEqual(curvedStroke(l, d), b)
  l.vectorStroke.lineDashSet = [
    { value: 4, units: 'Pixels' },
    { value: 2, units: 'Pixels' },
  ]
  assert.equal(curvedStroke(l, d), undefined)
})
