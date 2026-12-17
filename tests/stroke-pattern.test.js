import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { strokeDashes, dashAppearance } from '../core/stroke-pattern.js'
import { createDocument, applyOperation, saveDocument, openDocument } from '../core/document.js'
import { shapeInfo } from '../core/shape-edit.js'
import { verifySaved } from '../core/audit.js'

test('Photoshop uses different visibility thresholds for each cap', () => {
  for (const [cap, gap] of [
    ['butt', 0.5],
    ['round', 1],
    ['square', 1.5],
  ]) {
    for (const center of [true, false]) {
      assert.deepEqual(strokeDashes([6, gap - 0.001], cap, center), [])
      assert.deepEqual(strokeDashes([6, gap], cap, center), [6, gap])
    }
  }
  assert.deepEqual(strokeDashes([0, 5], 'round', true), [0.001, 5])
  assert.deepEqual(strokeDashes([0, 5], 'square', true), [0.01, 5])
  assert.deepEqual(strokeDashes([0.01, 5], 'round', false), [0.11, 5])
  assert.deepEqual(strokeDashes([0.49, 6], 'butt', false), [])
  assert.deepEqual(strokeDashes([0.5, 6], 'butt', false), [0.5, 6])
  assert.deepEqual(strokeDashes([0.2, 8, 5, 8], 'butt', true), [5, 8])
  assert.deepEqual(strokeDashes([4, 0, 8, 4], 'butt', true), [8, 4])
  assert.deepEqual(strokeDashes([4, 7, 0, 5, 3, 6], 'butt', true), [4, 12, 3, 6])
  assert.deepEqual(dashAppearance([4, 7, 2]).pattern, [4, 7, 2, 4, 7, 2])
  assert.equal(dashAppearance([4, 7, 2]).period, 26)
  assert.match(dashAppearance([5]).warning, /Photoshop/)
  for (let a of [[0, 0], [-1, 4], [2, NaN], [2, Infinity], [4097, 3], Array(65).fill(1)])
    assert.ok(dashAppearance(a).error)
})

test('Editing a dash shows the rendered interval without rewriting the native descriptor', () => {
  for (const resolution of [72, 144, 300]) {
    let d = createDocument(160, 110, '#112233', { resolution })
    const raw = [3, 8, 0, 9]
    let id = applyOperation(d, {
      op: 'shape',
      kind: 'rectangle',
      x: 20,
      y: 20,
      width: 120,
      height: 70,
      position: 'inside',
      strokeWidth: 3,
      strokeColor: '#ffffff',
      dashes: raw,
    })
    for (const values of [raw, [9], [0, 5, 0, 9], [4, 7, 3], []]) {
      applyOperation(d, { op: 'editShape', id, dashes: values })
      const bytes = saveDocument(d)
      verifySaved(d, bytes)
      const reopened = openDocument(bytes)
      const v = shapeInfo(reopened, reopened.layers.at(-1))
      assert.deepEqual(v.dashes, values)
      if (values.length) assert.deepEqual(v.dashPreview, dashAppearance(values))
      else assert.equal(v.dashPreview, undefined)
    }
    assert.deepEqual(raw, [3, 8, 0, 9])
  }
})
