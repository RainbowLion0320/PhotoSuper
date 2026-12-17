import test from 'node:test'
import assert from 'node:assert/strict'
import { makeColorTransform, processTransform } from '../core/tone.js'
import { editedAdjustment, readSettings } from '../core/adjustment-edit.js'

const kind = 'color balance'
const band = (cyanRed, magentaGreen, yellowBlue) => ({ cyanRed, magentaGreen, yellowBlue })
const adjustment = (shadows, midtones, highlights, preserveLuminosity = true) => ({
  type: kind,
  shadows,
  midtones,
  highlights,
  preserveLuminosity,
})
function apply(f, ...x) {
  const out = []
  f(out, ...x)
  return out
}
function integer(f, depth, ...channels) {
  const max = depth === 8 ? 255 : 32768
  const sample = (v) => Math.round((v * (depth === 8 ? 255 : 65535)) / max) / (depth === 8 ? 255 : 65535)
  return apply(f, ...channels.map(sample)).map((x) => Math.round(x * max))
}
test('Lab color balance uses separate a and b curves with overlapping lightness masks', () => {
  const a = adjustment(band(-13, 53, -71), band(88, 27, 15), band(5, -37, 98))
  const c = processTransform(a, { mode: 'Lab', depth: 8 })
  for (const [l, x, y] of [
    [33, 158, 82],
    [76, 153, 96],
    [85, 143, 121],
    [127, 144, 137],
    [163, 133, 144],
    [169, 122, 154],
    [176, 111, 168],
    [210, 104, 180],
  ]) {
    assert.deepEqual(integer(c, 8, l, 128, 128), [l, x, y, 255])
  }
  const h = processTransform({ ...a, preserveLuminosity: false }, { mode: 'Lab', depth: 16 })
  for (const [l, x, y] of [
    [6351, 20249, 10519],
    [10920, 18393, 15498],
    [16384, 18478, 17549],
    [21848, 15382, 19995],
    [23413, 13567, 22545],
    [31425, 13320, 23049],
  ]) {
    assert.deepEqual(integer(h, 16, l, 16384, 16384), [l, x, y, 32768])
  }
  const unchanged = processTransform(adjustment(band(25, 0, 0), band(-79, 0, 0), band(90, 0, 0)), {
    mode: 'Lab',
    depth: 16,
  })
  assert.deepEqual(apply(unchanged, 0.31, 0.934, 0.073), [0.31, 0.934, 0.073, 1])
})
test('RGB and inverted CMYK plates quantize endpoints before the gamma table and do not move K', () => {
  const a = adjustment(band(51, -42, 5), band(27, -15, -12), band(-9, 68, -27))
  const rgb = makeColorTransform(a, { mode: 'RGB', depth: 8 })
  assert.deepEqual(integer(rgb, 8, 33, 127, 210), [47, 115, 193])
  const press = processTransform(a, { mode: 'CMYK', depth: 16 })
  assert.deepEqual(integer(press, 16, 6351, 13644, 31425, 23123), [8480, 4942, 30912, 23123])
  const crossed = adjustment(band(100, -100, -79), band(-100, 100, 93), band(-100, -68, 100))
  const step = makeColorTransform(crossed, { mode: 'RGB', depth: 16 })
  for (let i = 0; i <= 8; i++) assert.equal(integer(step, 16, 0, 0, 7056 + i)[2], 4096 * i)
  const all = band(100, 100, 100)
  const toe = makeColorTransform(adjustment(all, all, all, false), { mode: 'RGB', depth: 16 })
  assert.equal(integer(toe, 16, 704, 0, 0)[0], 13347)
})
test('HDR extrapolates the edge slopes and passes through neutral channels outside black and white', () => {
  const doc = { mode: 'RGB', depth: 32 }
  const f = makeColorTransform(adjustment(null, band(100, -100, 0), null, false), doc)
  assert.deepEqual(apply(f, -0.25, 1.5, 3), [-1, 2, 3])
  assert.deepEqual(apply(f, 1.5, -0.25, -0.5), [1.25, 0, -0.5])
  const plain = makeColorTransform(adjustment(), doc)
  assert.deepEqual(apply(plain, -0.1, 1.35, 2.8), [-0.1, 1.35, 2.8])
})
test('editing a visible Lab axis preserves inactive balance fields and validates whole signed steps', () => {
  const old = adjustment(band(-70, 9, -3), band(7, 2, 0), band(-20, 84, 23), false)
  const s = readSettings(old, 'Lab')
  const patch = { 'midtones.magentaGreen': 17 }
  assert.deepEqual(readSettings(editedAdjustment(old, { kind, settings: patch }, 'Lab'), 'Lab'), {
    ...s,
    ...patch,
  })
  for (const x of [101, -101, 1.3, NaN])
    assert.throws(() => editedAdjustment(old, { kind, settings: { 'shadows.yellowBlue': x } }, 'Lab'))
})
