import assert from 'node:assert/strict'
import test from 'node:test'
import { openDocument, saveDocument, applyOperation } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { originalPlane } from '../core/channels.js'
import { renderTile } from '../core/compositor.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { silhouette, pageStarts } from './gradient-silhouette.js'

test('a small shape can identify a different dither on a translucent backdrop', async () => {
  for (const height of [10, 12, 15]) {
    const bytes = silhouette('', height),
      d = openDocument(bytes)
    const layer = d.layers[1]
    assert.deepEqual(layer.gradientPhase.phases, pageStarts)
    assert.deepEqual(saveDocument(d), bytes)
    const { payload, transfer } = await packDocument(d)
    const copy = unpackDocument(structuredClone(payload, { transfer }))
    const region = { x: 4, y: 2, w: 9, h: 7 }
    copy.composite = null
    const all = renderTile(d, { x: 0, y: 0, w: d.width, h: d.height })
    const part = renderTile(copy, region)
    for (let y = 0; y < region.h; y++) {
      const start = 4 * ((y + region.y) * d.width + region.x)
      assert.deepEqual(part.slice(y * 36, y * 36 + 36), all.slice(start, start + 36))
    }
    applyOperation(d, { op: 'rebuildComposite' })
    const result = saveDocument(d)
    const scan = scanPSD(bytes),
      out = scanPSD(result)
    for (let k = 0; k < 4; k++) assert.deepEqual(originalPlane(result, out, k), originalPlane(bytes, scan, k))
    const check = openDocument(result)
    assert.deepEqual(check.layers[1].gradientPhase.phases, pageStarts)
  }
})

test('a wrong plate, alpha, or layer sample rejects the entire shape hint', () => {
  for (let bad of ['layer', 'merged', 'alpha'])
    assert.equal(openDocument(silhouette(bad)).layers[1].gradientPhase, undefined, bad)
})
test('moving a shape or changing its backdrop cannot reuse ambiguous grain', () => {
  for (let operation of ['move', 'hide', 'edit']) {
    const d = openDocument(silhouette())
    const [back, l] = d.layers
    const b = { x: 0, y: 0, w: d.width, h: d.height }
    assert.ok(l.gradientPhase.domain)
    if (operation === 'hide') applyOperation(d, { op: 'set', id: back.id, visible: false })
    if (operation === 'move') applyOperation(d, { op: 'move', id: l.id, x: l.left + 1, y: l.top + 1 })
    if (operation === 'edit') applyOperation(d, { op: 'editShape', id: l.id, gradient: { angle: 40 } })
    const pixels = renderTile(d, b)
    delete d.layers[1].gradientPhase
    assert.deepEqual(pixels, renderTile(d, b), operation)
  }
})
