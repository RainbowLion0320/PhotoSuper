import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { makeColorTransform, processTransform } from '../core/tone.js'
import { createDocument, applyOperation, saveDocument, openDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { inkCard } from './ink-fixture.js'

// Byte reference points from adjustment-ranges.js after a Photoshop 27.4 save.
function paint(transform, inputs) {
  const out = []
  transform(out, ...inputs.map((v) => v / 255))
  return out.map((v) => Math.round(v * 255))
}
function hue(settings, depth = 8) {
  return makeColorTransform({ type: 'hue/saturation', ...settings }, { mode: 'RGB', depth })
}
const selective = { type: 'selective color', mode: 'relative' }
test('overlapping hue ranges can reverse an earlier saturation or lightness limit', () => {
  for (const [control, a, b, c, solid, edge] of [
    ['lightness', 90, 79, -34, [85, 128, 85], [119, 168, 111]],
    ['lightness', -89, -90, 51, [0, 65, 0], [12, 86, 0]],
    ['saturation', -95, -82, 29, [38, 89, 38], [59, 117, 50]],
  ]) {
    const change = hue({
      reds: { a: 72, b: 105, c: 141, d: 185, [control]: a },
      yellows: { a: 50, b: 93, c: 136, d: 162, [control]: b },
      greens: { a: 28, b: 78, c: 130, d: 208, [control]: c },
    })
    assert.deepEqual(paint(change, [0, 128, 0]), solid)
    assert.deepEqual(paint(change, [23, 168, 0]), edge)
  }
})

test('Red wraps across 0 degrees with separate rising and falling interpolation', () => {
  const change = hue({ reds: { hue: 180 } })
  assert.deepEqual(paint(change, [255, 1, 128]), [255, 232, 1])
  assert.deepEqual(paint(change, [200, 121, 104]), [104, 183, 200])
  assert.deepEqual(paint(change, [255, 128, 0]), [0, 255, 0])
  const hard = hue({ reds: { a: 330, b: 330, c: 23, d: 23, hue: -80 } })
  assert.deepEqual(paint(hard, [200, 121, 104]), [185, 104, 200])
  assert.deepEqual(paint(hard, [255, 1, 128]), [255, 1, 128])
})

test('Colorize maps a circular hue to a sector and handles the middle of the gray ramp', () => {
  const f = hue({ colorize: true, colorization: { hue: 271, saturation: 100 } })
  for (const y of [127, 128]) assert.deepEqual(paint(f, [y, y, y]), [126, 0, 255])
  assert.deepEqual(
    paint(
      hue({ colorize: true, colorization: { hue: 273, saturation: 31, lightness: 15 } }),
      [200, 121, 104],
    ),
    [169, 140, 194],
  )
})

test('Relative selective color scales the ink of each RGB component, including a combined black slider', () => {
  const change = makeColorTransform(
    { ...selective, reds: { c: -55, k: 32 }, neutrals: { m: -52, k: -34 }, blues: { m: -56, k: 60 } },
    { mode: 'RGB', depth: 8 },
  )
  assert.deepEqual(paint(change, [200, 121, 104]), [219, 164, 121])
  assert.deepEqual(paint(change, [128, 128, 128]), [171, 214, 171])
  assert.deepEqual(paint(change, [0, 0, 255]), [0, 76, 255])
})

test('CMYK adjustments act on original plates, independent of monitor and proof profiles', () => {
  const plate = (settings, depth = 8) =>
    processTransform({ ...selective, mode: 'absolute', ...settings }, { depth, mode: 'CMYK' }, null)
  const sample = [144, 0, 0, 128]
  assert.deepEqual(paint(plate({ reds: { c: 50 } }), sample), [108, 0, 0, 128])
  assert.deepEqual(paint(plate({ reds: { k: 45 } }), sample), [144, 0, 0, 96])
  assert.deepEqual(paint(plate({ mode: 'relative', reds: { c: 50 } }), sample), [128, 0, 0, 128])
  const input = [0.224123456, 0.46983, 0.125611, 0.56333],
    out = []
  plate({ neutrals: { c: 34 } }, 16)(out, ...input)
  assert.notEqual(out[0], input[0])
  assert.deepEqual(out.slice(1), input.slice(1))
  const colorize = processTransform(
    { type: 'hue/saturation', colorize: true, colorization: { hue: 32, saturation: 56, lightness: 15 } },
    { depth: 8, mode: 'CMYK' },
    null,
  )
  assert.deepEqual(paint(colorize, sample), [255, 168, 74, 108])
})
test('32-bit selective color uses a continuous highlight scale and allows values beyond display white', () => {
  const change = makeColorTransform(
    { ...selective, mode: 'absolute', neutrals: { k: -55, c: 32 }, blues: { y: 35, k: -41 } },
    { depth: 32, mode: 'RGB' },
  )
  const out = []
  change(out, 1, 1, 1)
  for (const [i, value] of [9.446656, 15.999953, 15.999953].entries())
    assert.ok(Math.abs(out[i] - value) < 0.0001)
  const neutral = makeColorTransform(selective, { depth: 32, mode: 'RGB' })
  neutral(out, 0.25, 1, 6)
  out.forEach((v, i) => assert.ok(Math.abs(v - [0.25, 1, 6][i]) < 1e-6))
})
test('An ink edit remains an editable adjustment in PSD, PSB and another edit', () => {
  for (const d of [createDocument(8, 4, '#6d4d26'), inkCard('CMYK', 16, true, 10, 6)]) {
    const id = applyOperation(d, {
      op: 'adjustment',
      kind: selective.type,
      settings: { 'reds.c': 21, 'reds.k': 32, mode: 'absolute' },
    })
    const reopened = verifySaved(d, saveDocument(d))
    applyOperation(reopened, {
      op: 'editAdjustment',
      kind: selective.type,
      id,
      settings: { mode: 'relative', 'reds.c': -55 },
    })
    const other = openDocument(saveDocument(reopened, { psb: !d.psb }))
    const a = other.layers.at(-1).adjustment
    assert.equal(a.mode, 'relative')
    assert.equal(a.reds.c, -55)
    assert.equal(a.reds.k, 32)
  }
})
