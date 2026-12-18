import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { deviceCards } from './device-cards.js'
import { gradientTable } from '../core/fills.js'
import { redrawDigest } from './gradient-redraw.js'

// The integration run also saves, reads back and redraws all 414 effects.
// Recreate the same raw PSD planes directly for the fast unit test to
// avoid stacking 69 full-canvas style buffers on every test run.
function gradientDigest() {
  const digest = createHash('sha256')
  for (const [name, doc] of deviceCards()) {
    const { depth, width, height } = doc
    const planes = Buffer.alloc(3 * width * height * (depth / 8))
    for (let j = 1; j < doc.layers.length; j++) {
      const effect = doc.layers[j].effects.gradientOverlay[0]
      const table = gradientTable(effect.gradient, effect.interpolationMethod, doc, true)
      for (let k = 0; k < 3; k++) {
        const start = (k * height + (j - 1) * 4) * width
        for (let x = 0; x < width; x++) {
          const value = table[4 * x + k]
          if (depth === 32) planes.writeFloatBE(value, (start + x) * 4)
          else if (depth === 16) planes.writeUInt16BE(Math.round(value * 65535), (start + x) * 2)
          else planes[start + x] = Math.round(value * 255)
        }
        const from = start * depth / 8, size = width * depth / 8
        for (let y = 1; y < 4; y++) planes.copy(planes, from + y * size, from, from + size)
      }
    }
    digest.update(name).update(planes)
  }
  return digest.digest('hex')
}

test('linear and perceptual gradient overlays at all three depths reproduce the raw test planes', () => {
  // tests/check-device-cards.py compares the same planes and metadata
  // after a Photoshop resave and measures remaining numeric errors.
  const expected = 'c802fdb9ebf77c1f952a5de037f785688032511a720cc63423926cbf8e4aedeb'
  assert.equal(gradientDigest(), expected)
  if (process.env.PHOTOSUPER_FULL_GRADIENTS === '1') assert.equal(redrawDigest(deviceCards()), expected)
})
