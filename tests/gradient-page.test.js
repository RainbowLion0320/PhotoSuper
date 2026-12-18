import test from 'node:test'
import assert from 'node:assert/strict'
import { legacyBytes, legacyPages } from './gradient-page.js'
import { applyOperation, openDocument, saveDocument } from '../core/document.js'
import { renderTile } from '../core/compositor.js'
import { pageGrainPixels, detectPageGrain } from '../core/gradient-page.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { scanPSD } from '../core/preserve.js'
import { compositePlanes, unpackRows } from '../core/merged.js'

function planes(bytes) {
  const scan = scanPSD(bytes)
  return compositePlanes(bytes, scan).list.map((p) =>
    Buffer.from(unpackRows(p, (scan.width * scan.depth) / 8, scan.height, scan.psb)),
  )
}

test('legacy gradients reconstruct every plate from the descriptor and scalar starts', async () => {
  let count = 0
  for (const [name, bytes] of legacyPages()) {
    const d = openDocument(bytes)
    const layer = d.layers.at(-1)
    const phase = layer.pageGrain
    assert.ok(phase, name)
    assert.equal(phase.starts.length, planes(bytes).length)
    if (d.width === 64 && d.depth === 8) {
      assert.deepEqual(phase.starts, [11931, 1238, 7191, 1909].slice(0, phase.starts.length))
    }
    assert.deepEqual(saveDocument(d), bytes)
    const { payload, transfer } = await packDocument(d)
    const copy = unpackDocument(structuredClone(payload, { transfer }))
    assert.equal(copy.layers.at(-1).pageGrain.fill, copy.layers.at(-1).vectorFill)
    copy.composite = null
    const page = { x: 0, y: 0, w: d.width, h: d.height }
    const a = renderTile(copy, page, copy.layers, null, true, true)
    const b = renderTile(copy, { x: -1, y: -1, w: 5, h: 4 }, copy.layers, null, true, true)
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 4; i++) {
        const s = 4 * (j * d.width + i),
          t = 4 * ((j + 1) * 5 + i + 1)
        assert.deepEqual(b.slice(t, t + 4), a.slice(s, s + 4), name)
        if (a.black) assert.equal(b.black[t / 4], a.black[s / 4], name)
      }
    applyOperation(d, { op: 'rebuildComposite' })
    assert.deepEqual(planes(saveDocument(d)), planes(bytes), name)
    count++
  }
  assert.equal(count, 16)
})

test('the original layer and merged image must independently be legal dithers', () => {
  const d = openDocument(legacyBytes('RGB', 8))
  const l = d.layers.at(-1)
  const merged = d.composite
  const alternate = openDocument(legacyBytes('Grayscale', 8))
  l.canvas = alternate.composite
  delete l.pageGrain
  detectPageGrain(d)
  assert.ok(l.pageGrain)
  const b = { x: 0, y: 0, w: d.width, h: d.height }
  const values = pageGrainPixels(d, l, b)
  assert.ok(values.some((v, i) => i % 4 === 0 && v !== values[i + 1]))
  d.composite = null
  assert.deepEqual(pageGrainPixels(d, l, b), values)
  d.composite = merged
  delete l.pageGrain
  const ctx = l.canvas.getContext('2d')
  ctx.fillStyle = '#00ff00'
  ctx.fillRect(17, 14, 1, 1)
  detectPageGrain(d)
  assert.equal(l.pageGrain, undefined)
  const damaged = legacyBytes('RGB', 8)
  damaged[damaged.length - 11] ^= 8
  assert.equal(openDocument(damaged).layers.at(-1).pageGrain, undefined)
})

test('a new ramp, resolution or canvas cannot inherit ambiguous small-page starts', () => {
  const d = openDocument(legacyBytes('RGB', 16, 4, 4))
  const l = d.layers.at(-1),
    box = { x: 0, y: 0, w: 4, h: 4 }
  assert.ok(pageGrainPixels(d, l, box))
  assert.equal(pageGrainPixels({ ...d, width: 20 }, l, box), undefined)
  assert.equal(pageGrainPixels({ ...d, depth: 8 }, l, box), undefined)
  assert.equal(pageGrainPixels(d, { ...l, left: 1 }, box), undefined)
  assert.equal(pageGrainPixels(d, { ...l, canvas: d.composite }, box), undefined)
  applyOperation(d, { op: 'gradientLayer', id: l.id, gradient: { angle: 90 } })
  assert.equal(pageGrainPixels(d, d.layers.at(-1), box), undefined)
})
