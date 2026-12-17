import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import { featherKernel, featherReach } from '../core/mask-feather.js'
import { maskPlane, boxFor } from '../core/planes.js'
import { surface } from '../core/document.js'

// Central samples of a 32-bit white step on black, measured after
// Photoshop reopened the synthetic fixture in tests/feather-fixture.js.
test('feather coverage has the calibrated narrow and broad responses', () => {
  const mask = surface(80, 80)
  const ctx = mask.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, 80, 80)
  for (const [radius, center] of [
    [0.1, 1],
    [0.2, 238 / 256],
    [0.5, 146 / 256],
    [1, 96 / 256],
    [1.5, 72 / 256],
    [2, 58 / 256],
    [2.25, 25 / 135],
    [2.5, 37 / 225],
    [3, 67 / 525],
    [4, 375 / 3969],
  ]) {
    const m = { canvas: mask, left: 40, top: 0, defaultColor: 0, userMaskFeather: radius }
    const samples = maskPlane({ mask: m }, boxFor(39, 40, 2, 1))
    assert.ok(Math.abs(samples[0] + samples[1] - 1) < 1e-6)
    assert.ok(Math.abs(samples[1] - samples[0] - center) < 1e-6, radius + ' ' + samples)
  }
  assert.deepEqual(featherKernel(3.4).widths, [3, 3, 2, 1])
  assert.equal(featherReach(8), 25)
  assert.equal(featherReach(10), 32)
  assert.equal(featherReach(Infinity), 0)
})
test('feathered pixel masks repeat the document edge and have no seam across tiled reads', () => {
  const canvas = surface(86, 98)
  const g = canvas.getContext('2d')
  g.fillStyle = 'white'
  g.fillRect(0, 0, 86, 98)
  for (const radius of [0.5, 1.25, 2, 2.25, 3.4, 8, 22, 55]) {
    const layer = {
      mask: { canvas, left: 44, top: -3, userMaskFeather: radius, defaultColor: 0 },
      maskDomain: { width: 124, height: 92 },
    }
    const all = maskPlane(layer, boxFor(0, 0, 124, 92))
    const right = maskPlane(layer, boxFor(49, 0, 75, 92))
    for (let y = 0; y < 92; y++)
      for (let x = 0; x < 75; x++) assert.ok(Math.abs(all[y * 124 + x + 49] - right[y * 75 + x]) < 1e-6)
    if (radius < 20) assert.equal(right[74], 1)
    assert.equal(right[74], right[right.length - 1])
  }
})
