import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { typeCard, typeProfiles } from './type-light.js'
import { openDocument, saveDocument } from '../core/document.js'
import { renderTile } from '../core/compositor.js'
import { nativeData } from '../core/precision.js'
import { profileOf, profileTags } from '../core/color-profile.js'
import { nativeTypeLight } from '../core/type-light.js'

test('random straight type samples survive PSD save, reopen and a fresh layer redraw at native depth', () => {
  const hash = createHash('sha256')
  let index = 1
  for (const profile of typeProfiles)
    for (const depth of [16, 8]) {
      const file = profile + '-' + depth + '-random.psd'
      const doc = typeCard(profile, depth, true, 51904 + index)
      index += 2
      const reopened = openDocument(saveDocument(doc))
      const saved = depth === 16
        ? nativeData(reopened.composite).data
        : reopened.composite.getContext('2d').getImageData(0, 0, 256, 256).data
      const paint = renderTile(reopened, { x: 0, y: 0, w: 256, h: 256 })
      const planes = Buffer.alloc(65536 * 3 * (depth / 8))
      for (let i = 0; i < 65536; i++) {
        for (let k = 0; k < 3; k++) {
          const position = 4 * i + k
          const j = 65536 * k + i
          if (depth === 16) {
            const word = (saved[position] + 1) >> 1
            assert.equal((Math.round(paint[position] * 65535) + 1) >> 1, word, file)
            planes.writeUInt16BE(word, 2 * j)
          } else {
            assert.equal(Math.round(paint[position] * 255), saved[position], file)
            planes[j] = saved[position]
          }
        }
      }
      hash.update(file).update(planes)
    }
  // Photoshop 27.4, tests/check-type-light.py, 3,932,160 independent
  // samples. No random sample contributes to the neutral transfer.
  assert.equal(hash.digest('hex'), 'bc365eae066f6728d2f22ab5ea02587108b1867665c88ee5ff493f62568c7baf')
})

test('type calibration requires the exact transfer tag, including in a custom RGB space', () => {
  const tag = (name) => profileTags(profileOf(name).bytes).get('rTRC')
  const adobe = tag('adobe-rgb').slice()
  assert.equal(nativeTypeLight(adobe, 8), nativeTypeLight(tag('wide-gamut'), 8))
  assert.notEqual(nativeTypeLight(adobe, 16), nativeTypeLight(adobe, 8))
  adobe[13] ^= 1
  assert.equal(nativeTypeLight(adobe, 8), undefined)
})
