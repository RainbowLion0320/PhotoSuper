import test from 'node:test'
import assert from 'node:assert/strict'
import { vibrance } from '../core/color-adjust.js'
import { profileOf } from '../core/color-profile.js'

test('Vibrance observes the document transfer curve in shadows and highlights', () => {
  const settings = { vibrance: -6, saturation: 2 }
  for (const [name, black, red] of [
    ['srgb', 1, 216], ['adobe-rgb', 5, 216], ['dci-p3', 6, 216],
    ['display-p3', 1, 216], ['linear-srgb', 0, 217], ['prophoto-rgb', 2, 216],
  ]) {
    const transform = vibrance(settings, 8, { profile: profileOf(name) })
    const out = []
    transform(out, 16 / 255, 0, 0)
    assert.deepEqual(out.map((x) => Math.round(x * 255)), [16, black, black], name)
    transform(out, 216 / 255, 112 / 255, 112 / 255)
    assert.deepEqual(out.map((x) => Math.round(x * 255)), [red, 116, 116], name)
  }
})

// Original RGB words and the host's recomposed 16-bit merge. Includes
// both sides of the hue wrap, the skin transition and near-black colors.
test('Vibrance follows Photoshop in shadows, skin tones and saturated colors', () => {
  const pairs = [
    [100, 0, [22884, 21391, 20532], [23600, 21276, 19880]],
    [100, 0, [35199, 27760, 34211], [36451, 21776, 34735]],
    [100, 0, [60584, 65535, 38261], [59461, 65535, 27892]],
    [100, 0, [6219, 6544, 5142], [6260, 6658, 4910]],
    [50, 0, [22884, 17806, 19226], [23240, 17318, 19006]],
    [50, 0, [35199, 31569, 22884], [35751, 31554, 20952]],
    [-100, 0, [22884, 18532, 12435], [18696, 17172, 15476]],
    [-100, 0, [5142, 6544, 5762], [6016, 6066, 6036]],
    [50, 25, [38261, 39774, 48192], [35741, 38257, 51077]],
  ]
  for (const [v, s, from, to] of pairs) {
    const result = []
    vibrance({ vibrance: v, saturation: s }, 16)(result, ...from.map((x) => x / 65535))
    for (let c = 0; c < 3; c++)
      assert.ok(Math.abs(result[c] * 65535 - to[c]) < 5, JSON.stringify({ from, to, v, s, result }))
  }
})
test('Vibrance keeps grays neutral and does not clip neutral HDR values', () => {
  for (const depth of [8, 16, 32])
    for (const v of [-100, -10, 0, 50, 100]) {
      const run = vibrance({ vibrance: v, saturation: 42 }, depth)
      for (let value of [0, 0.002, 0.04045, 0.3, 1, ...(depth === 32 ? [-0.07, 1.7] : [])]) {
        const result = []
        run(result, value, value, value)
        assert.equal(result.length, 3)
        assert.ok(result.every((q) => Math.abs(q - value) < 1e-7))
      }
    }
})
