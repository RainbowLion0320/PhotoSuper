import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { corners } from './dash-corners.js'
import { applyOperation, createDocument, openDocument, saveDocument } from '../core/document.js'
import { shapeTile } from '../core/shape-paint.js'
import { cuspTimes } from '../core/folded-dash.js'

test('Four cusps of the parallel survive a change of stroke width', () => {
  const k = (4 * (Math.SQRT2 - 1)) / 3
  const curve = [-k, 0, k - 1, k - 1, 0, -k]
  const ts = cuspTimes(curve, 1)
  assert.equal(ts.length, 4)
  assert.ok(Math.abs(ts[0] - 0.081986) < 1e-6)
  assert.ok(Math.abs(ts[1] - 0.344876) < 1e-6)
  assert.ok(Math.abs(ts[0] + ts[3] - 1) < 1e-9)
  assert.ok(Math.abs(ts[1] + ts[2] - 1) < 1e-9)
  for (const w of [0.98, 1.04]) assert.deepEqual(cuspTimes(curve, w), [])
  assert.deepEqual(cuspTimes(curve, 1), ts)
})

test('A mark crossing a collapsed inside corner follows the remaining tangent', () => {
  // Raw native alpha from the Photoshop 27.4 cross series. Each of the
  // thirty editable strokes runs through both ends of a quarter circle.
  const hashes = [0, 1, 2].map(() => createHash('sha256'))
  for (let r of [2, 4, 12, 16, 24, 32]) {
    const d = corners(r, 'cross', (kind, width) => kind === 'mid' && width === r)
    for (let [i, doc] of [
      d,
      openDocument(saveDocument(d)),
      openDocument(saveDocument(d, { psb: true })),
    ].entries()) {
      for (let layer of doc.layers.slice(1)) {
        const mask = structuredClone(layer.vectorMask)
        const rgba = shapeTile(doc, layer, { x: 0, y: 0, w: 128, h: 128 })
        const alpha = Uint8Array.from({ length: 128 * 128 }, (_, j) => Math.round(255 * rgba[j * 4 + 3]))
        hashes[i].update(alpha)
        const x = 10 + r,
          y = 61 + r
        assert.equal(shapeTile(doc, layer, { x, y, w: 1, h: 1 })[3], rgba[(128 * y + x) * 4 + 3])
        assert.deepEqual(layer.vectorMask, mask)
      }
    }
  }
  for (const hash of hashes)
    assert.equal(hash.digest('hex'), '4039b4ac1f271602cfeea49285934f008784a53e2f681ce88f7ec09f5d114e06')
})

test('An intersection is not another cubic endpoint when measuring the next dash', () => {
  const d = createDocument(320, 192)
  applyOperation(d, {
    op: 'shape',
    kind: 'path',
    paths: [
      {
        knots: [
          [66, 52, 66, 52, 20, 24],
          [298, 87, 237.33, 55, 234, 5],
          [85, 168, 130, 124, 80, 140],
        ],
      },
    ],
    color: '#000000',
    strokeColor: '#ffffff',
    position: 'inside',
    strokeWidth: 3,
    dashes: [13, 6],
  })
  // Photoshop 27.4 flat-dash, free. Check both sides of a real gap.
  for (const doc of [d, openDocument(saveDocument(d))]) {
    const rgba = shapeTile(doc, doc.layers.at(-1), { x: 76, y: 45, w: 7, h: 2 })
    for (const [i, value] of [
      [0, 1],
      [7, 1],
      [13, 0],
    ]) {
      assert.equal(rgba[4 * i], value)
      assert.equal(rgba[4 * i + 3], 1)
    }
  }
})
