import test from 'node:test'
import assert from 'node:assert/strict'
import { outlineSample } from './outline-samples.js'
import { renderDocument, saveDocument, applyOperation as edit } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { shapeInfo } from '../core/shape-edit.js'
import { strokeFromFile, strokeForWriter } from '../core/stroke-codec.js'

function pixel(doc, x, y = 64) {
  const c = renderDocument({ ...doc, recompose: true })
  return [...c.getContext('2d').getImageData(x, y, 1, 1).data].slice(0, 3)
}

test('a vector outline stays above the clip and overlay, and below the live layer frame', () => {
  const { doc } = outlineSample({ frame: true })
  const copy = verifySaved(doc, saveDocument(doc))
  for (const d of [doc, copy]) {
    assert.deepEqual(pixel(d, 102), [255, 255, 0])
    assert.deepEqual(pixel(d, 98), [255, 0, 0])
    assert.deepEqual(pixel(d, 91), [0, 191, 64])
    assert.deepEqual(pixel(d, 33), [51, 242, 51])
  }
})

test('stroke opacity removes fill under the outline and layer Fill never fades the outline', () => {
  const { doc, id } = outlineSample({ strokeOpacity: 0.5, fillOpacity: 0.5 })
  for (const d of [doc, verifySaved(doc, saveDocument(doc))]) {
    const info = shapeInfo(
      d,
      d.layers.find((l) => l.id === id),
    )
    assert.equal(info.strokeOpacity, 0.5)
    assert.equal(info.strokeColor, '#ff0000')
    const rgb = pixel(d, 98)
    assert.ok(rgb[0] >= 191 && rgb[0] <= 192)
    assert.deepEqual(rgb.slice(1), [64, 64])
    assert.deepEqual(pixel(d, 91), [16, 207, 48])
    edit(d, { op: 'editShape', id, strokeOpacity: 0 })
    assert.deepEqual(pixel(d, 98), [128, 128, 128])
    edit(d, { op: 'editShape', id, strokeOpacity: 1 })
    assert.deepEqual(pixel(d, 98), [255, 0, 0])
  }
})

test('a second edit to width and opacity keeps the frame on the geometric outline', () => {
  for (const [position, left] of [
    ['inside', 24],
    ['center', 21],
    ['outside', 18],
  ]) {
    const { doc, id } = outlineSample({ position, frame: true })
    const changed = verifySaved(doc, saveDocument(doc))
    edit(changed, { op: 'editShape', id, strokeOpacity: 0.35, strokeWidth: 6 })
    const copy = verifySaved(changed, saveDocument(changed))
    for (const d of [changed, copy]) {
      assert.deepEqual(pixel(d, left), [255, 255, 0])
      assert.deepEqual(pixel(d, left + 3), [172, 83, 83])
      assert.deepEqual(pixel(d, left + 6), [51, 242, 51])
    }
  }
})

test('a native gradient edited outside the app stays a gradient, and original opacity metadata survives', () => {
  const s = { content: { type: 'color', color: { r: 0, g: 0, b: 255 } }, opacity: 0.25 }
  const old = strokeFromFile(s)
  assert.equal(old.opacity, 1)
  assert.equal(strokeForWriter(old).opacity, 0.25)
  const g = strokeForWriter(s)
  assert.equal(strokeFromFile(g).content.type, 'color')
  g.content.colorStops[1].color = { r: 255, g: 0, b: 0 }
  assert.equal(strokeFromFile(g).content.type, 'solid')
})
