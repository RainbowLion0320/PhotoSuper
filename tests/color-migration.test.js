import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import { makeBlend, integerLum, restoreLuminosity } from '../core/blend.js'
import { photoFilter } from '../core/color-adjust.js'
import { createDocument, applyOperation, renderDocument } from '../core/document.js'
import { renderRegion } from '../core/compositor.js'
import { colorView } from '../core/precision.js'

function ramps(x, y) {
  return [
    x,
    y,
    (x * 3 + y * 5 + 251) % 256,
    (x * 73 + y * 47 + 97) % 256,
    (x * 13 + 91 * y + 83) % 256,
    (119 * x + 7 * y + 9) % 256,
  ].map((v) => v / 255)
}
test('integer blend modes quantize chroma before shifting brightness', () => {
  for (const [mode, expected] of [
    ['hue', [11, 165, 71]],
    ['color', [43, 145, 83]],
    ['saturation', [81, 107, 183]],
    ['luminosity', [143, 171, 255]],
  ]) {
    const blend = makeBlend(mode, 1, true, 8)
    assert.deepEqual(
      blend([], ...ramps(68, 107)).map((v) => Math.round(v * 255)),
      expected,
    )
  }
  for (const [mode, expected] of [
    ['saturation', [20944, 27584, 47157]],
    ['hue', [2684, 42261, 18204]],
  ]) {
    const blend = makeBlend(mode, 1, true, 16)
    assert.deepEqual(
      blend([], ...ramps(68, 107)).map((v) => Math.round(v * 65535)),
      expected,
    )
  }
  const restored = restoreLuminosity([], 57 / 255, 0, 226 / 255, integerLum(0, 0, 1, 255), 255)
  assert.deepEqual(
    restored.map((v) => Math.round(v * 255)),
    [38, 1, 151],
  )
})
test('HDR component blending retains highlights, negative filter results and float color ties', () => {
  const a = ramps(68, 107)
  const light = makeBlend('luminosity', 1, true, 32)([], ...a)
  assert.ok(Math.abs(light[2] - 1.116196) < 1e-5)
  const filter = { color: { l: 0.7, a: -0.8, b: -0.5 }, density: 0.6, preserveLuminosity: true }
  const p = []
  photoFilter(filter, 32)(p, ...a)
  assert.ok(Math.abs(p[0] + 0.3746538) < 1e-5 && Math.abs(p[2] - 1.549693) < 1e-5)
  photoFilter(filter, 8)(p, ...a)
  assert.deepEqual(
    p.map((v) => Math.round(v * 255)),
    [25, 124, 255],
  )
  const compare = makeBlend('darker color', 1, true, 32)
  for (const [values, keep] of [
    [[75, 85, 133, 95, 89, 57], 0],
    [[57, 158, 188, 164, 98, 218], 3],
  ]) {
    const vec = values.map((v) => Math.fround(v / 255))
    assert.deepEqual(compare([], ...vec), vec.slice(keep, keep + 3))
  }
})
test('16-bit displays use the entire word including alpha without changing the stored samples', () => {
  const data = Uint16Array.of(239, 514, 65290, 65535, 65535, 65535, 65535, 249)
  const before = data.slice()
  const canvas = colorView({ width: 2, height: 1, data })
  const row = canvas.getContext('2d').getImageData(0, 0, 2, 1).data
  assert.deepEqual([...row], [1, 2, 254, 255, 255, 255, 255, 1])
  assert.deepEqual(data, before)
})
test('translucent stacked layers match a tile and Adobe byte composites', () => {
  for (const [mode, expected] of [
    ['normal', [194, 26, 35, 168]],
    ['hue', [173, 27, 41, 168]],
    ['color', [188, 21, 36, 168]],
    ['luminosity', [137, 46, 80, 168]],
    ['hard mix', [132, 20, 41, 168]],
  ]) {
    const d = createDocument(2, 2)
    for (const [i, color] of ['#0000ff', '#00ff00', '#ff0000'].entries()) {
      const id = applyOperation(d, { op: 'rect', x: 0, y: 0, width: 2, height: 2, color })
      const ctx = d.layers.at(-1).canvas.getContext('2d')
      const p = ctx.getImageData(0, 0, 2, 2)
      p.data[3] = [107, 68, 255][i]
      ctx.putImageData(p, 0, 0)
      applyOperation(d, { op: 'set', id, opacity: 128 / 255, blendMode: i ? mode : 'normal' })
    }
    for (const canvas of [renderDocument(d), renderRegion(d, { x: 0, y: 0, width: 1, height: 1 })]) {
      assert.deepEqual([...canvas.getContext('2d').getImageData(0, 0, 1, 1).data], expected, mode)
    }
  }
})
