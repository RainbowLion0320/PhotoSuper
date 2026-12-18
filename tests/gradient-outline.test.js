import assert from 'node:assert/strict'
import test from 'node:test'
import { openDocument, saveDocument, applyOperation } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { originalPlane } from '../core/channels.js'
import { renderTile } from '../core/compositor.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { ribbon, pageStarts, layerStarts } from './gradient-outline.js'

test('a translucent dashed gradient on a tiled pattern has two distinct grain phases', async () => {
  for (const legacy of [true, false]) {
    const bytes = ribbon(legacy),
      d = openDocument(bytes)
    const layer = d.layers[1]
    assert.deepEqual(layer.gradientPhase.phases, pageStarts)
    assert.deepEqual(layer.gradientPhase.outline.starts, layerStarts)
    assert.equal(layer.gradientPhase.outline.legacy, legacy)
    assert.deepEqual(saveDocument(d), bytes)
    const { payload, transfer } = await packDocument(d)
    const copy = unpackDocument(structuredClone(payload, { transfer }))
    const region = { x: 4, y: 2, w: 9, h: 7 }
    copy.composite = null
    const all = renderTile({ ...d, composite: null }, { x: 0, y: 0, w: d.width, h: d.height })
    const part = renderTile(copy, region)
    for (let y = 0; y < region.h; y++) {
      const start = 4 * ((y + region.y) * d.width + region.x)
      assert.deepEqual(part.slice(y * 36, y * 36 + 36), all.slice(start, start + 36))
    }
    applyOperation(d, { op: 'rebuildComposite' })
    const result = saveDocument(d)
    const scan = scanPSD(bytes),
      out = scanPSD(result)
    for (let k = 0; k < scan.channels; k++)
      assert.deepEqual(originalPlane(result, out, k), originalPlane(bytes, scan, k))
    const check = openDocument(result)
    assert.deepEqual(check.layers[1].gradientPhase.phases, pageStarts)
  }
})

test('ambiguous coverage or a foreign layer or page sample rejects an outline hint', () => {
  for (const bad of ['layer', 'merged', 'ambiguous']) {
    for (const legacy of [true, false])
      assert.equal(openDocument(ribbon(legacy, bad)).layers[1].gradientPhase, undefined, bad)
  }
})

test('editing the underpaint or the dashed border invalidates the original phase', () => {
  for (const operation of [{ strokeWidth: 1 }, { patternScale: 1.5 }, { strokeGradient: { angle: -54 } }]) {
    const d = openDocument(ribbon(true)),
      l = d.layers[1]
    const b = { x: 0, y: 0, w: d.width, h: d.height }
    applyOperation(d, { op: 'editShape', id: l.id, ...operation })
    const pixels = renderTile(d, b)
    delete d.layers[1].gradientPhase
    assert.deepEqual(pixels, renderTile(d, b))
  }
})
