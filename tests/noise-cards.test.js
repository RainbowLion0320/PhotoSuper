import { test } from 'node:test'
import assert from 'node:assert/strict'
import { noiseCards } from './noise-cards.js'
import { redrawDigest } from './gradient-redraw.js'

test('noise paints survive independent redraw of every ramp step at all RGB depths', () => {
  // tests/check-noise-cards.py checks the same digest and compares
  // the planes against an independent Photoshop save.
  assert.equal(redrawDigest(noiseCards()), '8624e17e28c0d7598686cc9a3213a56e3c9b4c8f822f9ee78f29bef22bb5052b')
})
