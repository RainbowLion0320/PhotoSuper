import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { outlineGradients } from './outline-gradients.js'
import { createDocument, applyOperation, openDocument, saveDocument } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { originalPlane } from '../core/channels.js'
import { gradientLine } from '../core/gradient-tool.js'
import { gradientPaintBounds } from '../core/fills.js'
import { gradientAxis } from '../core/gradient-grid.js'

test('polygon gradients use miter extrema in both windings and every ramp direction', () => {
  const digest = createHash('sha256')
  for (const [file, doc] of outlineGradients()) {
    const bytes = saveDocument(doc)
    const scan = scanPSD(bytes)
    digest.update(file)
    for (let i = 0; i < 4; i++) digest.update(originalPlane(bytes, scan, i))
    const copy = openDocument(bytes)
    assert.deepEqual(saveDocument(copy), bytes)
    const layer = copy.layers[1]
    const [x1, , x2] = gradientLine(copy, layer)
    const axis = gradientAxis(layer.vectorFill, gradientPaintBounds(layer, copy), true)
    assert.equal(Math.trunc(x1), axis.ox)
    assert.equal(Math.trunc(x2), axis.ox + axis.vx)
    assert.deepEqual([axis.ox, axis.oy, axis.vx], file.startsWith('outside') ? [11, 62, 105] : [13, 63, 102])
  }
  // tests/check-outline-gradients.py measures both handoff directions.
  assert.equal(digest.digest('hex'), '9b1638c77017817e866cb7ef3fad3d6e8b3260849830885f81650ff1f5d5b7fb')
})

test('centered and outer frames share the ramp box with both fill and stroke editing', () => {
  const doc = createDocument(160, 128)
  const stops = [{ color: '#ff5966' }, { color: '#aadd88' }]
  for (const kind of ['rectangle', 'ellipse']) {
    const id = applyOperation(doc, {
      op: 'shape', x: 20, y: 8, width: 78, height: 90, kind, position: 'center',
      gradient: { angle: 0, stops }, strokeWidth: 3, strokeGradient: { angle: 0, stops },
    })
    const box = () => gradientPaintBounds(doc.layers.find(l => l.id === id), doc)
    assert.deepEqual(box(), { x: 18.5, y: 6.5, w: 81, h: 93 })
    applyOperation(doc, { op: 'editShape', id, position: 'outside' })
    assert.deepEqual(box(), { x: 17, y: 5, w: 84, h: 96 })
    applyOperation(doc, { op: 'editShape', id, position: 'inside' })
    assert.deepEqual(box(), { x: 20, y: 8, w: 78, h: 90 })
  }
})
