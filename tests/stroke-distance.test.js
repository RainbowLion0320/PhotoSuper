import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { strokeCoverage } from '../core/style-distance.js'
import { strokes } from './stroke-distance.js'
import { saveDocument, openDocument, renderDocument } from '../core/document.js'
import { originalPlane } from '../core/channels.js'
import { scanPSD } from '../core/preserve.js'
import { compareCanvases } from '../core/difference.js'

test('byte stroke edges survive all sizes and multiple aligned frames', () => {
  const digest = createHash('sha256')
  let count = 0
  for (const [{ file }, doc] of strokes()) {
    const bytes = saveDocument(doc)
    const scan = scanPSD(bytes)
    digest.update(file)
    for (let k = 0; k < scan.channels; k++) digest.update(originalPlane(bytes, scan, k))
    const copy = openDocument(bytes)
    const canvas = renderDocument({ ...copy, recompose: true })
    assert.equal(compareCanvases(copy.composite, canvas).max, 0, file)
    count++
  }
  assert.equal(count, 112)
  // Independent Photoshop 27.4 saves, see check-stroke-distance.py.
  assert.equal(digest.digest('hex'), '7235b79c16fd55979e62c331867fa624d087d29f06dc17287086a9ab968de522')
})

test('an older percentage ramp preserves inward edge ties without changing modern masks', () => {
  const masked = (a, grid) => {
    const row = Float32Array.of(0, a / 255, 1, 1, 1, 1)
    const interior = strokeCoverage(row, row.length, 1, -2, false, undefined, grid)
    return Math.round(255 * (1 - interior[3]))
  }
  // Straight runs sampled independently on the top and left of an
  // unmodified Photoshop 2020 mask, including adjacent unchanged ties.
  for (const [value, expected] of [
    [18, 238],
    [36, 219],
    [42, 213],
    [87, 168],
    [102, 154],
  ]) {
    assert.equal(masked(value, 'percent'), expected)
    assert.equal(masked(value, false), 255 - value)
  }
  for (let value = 0; value < 256; value++)
    assert.ok(Math.abs(masked(value, 'percent') - masked(value, false)) <= 1)
})
