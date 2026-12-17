import test from 'node:test'
import assert from 'node:assert/strict'
import { satinDocument } from './satin.js'
import { applyOperation, snapshot, saveDocument } from '../core/document.js'
import { renderTile } from '../core/compositor.js'
import { verifySaved } from '../core/audit.js'
import { operations } from '../cli/schema.js'

const tile = (d, x = 0, w = d.width) => renderTile(d, { x, y: 0, w, h: d.height })
function scan(d) {
  const rgba = tile(d)
  return Array.from({ length: 14 }, (_, i) => Math.round(255 * rgba[(60 * d.width + 26 + i) * 4]))
}

test('Satin maps each offset contour before differencing and truncates only after inversion', () => {
  const ramp = [12, 15, 20, 28, 37, 47, 59, 72, 86, 102, 119, 137, 154, 170]
  assert.deepEqual(scan(satinDocument({ name: 'line' })), ramp)
  assert.deepEqual(scan(satinDocument({ name: 'desc' })), ramp)
  assert.deepEqual(scan(satinDocument()), [248, 232, 217, 201, 183, 162, 139, 113, 84, 53, 20, 18, 52, 83])
  assert.deepEqual(scan(satinDocument({ name: 'bend' })), [2, 2, 3, 5, 10, 18, 31, 51, 80, 113, 149, 181, 203, 219])
  const inverted = scan(satinDocument({ name: 'line', invert: true }))
  assert.ok(inverted.every((v, i) => v + ramp[i] === 255 || v + ramp[i] === 256))
})

test('Satin anti-aliasing samples the spatial ramp consistently on tiles in all three depths', () => {
  for (const depth of [8, 16, 32]) {
    const spec = { name: 'cone', shape: 'ellipse', size: 3, angle: 37, depth, invert: true }
    const doc = satinDocument({ ...spec, aa: true })
    const actual = tile(doc)
    const raw = tile(satinDocument(spec))
    assert.ok(actual.some((x, i) => Math.abs(x - raw[i]) > 0.1))
    const part = tile(doc, 44, 39)
    for (let y = 0; y < doc.height; y++)
      assert.deepEqual(part.subarray(y * 39 * 4, (y + 1) * 39 * 4),
        actual.subarray((y * doc.width + 44) * 4, (y * doc.width + 83) * 4))
  }
})

test('Satin distance alone has a one-pixel minimum, preserving history and editable PSD and PSB', () => {
  const d = satinDocument({ distance: 0 })
  const id = d.layers[1].id
  assert.equal(d.layers[1].effects.satin.distance.value, 1)
  const doc = verifySaved(d, saveDocument(d))
  const before = snapshot(doc)
  const [change, shadow] = operations.parse([
    { op: 'effect', id, kind: 'satin', distance: 16, antialiased: true, invert: true },
    { op: 'effect', id, kind: 'dropShadow', distance: 0 },
  ])
  applyOperation(doc, change)
  applyOperation(doc, shadow)
  const out = verifySaved(doc, saveDocument(doc, { psb: true }))
  const { satin, dropShadow } = out.layers[1].effects
  assert.equal(dropShadow[0].distance.value, 0)
  assert.equal(satin.distance.value, 16)
  assert.equal(satin.contour.curve[1].curved, false)
  assert.ok(satin.invert && satin.antialiased)
  assert.deepEqual(scan(before), scan(d))
  assert.notDeepEqual(scan(before), scan(out))
})

test('opening or renaming a layer preserves a legacy zero distance record while rendering at one', () => {
  const original = satinDocument()
  original.layers[1].effects.satin.distance.value = 0
  const d = verifySaved(original, saveDocument(original))
  applyOperation(d, { op: 'set', id: d.layers[1].id, name: 'Native' })
  const out = verifySaved(d, saveDocument(d, { psb: true }))
  assert.deepEqual(scan(out), scan(satinDocument({ distance: 1 })))
  assert.equal(out.layers[1].effects.satin.distance.value, 0)
})
