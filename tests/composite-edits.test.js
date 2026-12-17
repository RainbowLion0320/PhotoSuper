import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { writePhotoshop } from '../core/psd-codec.js'
import {
  openDocument, applyOperation as edit, renderDocument, saveDocument, snapshot,
} from '../core/document.js'
import { renderPrecise, renderRegion, eachComponentTile } from '../core/compositor.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { verifySaved } from '../core/audit.js'

// Simulate a file whose real merged artwork is not reproducible with the
// installed layer renderer. The cyan marks in the composite are deliberate.
function artwork(depth, psb = false) {
  const width = 1033, height = 11
  const Type = depth === 8 ? Uint8ClampedArray : depth === 16 ? Uint16Array : Float32Array
  const max = depth === 8 ? 255 : depth === 16 ? 65535 : 1
  const create = (w, h, color) => {
    const data = new Type(w * h * 4)
    for (let i = 0; i < data.length; i += 4) data.set(color, i)
    return { width: w, height: h, data }
  }
  const base = create(width, height, [0, 0, 0, max])
  const accent = create(6, 3, [max, 0, 0, max])
  const imageData = create(width, height, [0, max, depth === 32 ? 2.4 : max - 2, max])
  for (let y = 2; y < 5; y++) imageData.data.set(accent.data.subarray(0, 24), (y * width + 510) * 4)
  const bytes = writePhotoshop({
    width, height, bitsPerChannel: depth, colorMode: 3,
    imageData,
    children: [
      { id: 1, name: 'Plate', imageData: base },
      { id: 2, name: 'Ink', left: 510, top: 2, imageData: accent },
    ],
  }, { psb, compress: true, noBackground: true })
  return openDocument(bytes)
}
const rgba = (p, x, y) => [...p.data.subarray((y * p.width + x) * 4, (y * p.width + x + 1) * 4)]
const pixel = (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data]
const stamp = { op: 'rect', above: 2, x: 30, y: 3, width: 4, height: 3, color: '#00ff00' }

test('local changes keep real merged samples outside old and new bounds across tiles and depths', async () => {
  for (const depth of [8, 16, 32]) {
    const d = artwork(depth, depth === 16)
    const untouched = snapshot(d)
    const reference = renderPrecise(d)
    const cyan = rgba(reference, 0, 0)
    const max = depth === 16 ? 65535 : 1
    const red = [max, 0, 0, max]
    assert.deepEqual(rgba(reference, 512, 2), red)
    edit(d, { op: 'move', id: 2, x: 1026, y: 5 })
    const moved = snapshot(d)
    edit(d, stamp)
    const paint = renderPrecise(d)
    for (const x of [510, 511, 512, 515]) assert.deepEqual(rgba(paint, x, 2), [0, 0, 0, max])
    for (const x of [509, 516, 1008, 1025, 1032]) assert.deepEqual(rgba(paint, x, 5), cyan)
    assert.deepEqual(rgba(paint, 1029, 5), red)
    assert.deepEqual(rgba(paint, 30, 3), [0, max, 0, max])
    assert.deepEqual(rgba(renderPrecise(moved), 30, 3), cyan)
    assert.deepEqual(rgba(renderPrecise(untouched), 510, 2), red)
    const canvas = renderDocument(d)
    assert.deepEqual(pixel(canvas, 516, 3), pixel(renderDocument(untouched), 516, 3))
    assert.deepEqual(pixel(canvas, 511, 3), [0, 0, 0, 255])
    const region = renderRegion(d, { x: 509, y: 1, width: 12, height: 5 })
    assert.deepEqual(pixel(region, 0, 1), pixel(canvas, 509, 2))
    assert.deepEqual(pixel(region, 2, 2), [0, 0, 0, 255])
    const parts = []
    eachComponentTile(d, (a, b) => parts.push([b.x, a[1]]))
    assert.deepEqual(parts, [[0, 1], [512, 1], [1024, 1]])
    const { payload, transfer } = await packDocument(d)
    const copy = unpackDocument(structuredClone(payload, { transfer }))
    assert.deepEqual(copy.recompose, d.recompose)
    const result = verifySaved(d, saveDocument(copy))
    assert.deepEqual(renderPrecise(result).data, paint.data)
    assert.deepEqual(pixel(renderDocument({ ...d, recompose: true }), 1, 1), [0, 0, 0, 255])
  }
})
test('painting an imported full-page layer preserves unrelated artwork and undo', () => {
  for (const depth of [8, 16, 32]) {
    const d = artwork(depth)
    const before = renderPrecise(d)
    const fill = { op: 'fill', id: 1, color: '#ff0000' }
    edit(d, { ...fill, selection: { x: 11, y: 2, width: 2, height: 3 } })
    const prior = snapshot(d)
    edit(d, { ...fill, selection: { x: 1014, y: 2, width: 1, height: 1 } })
    const after = renderPrecise(verifySaved(d, saveDocument(d)))
    const cyan = rgba(before, 0, 0)
    for (const x of [0, 10, 13, 400, 501, 516, 1013, 1015]) assert.deepEqual(rgba(after, x, 2), cyan)
    assert.deepEqual(rgba(after, 11, 4), rgba(before, 512, 2))
    assert.deepEqual(rgba(after, 1014, 2), rgba(before, 512, 2))
    assert.deepEqual(rgba(renderPrecise(prior), 1014, 2), cyan)
  }
})
test('full-stack edits and clipping cannot leave stale upstream pixels', () => {
  const d = artwork(8)
  edit(d, { op: 'set', id: 2, opacity: 0.6 })
  assert.ok(d.recompose.areas.length)
  const clipped = snapshot(d)
  edit(clipped, { op: 'set', id: 2, clipping: true })
  assert.equal(clipped.recompose, true)
  edit(d, { op: 'set', id: 1, visible: false })
  assert.equal(d.recompose, true)
  assert.equal(pixel(renderDocument(d), 42, 1)[3], 0)
  edit(d, { op: 'set', id: 2, opacity: 0.3 })
  assert.equal(d.recompose, true)
})
