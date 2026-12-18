import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cornerCoverage, splitDitheredEdge, insetUnchanged, resolveOuterEdge } from '../core/outline-paint.js'

const paint = { ink: [0, 1, 0], border: [0, 0, 1] }

function neighborhood(a, b, dx = 1, dy = 1) {
  const data = new Uint8ClampedArray(36)
  data.set([0, 0, 255, a], (4 + dx) * 4)
  data.set([0, 0, 255, b], (4 + 3 * dy) * 4)
  return { width: 3, height: 3, data }
}

test('line cuts recover the missing corner from opaque border colors in any orientation', () => {
  // Numerically integrate the same line in three unit squares. The
  // reconstruction only sees two rounded input bytes.
  for (const slope of [0.45, 0.625, 0.8, 1]) {
    for (const d of [0.06, 0.12, 0.2, 0.3, 0.35]) {
      const area = (x, y) => {
        let sum = 0
        for (let j = 0; j < 1024; j++) {
          const end = 1 + slope - d - slope * (y + (j + 0.5) / 1024)
          sum += Math.min(1, Math.max(0, end - x))
        }
        return Math.round(255 * sum / 1024)
      }
      for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
        const image = neighborhood(area(1, 0), area(0, 1), dx, dy)
        const result = cornerCoverage(image, 1, 1, paint.border)
        assert.ok(Math.abs(result - area(0, 0)) <= 1, [dx, dy, slope, d, result].join(','))
      }
    }
  }
  const bad = neighborhood(70, 80)
  bad.data[35] = 1
  assert.equal(cornerCoverage(bad, 1, 1, paint.border), undefined)
  bad.data[35] = 0
  bad.data[20] = 1
  assert.equal(cornerCoverage(bad, 1, 1, paint.border), undefined)
  assert.equal(cornerCoverage(neighborhood(70, 80), 0, 1, paint.border), undefined)
})

const pixel = (color, alpha) => Float32Array.of(0, color / 255, (255 - color) / 255, alpha / 255)

test('independent opacity phases keep the stroke and fill separate at a thin diagonal', () => {
  const src = pixel(7, 236)
  assert.equal(splitDitheredEdge(src, 0, paint, 21, 89, 90), true)
  assert.deepEqual(src, pixel(8, 236))
  const changed = pixel(9, 236)
  assert.equal(splitDitheredEdge(changed, 0, paint, 21, 89, 90), false)
  assert.deepEqual(changed, pixel(9, 236))
  const smooth = pixel(5, 236)
  const shape = cornerCoverage(neighborhood(45, 78), 1, 1, paint.border)
  assert.equal(splitDitheredEdge(smooth, 0, paint, 10, 125, 124, shape), true)
  assert.deepEqual(smooth, pixel(5, 237))
  const inset = pixel(18, 237)
  const cut = cornerCoverage(neighborhood(70, 146), 1, 1, paint.border)
  assert.equal(insetUnchanged(inset, 0, paint, 220, 127, 128, cut), true)
  assert.equal(insetUnchanged(inset, 0, paint, 220, 127, 128, 255), false)
  assert.equal(insetUnchanged(pixel(19, 237), 0, paint, 220, 127, 128, cut), false)
})

test('when two possible opacity levels give conflicting answers the cached pixel survives', () => {
  const sample = pixel(18, 127)
  resolveOuterEdge(sample, 0, paint.ink, paint.border, 137, 16, 17)
  assert.deepEqual(sample, pixel(18, 127))
})
