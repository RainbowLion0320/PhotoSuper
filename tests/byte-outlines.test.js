import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { outlineCards } from './byte-outlines.js'
import { saveDocument, openDocument, renderDocument } from '../core/document.js'
import { compareCanvases } from '../core/difference.js'
import { scanPSD } from '../core/preserve.js'
import { originalPlane } from '../core/channels.js'
import { polygonInset } from '../core/vector-offset.js'
import { restoreOuterCoverage } from '../core/shape-paint.js'

test('thin polygon strokes at 32 opacities agree with the Photoshop 27.4 composite', () => {
  const digest = createHash('sha256')
  for (const [file, doc] of outlineCards()) {
    const bytes = saveDocument(doc), scan = scanPSD(bytes)
    digest.update(file)
    for (let k = 0; k < 4; k++) digest.update(originalPlane(bytes, scan, k))
    const copy = openDocument(bytes)
    const redraw = renderDocument({ ...copy, recompose: true })
    assert.equal(compareCanvases(redraw, copy.composite).max, 0, file)
    assert.equal(copy.layers.filter(l => l.vectorStroke?.strokeEnabled).length, 32)
    assert.deepEqual(saveDocument(copy), bytes)
  }
  // Independent raw merged planes, including the white matte and alpha.
  // Regenerate with byte-outlines.js and tests/check-byte-outlines.py.
  assert.equal(digest.digest('hex'), '9eea6490e47af709c74f205f8f017917580abfc00f24a371feaaf3c1457440bb')
})

test('inset declines a collapsed shape, an open path, a concavity and a self-intersection', () => {
  const path = points => ({ knots: points.map(p => ({ points: [...p, ...p, ...p] })) })
  const square = path([[0, 0], [0, 8], [8, 8], [8, 0]])
  assert.deepEqual(polygonInset(square, 1).coords, [1, 1, 1, 7, 7, 7, 7, 1])
  assert.equal(polygonInset(square, 4), undefined)
  assert.equal(polygonInset(square, 5), undefined)
  assert.equal(polygonInset({ ...square, open: true }, 1), undefined)
  assert.equal(polygonInset(path([[0, 0], [8, 0], [4, 3], [8, 8], [0, 8]]), 1), undefined)
  assert.equal(polygonInset(path([[0, 4], [10, 4], [2, 10], [5, 0], [8, 10]]), 1), undefined)
})

test('outside stroke recovers the relative share only for native-compatible samples', () => {
  const [, d] = outlineCards().next().value
  const l = d.layers[1]
  d.versionInfo = { writerName: 'Adobe Photoshop' }
  const box = { x: 51, y: 11, w: 1, h: 1, typeDoc: d }
  const ink = (red, alpha) => Float32Array.of(red / 255, 0, 0, alpha / 255)
  const original = ink(165, 254)
  restoreOuterCoverage(original, d, l, box)
  assert.deepEqual(original, ink(166, 254))
  const painted = ink(182, 254)
  restoreOuterCoverage(painted, d, l, box)
  assert.deepEqual(painted, ink(182, 254))
})
