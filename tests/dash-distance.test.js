import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { dashCurve, dashCurves } from './dash-distance.js'
import { openDocument, saveDocument } from '../core/document.js'
import { sidedMeasure } from '../core/vector-measure.js'
import { shapeTile } from '../core/shape-paint.js'

test('Sided dashes stay aligned after successive turns in both PSD and PSB', () => {
  // Independent Photoshop 27.4 alpha readback. The offset steps of
  // 1/1024 px include boundaries where the last digit of the length matters.
  const fixtures = dashCurves()
  const hashes = [0, 1, 2].map(() => createHash('sha256'))
  for (const [index, i] of [
    [1, 6],
    [5, 28],
    [13, 71],
    [14, 62],
    [15, 36],
    [18, 18],
    [19, 36],
    [20, 13],
    [28, 19],
    [29, 31],
    [34, 4],
    [35, 3],
  ]) {
    const { rx: x, ry: y } = fixtures[index]
    const d = dashCurve(fixtures[index], [i])
    const sources = [d, openDocument(saveDocument(d)), openDocument(saveDocument(d, { psb: true }))]
    for (const [j, doc] of sources.entries()) {
      const layer = doc.layers[1]
      const paths = structuredClone(layer.vectorMask.paths)
      for (const [left, top, w, h] of [
        [x + 16, 2 * y + 58, 35, 4],
        [9, y + 16, 4, 39],
        [x + 16, 9, 35, 4],
        [2 * x + 54, y + 16, 4, 39],
      ]) {
        const rgba = shapeTile(doc, layer, { x: left, y: top, w, h })
        hashes[j].update(Uint8Array.from({ length: w * h }, (_, p) => Math.round(255 * rgba[4 * p + 3])))
      }
      assert.deepEqual(layer.vectorMask.paths, paths)
    }
  }
  for (const h of hashes)
    assert.equal(h.digest('hex'), '89771eb5c4a4644b530fa57c9763db8ff548f1ba726ee0c47509d1f3ddb6eb73')
})

test('The distance table follows the direction of the path and skips singular edges', () => {
  const curve = [-17.673110961914062, 0, -14.326889038085938, -7.1634368896484375, 0, -8.836563110351562]
  const a = { curve, t: 0 },
    b = { curve, t: 1 },
    m = { curve, t: 0.4 }
  const f = sidedMeasure(a, b),
    g = sidedMeasure(b, a)
  assert.equal(f.size, sidedMeasure(a, m).size + sidedMeasure(m, b).size)
  assert.equal(g.size, sidedMeasure(b, m).size + sidedMeasure(m, a).size)
  assert.notEqual(f.size, g.size)
  let prev = -1
  for (let i = 0; i <= 100; i++) {
    const t = f.fraction(i / 100)
    assert.ok(t > prev && t <= 1)
    assert.ok(Math.abs(t + g.fraction(1 - i / 100) - 1) < 1e-6)
    prev = t
  }
  assert.equal(sidedMeasure({}, {}), undefined)
  assert.equal(sidedMeasure(a, a), undefined)
  assert.equal(sidedMeasure({ curve: [0, 0, 0, 0, 0, 0], t: 0.1 }, {}), undefined)
  assert.equal(sidedMeasure({ curve: [Infinity, 2, 3, 4, 5, 6], t: 0.1 }, {}), undefined)
  assert.equal(sidedMeasure(a, { ...b, curve: [...curve] }), undefined)
})
