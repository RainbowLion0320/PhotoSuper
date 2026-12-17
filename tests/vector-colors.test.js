import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cornerChart, opacityChart } from './vector-colors.js'
import { applyOperation as edit, createDocument, saveDocument, snapshot } from '../core/document.js'
import { shapePixels } from '../core/shape-paint.js'
import { renderDocument } from '../core/compositor.js'
import { straightData } from '../core/precision.js'
import { verifySaved } from '../core/audit.js'

function palette(d) {
  const hash = createHash('sha256')
  for (const layer of d.layers.slice(1)) {
    const raw = straightData(layer.canvas)
    assert.ok(raw && raw.data.BYTES_PER_ELEMENT === 1)
    hash.update(raw.data)
  }
  return hash.digest('hex')
}

test('Faint outline colors and mixed edge pixels survive PSD and PSB without canvas rounding', () => {
  const d = opacityChart()
  // Independent psd-tools read of all 127,800 RGBA samples after Photoshop
  // 27.4 rebuilt the 20 live shape caches, including zero-alpha pixels.
  const digest = 'f862ba3b315c86a336d3d8cea563af28b56fa3f511ab135160f2b8fb600dbaee'
  assert.equal(palette(d), digest)
  for (const psb of [false, true]) {
    const copy = verifySaved(d, saveDocument(d, { psb }))
    assert.equal(palette(copy), digest)
    assert.equal(copy.layers[7].vectorStroke.opacity, 0.035)
  }
})

test('A translucent stroke blends with its backdrop before the fill at the edge', () => {
  // Independent, interleaved RGB read of all Photoshop sheet8 composite bytes.
  const digest = '08241181c8de1e00bae2b6205d5d12d0681fc5d2b267e51046d05e5b36fa8897'
  const doc = opacityChart(8, true)
  for (const d of [doc, verifySaved(doc, saveDocument(doc)), verifySaved(doc, saveDocument(doc, { psb: true }))]) {
    d.recompose = true
    const pixels = renderDocument(d).getContext('2d').getImageData(0, 0, d.width, d.height).data
    const rgb = pixels.filter((_, i) => i % 4 !== 3)
    assert.equal(createHash('sha256').update(rgb).digest('hex'), digest)
  }
})

test('Recoloring a translucent edge updates the unassociated channels but not earlier history', () => {
  for (const kind of ['ellipse', 'rectangle', 'polygon']) {
    const doc = cornerChart(kind)
    const before = snapshot(doc)
    const digest = palette(before)
    const id = doc.layers.at(-1).id
    edit(doc, { op: 'editShape', id, strokeColor: '#123456', strokeOpacity: 0.003 })
    const copy = verifySaved(doc, saveDocument(doc))
    for (const d of [doc, copy]) {
      const layer = d.layers.at(-1)
      assert.ok(layer.vectorMask?.paths?.length)
      let edge = 0
      const samples = straightData(layer.canvas).data
      for (let i = 0; i < samples.length; i += 4) {
        if (!samples[i + 3]) continue
        edge++
        assert.deepEqual(Array.from(samples.subarray(i, i + 4)), [18, 52, 86, 1])
      }
      assert.ok(edge > 500)
    }
    assert.equal(palette(before), digest)
    assert.notEqual(palette(copy), digest)
  }
})

test('Straight color caching covers tile joins and skips opaque full-canvas fills', () => {
  const d = createDocument(806, 412, '#ffffff')
  edit(d, { op: 'shape', kind: 'fill', color: '#123456' })
  assert.equal(straightData(d.layers[1].canvas), undefined)
  edit(d, { op: 'shape', kind: 'ellipse', x: 3.25, y: 2.625, width: 797, height: 398.125,
    color: '#d96018', strokeWidth: 0 })
  const layer = d.layers.at(-1)
  const { canvas } = shapePixels(d, layer)
  const a = straightData(canvas)
  assert.equal(a.width, canvas.width)
  assert.equal(a.height, canvas.height)
  const bytes = a.data
  for (let i = 0; i < bytes.length; i += 4)
    if (bytes[i] !== 217 || bytes[i + 1] !== 96 || bytes[i + 2] !== 24)
      assert.fail('lost RGB at pixel ' + (i / 4))
  assert.deepEqual(straightData(verifySaved(d, saveDocument(d)).layers.at(-1).canvas).data, bytes)
})
