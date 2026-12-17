import test from 'node:test'
import assert from 'node:assert/strict'
import { gradientTable, gradientPixels } from '../core/fills.js'

// Independent 16-bit samples from native Photoshop gradient fills over
// transparent pixels (the PSD merged RGB channels have a white matte).
test('seeded RGB, HSB and Lab noise matches native fills, ranges and four-channel restriction', () => {
  const cases = [
    [9052369, 0.5, 0, 0, [25242, 17853, 32768, 32768]],
    [9052369, 0.5, 0, 374, [30849, 23289, 14842, 32768]],
    [9052369, 0.5, 5, 42, [21975, 17359, 22384, 32768]],
    [9052369, 0.5, 6, 0, [23690, 20941, 30496, 24747]],
    [9052369, 0.5, 7, 244, [28711, 27919, 25039, 17885]],
    [9052369, 0.5, 8, 42, [32768, 20716, 28718, 32768]],
    [9052369, 0.5, 13, 128, [15995, 7018, 19893, 32768]],
    [9052369, 0.5, 23, 323, [31538, 26047, 29106, 9755]],
    [7316413, 0.375, 5, 6, [5427, 16231, 16818, 32768]],
    [7316413, 0.375, 13, 291, [15691, 20790, 6544, 32768]],
    [7316413, 0.375, 17, 288, [9935, 0, 466, 32768]],
    [-1787349939, 0.25, 0, 466, [17887, 16985, 25739, 32768]],
    [-1787349939, 0.25, 20, 238, [3411, 0, 53, 32768]],
    [159, 0.75, 14, 38, [12344, 28319, 26862, 25056]],
    [159, 0.75, 21, 78, [5718, 1040, 11730, 32768]],
    [29867711, 1, 2, 368, [7840, 32768, 6799, 25969]],
    [-2147483648, 0.5, 2, 73, [5702, 0, 2515, 32768]],
    [747, 0.75, 6, 505, [31900, 32097, 32147, 1259]],
    [747, 0.75, 12, 77, [4524, 4620, 2897, 32768]],
  ]
  for (const [randomSeed, roughness, flags, x, expected] of cases) {
    const colorModel = ['rgb', 'hsb', 'lab'][flags >> 3]
    const g = {
      type: 'noise', colorModel, randomSeed, roughness, style: 'linear',
      min: flags & 1 ? [0.15, 0.27, 0.33, 0.2] : undefined,
      max: flags & 1 ? [0.82, 0.91, 0.72, 0.8] : undefined,
      addTransparency: !!(flags & 2),
      restrictColors: !!(flags & 4),
    }
    const sample = gradientPixels(g, { x, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 512, h: 7 }, { depth: 16 })
    for (let k = 0; k < 4; k++) {
      const v = (k === 3 ? sample[k] : 1 - (1 - sample[k]) * sample[3]) * 32768
      assert.ok(Math.abs(v - expected[k]) < 40, [colorModel, randomSeed, flags, x, k, v, expected[k]].join(' '))
    }
  }
})
test('noise fills and map records accept both signed and unsigned four-byte seeds', () => {
  const data = { type: 'noise', randomSeed: -1787349939, roughness: 0.5, addTransparency: true }
  const ramp = gradientTable(data)
  assert.deepEqual(ramp, gradientTable({
    ...data, type: 'gradient map', gradientType: 'noise', randomSeed: data.randomSeed >>> 0,
  }))
  const zero = gradientTable({ ...data, randomSeed: 0, roughness: 0 })
  for (let i = 0; i < zero.length; i += 4) {
    assert.equal(zero[i], zero[i + 1])
    assert.equal(zero[i], zero[i + 2])
    assert.equal(zero[i], zero[i + 3])
  }
  assert.ok(Math.abs(zero[0] - 0.5) < 0.0001)
  assert.ok(Math.abs(zero[16 * 4] - 17064 / 32768) < 0.0001)
})
