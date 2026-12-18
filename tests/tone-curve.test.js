import test from 'node:test'
import assert from 'node:assert/strict'
import { makeColorTransform, processTransform } from '../core/tone.js'
import { processCodec } from '../core/process-pixels.js'
import { profileOf } from '../core/color-profile.js'
import { editedAdjustment, readSettings } from '../core/adjustment-edit.js'

const values = (f, ...channels) => {
  const p = []
  f(p, ...channels)
  assert.ok(p.every(Number.isFinite))
  return p
}
function rgb(a, depth = 8) {
  return makeColorTransform(a, { mode: 'RGB', depth })
}
test('Levels uses a direct linear scale at unit gamma and a smooth toe with lifted midtones', () => {
  const lift = rgb({ type: 'levels', channels: [{ midtoneInput: 2 }] })
  const result = values(lift, 0, 1 / 255, 1)
  assert.deepEqual(
    result.map((v) => Math.round(v * 255)),
    [0, 4, 255],
  )
  const steps = rgb({
    type: 'levels',
    channels: [{ shadowInput: 12, highlightInput: 230, shadowOutput: 80, highlightOutput: 195 }],
  })
  for (let i = 0; i <= 255; i++) {
    // Photoshop 27.4, row 5 of the mixed ramp. Separate rounding
    // incorrectly maps 13 to 80, among 20 shifted values.
    const ref = Math.round(80 + 115 * Math.max(0, Math.min(1, (i - 12) / 218)))
    assert.equal(Math.round(values(steps, i / 255, 0, 0)[0] * 255), ref)
  }
  const over = rgb({ type: 'levels', channels: [{ midtoneInput: 2 }] }, 32)
  assert.deepEqual(values(over, 4, -0.25, 9), [2, -0.5, 3])
})
test('Identity curves and levels in a high depth image never quantize untouched planes', () => {
  for (const depth of [16, 32]) {
    const q = depth === 32 ? [-0.25, 1.7, 8.75] : [1 / 65535, 921 / 65535, 42067 / 65535]
    for (const a of [
      {
        type: 'curves',
        channels: [
          [
            { input: 0, output: 0 },
            { input: 255, output: 255 },
          ],
        ],
      },
      { type: 'levels', channels: [{ midtoneInput: 1 }] },
    ])
      assert.deepEqual(values(rgb(a, depth), ...q), q)
  }
  const p = rgb({ type: 'posterize', levels: 3 }, 16)
  assert.deepEqual(values(p, 0, 0.5, 1), [0, 0.5, 1])
})
test('Brightness uses an invertible lift and modern mode preserves both endpoints', () => {
  for (const value of [1, 30, 87, 110, 147, 150]) {
    const f = rgb({ type: 'brightness/contrast', brightness: value }, 16)
    const g = rgb({ type: 'brightness/contrast', brightness: -value }, 16)
    let previous = 0
    for (let i = 0; i <= 128; i++) {
      const v = i / 128
      const [x, black, white] = values(f, v, 0, 1)
      assert.ok(x >= previous && x <= 1)
      assert.equal(black, 0)
      assert.equal(white, 1)
      if (v <= 0.9) assert.ok(Math.abs(v - values(g, x, 0, 1)[0]) < 0.001)
      previous = x
    }
  }
})
test('Balance, vibrance and the D50 photo filter preserve neutral settings', () => {
  const q = [0.73, 0.15, 0.37]
  for (const a of [
    { type: 'vibrance' },
    { type: 'photo filter', color: '#ffffff', density: 0.75 },
    { type: 'color balance', preserveLuminosity: true },
  ]) {
    for (const [i, x] of values(rgb(a), ...q).entries()) assert.ok(Math.abs(x - q[i]) < 1e-5)
  }
  const bal = rgb({ type: 'color balance', midtones: { cyanRed: 50 } })
  const [r, g, b] = values(bal, 128 / 255, 0.5, 0.5)
  assert.ok(Math.abs(r * 255 - 156) < 1)
  assert.equal(g, 0.5)
  assert.equal(b, 0.5)
  const v = rgb({ type: 'vibrance', vibrance: 75, saturation: 10 })
  assert.ok(values(v, 0.34, 0.34, 0.34).every((n) => Math.abs(n - 0.34) < 1e-8))
  const res = values(v, ...q)
  assert.ok(res[0] - res[1] > q[0] - q[1])
})
test('Lab lightness, neutral threshold, hue rotation and independent curves use native channels 1..3', () => {
  for (const depth of [8, 16]) {
    const doc = { mode: 'Lab', depth }
    const codec = processCodec(doc),
      n = codec.neutral
    const run = (a, L = 0.4, x = n + 0.1, y = n) => values(processTransform(a, doc, codec), L, x, y, 1)
    assert.deepEqual(run({ type: 'threshold', level: 128 }), [0, n, n, 1])
    assert.deepEqual(run({ type: 'threshold', level: 128 }, 0.7), [1, n, n, 1])
    const rotated = run({ type: 'hue/saturation', master: { hue: 90 } })
    assert.ok(Math.abs(rotated[1] - n) < 1e-8 && Math.abs(rotated[2] - n - 0.1) < 1e-8)
    const bright = run({ type: 'brightness/contrast', brightness: 35 })
    assert.ok(bright[0] > 0.4)
    // Photoshop 27.4 applies the curve to L, a and b individually.
    assert.ok(bright[1] > n + 0.1 && bright[2] > n && bright[3] === 1)
    const curve = editedAdjustment(
      null,
      {
        kind: 'curves',
        points: [
          [0, 0],
          [255, 150],
        ],
        curves: {
          b: [
            [0, 255],
            [255, 0],
          ],
        },
      },
      'Lab',
    )
    assert.equal(curve.channels[1][1].output, 150)
    assert.equal(curve.channels[3][0].output, 255)
    const v = run(curve, 0.4, 132 / 255, n)
    assert.ok(Math.abs(v[0] - 60 / 255) < 0.0001 && Math.abs(v[2] - (1 - n)) < 0.0001)
    const level = editedAdjustment(null, { kind: 'levels', settings: { 'a.shadowInput': 28 } }, 'Lab')
    assert.equal(readSettings(level, 'Lab')['a.shadowInput'], 28)
    assert.throws(
      () => editedAdjustment(null, { kind: 'levels', settings: { 'red.shadowInput': 28 } }, 'Lab'),
      /未知/,
    )
  }
})
test('Overlapping hue zones combine chroma deltas continuously without losing the primary colour', () => {
  const master = { hue: 0, saturation: 0, lightness: 0 }
  const z = { ...master, a: 320, b: 350, c: 10, d: 40 }
  const adjustment = {
    type: 'hue/saturation',
    master,
    reds: { ...z, saturation: 50 },
    yellows: { ...z, saturation: -50 },
  }
  // The continuous sum is meaningful at floating depth. At 8 bits
  // both 0.7 and 0.3 round up. Use the four Photoshop reference triplets.
  const bytes = rgb(adjustment)
  for (const [r, g, rr, gg] of [
    [179, 77, 204, 52],
    [178, 76, 203, 51],
    [179, 76, 204, 50],
    [178, 77, 203, 52],
  ]) {
    const data = values(bytes, r / 255, g / 255, g / 255)
    assert.deepEqual(
      data.map((v) => Math.round(v * 255)),
      [rr, gg, gg],
    )
  }
  const [red, green, blue] = values(rgb(adjustment, 32), 0.7, 0.3, 0.3)
  assert.equal(green, blue)
  assert.ok(red > 0.79 && red < 0.81)
  assert.ok(Math.abs(red + green - 1) < 1e-7)
})

test('Threshold uses native working levels and a rounded process luminance before black', () => {
  const a = { type: 'threshold', level: 135 }
  for (const [mode, depth, channels, expected] of [
    ['RGB', 8, [22, 211, 31], 1],
    ['RGB', 16, [28037, 9487, 30360], 0],
    ['RGB', 16, [9016, 20640, 22411], 1],
    ['CMYK', 8, [191, 223, 233, 160], 1],
    ['CMYK', 16, [16205, 23498, 22638, 26793], 0],
    ['Lab', 16, [17347, 16384, 16384], 0],
    ['Lab', 16, [17348, 16384, 16384], 1],
  ]) {
    const doc = { mode, depth }
    const transform = mode === 'RGB' ? rgb(a, depth) : processTransform(a, doc, processCodec(doc))
    const result = values(transform, ...channels.map((v) => v / (depth === 16 ? 32768 : 255)))
    assert.equal(result[mode === 'CMYK' ? 3 : 0], expected)
  }
})

test('Exposure follows integer working light and changes transfer on profile assignment', () => {
  const a = { type: 'exposure', exposure: 1 }
  const d = { depth: 16, mode: 'RGB' }
  for (const [mode, id, ref] of [
    ['RGB', null, [142, 5614, 22454]],
    ['RGB', 'linear-srgb', [512, 8192, 32768]],
    ['RGB', 'prophoto-rgb', [371, 6019, 24076]],
    ['RGB', 'dci-p3', [36, 5346, 21386]],
    ['RGB', 'rec709', [349, 5919, 23676]],
    ['RGB', 'display-p3', [142, 5614, 22454]],
    ['Grayscale', null, [402, 6474, 25893]],
    ['Grayscale', 'sgray', [512, 6071, 22473]],
  ]) {
    d.mode = mode
    d.profile = id ? profileOf(id) : null
    const actual = values(makeColorTransform(a, d), 1 / 128, 1 / 8, 1 / 2)
    for (let j = 0; j < 3; j++) assert.ok(Math.abs(actual[j] * 32768 - ref[j]) <= 1, id + ' ' + actual)
  }
  d.profileIssue = true
  assert.equal(Math.round(values(makeColorTransform(a, d), 0.5, 0.5, 0.5)[0] * 32768), 25893)
  assert.deepEqual(
    values(rgb(a), 166 / 255, 0, 1).map((x) => Math.round(x * 255)),
    [227, 0, 255],
  )
})
test('Exposure keeps the native precision of neutral adjustments, negative light and over-range HDR', () => {
  const q = [1 / 65535, 14323 / 65535, 56231 / 65535]
  for (const depth of [16, 32])
    assert.deepEqual(values(rgb({ type: 'exposure', gamma: 1, exposure: 0, offset: 0 }, depth), ...q), q)
  const f = rgb({ type: 'exposure', exposure: 1, offset: -0.25, gamma: 2 }, 32)
  assert.deepEqual(values(f, -0.375, 0.125, 2.125), [-1, 0, 2])
  const stops = rgb({ type: 'exposure', exposure: -0.5 }, 16)
  const ramp = new Set(
    Array.from({ length: 4096 }, (_, i) => Math.round(32768 * values(stops, i / 4096, 0, 0)[0])),
  )
  assert.ok(ramp.size > 4000)
})

test('Modern brightness separates the second pass, applies contrast last and interpolates quantized knots', () => {
  for (const [brightness, contrast, samples] of [
    [135, 0, [9590, 19113, 30006]],
    [150, 100, [7683, 23199, 32042]],
    [-150, -100, [2684, 5133, 9325]],
    [0, 100, [1761, 5079, 16384]],
    [30, 0, [4948, 9897, 19721]],
  ]) {
    const f = rgb({ type: 'brightness/contrast', brightness, contrast }, 16)
    assert.deepEqual(
      values(f, 1 / 8, 1 / 4, 1 / 2).map((v) => Math.round(v * 32768)),
      samples,
    )
  }
  const f = rgb({ type: 'brightness/contrast', brightness: 50 }, 16)
  assert.deepEqual(
    values(f, 4 / 32768, 12 / 32768, 20 / 32768).map((v) => v * 32768),
    [6, 17, 28],
  )
})
test('Legacy contrast uses the native midpoint and keeps over-range float values', () => {
  const a = { type: 'brightness/contrast', useLegacy: true, contrast: 100 }
  assert.deepEqual(values(rgb(a), 126 / 255, 127 / 255, 128 / 255), [0, 1, 1])
  assert.deepEqual(values(rgb(a, 16), 16312 / 32768, 16316 / 32768, 16320 / 32768), [0, 0.5, 1])
  const f = rgb({ ...a, contrast: 34 })
  assert.deepEqual(
    values(f, 124 / 255, 128 / 255, 132 / 255).map((v) => Math.round(v * 255)),
    [122, 129, 135],
  )
  const g = rgb({ ...a, brightness: -12, contrast: 50 }, 32)
  const y = values(g, -0.125, 0.5, 1.5)
  for (const [i, v] of [-0.125, 0.5, 1.5].entries()) assert.ok(Math.abs(y[i] - (2 * v - 151 / 255)) < 1e-6)
  assert.deepEqual(values(rgb({ ...a, contrast: 0 }, 32), -0.25, 0.5, 3.125), [-0.25, 0.5, 3.125])
})

test('Black and white weights act on primary and secondary spans and preserve tint luminance', () => {
  const a = { type: 'black & white', useTint: true, tintColor: '#c68753' }
  const f = rgb(a)
  const swatch = (v) => values(f, v / 255, v / 255, v / 255).map((q) => Math.round(q * 255))
  for (const [v, ref] of [
    [0, [0, 0, 0]],
    [4, [7, 4, 1]],
    [48, [85, 39, 1]],
    [127, [177, 114, 62]],
    [215, [255, 206, 164]],
    [255, [255, 255, 255]],
  ])
    assert.deepEqual(swatch(v), ref)
  const g = rgb({ ...a, tintColor: '#781414' })
  assert.deepEqual(
    values(g, 0.5, 0.5, 0.5).map((x) => Math.round(x * 255)),
    [198, 98, 98],
  )
  const h = rgb({ ...a, useTint: false }, 16)
  assert.equal(values(h, 1, 0, 0)[0] * 32768, 1638 * 8)
  assert.equal(values(h, 1, 1, 0)[0] * 32768, 2457 * 8)
  const p = rgb({ ...a, tintColor: '#ff0000' }, 32)
  assert.ok(Math.abs(values(p, 0.75, 0, 0)[0] - 1 - 0.5 / 255) < 1e-6)
  const hdr = rgb({ ...a, useTint: false, reds: 160 }, 32)
  assert.deepEqual(values(hdr, 1.25, 0, 0), [2, 2, 2])
})
