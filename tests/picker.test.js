import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  openDocument as open,
} from '../core/document.js'
import { colorState, colorHex, adjustColor, colorAt, drawSpectrum, spectrumPlanes } from '../core/spectrum.js'
import { screenSamples, screenHex } from '../core/paint-space.js'
import { paintSwatch } from '../core/paint-color.js'
import { sampleColors } from '../core/measurements.js'
import { nativeData } from '../core/precision.js'
import { sampledInk } from '../app/picker-sample.js'

test('HSB edits preserve hue through gray and saturation through black', () => {
  const sky = colorState('#0080ff')
  const gray = colorState('#444444', sky)
  assert.equal(gray[0], sky[0])
  assert.equal(gray[1], 0)
  const black = colorState('#000000', sky)
  assert.deepEqual(black.slice(0, 2), sky.slice(0, 2))
  assert.equal(colorHex(adjustColor(black, 2, 1)), '#0080ff')
  assert.equal(colorHex(adjustColor(sky, 0, 1)), '#ff0000')
  assert.equal(colorHex(adjustColor(sky, 0, -0.01)), '#ff0000')
  assert.equal(colorHex(sky), '#0080ff')
})
test('All six planes and strips render the RGB triples under their pointers', () => {
  const start = colorState('#613abe')
  for (const [axis, [a, b]] of spectrumPlanes.entries()) {
    for (const rail of [false, true]) {
      const base = start.slice()
      if (rail && axis === 0) base[1] = base[2] = 1
      const width = rail ? 1 : 23,
        height = 37
      const { data } = drawSpectrum(
        { width, height, data: new Uint8ClampedArray(4 * width * height) },
        start,
        axis,
        rail,
      )
      for (let y = 0, i = 0; y < height; y++) {
        for (let x = 0; x < width; x++, i += 4) {
          const state = colorAt(base, axis, rail ? null : x / (width - 1), y / (height - 1))
          if (!rail) {
            assert.equal(state[a], x / (width - 1))
            assert.equal(state[b], 1 - y / (height - 1))
            assert.equal(state[axis], base[axis])
          }
          assert.deepEqual(Array.from(data.slice(i, i + 4)), [
            ...state.slice(3).map((v) => Math.round(v * 255)),
            255,
          ])
        }
      }
    }
  }
  assert.deepEqual(start, colorState('#613abe'))
})
const one = (d) => sampleColors(d, [{ x: 2, y: 3 }])[0]
test('Screen colors are transformed once into tagged RGB and grayscale', () => {
  for (const [profile, channels] of [
    ['srgb', [175, 82, 72]],
    ['display-p3', [163, 87, 76]],
    ['adobe-rgb', [154, 83, 74]],
    ['sgray', [111]],
  ]) {
    const mode = profile === 'sgray' ? 'Grayscale' : 'RGB'
    const d = create(12, 8, '#ffffff', { mode, depth: 8 })
    edit(d, { op: 'colorProfile', action: 'assign', profile })
    const screen = '#af5248'
    assert.deepEqual(screenSamples(d, screen), { mode, depth: 8, channels })
    const id = d.layers[0].id
    edit(d, { op: 'fill', id, color: { screen } })
    const sample = one(open(save(d)))
    assert.deepEqual(sample.pixelColor.channels, channels)
    assert.equal(sample.hex, mode === 'RGB' ? screen : '#6f6f6f')
    assert.equal(screenHex(d, channels), sample.hex)
    assert.throws(() => paintSwatch(d, { screen, channels }))
    assert.throws(() => paintSwatch(d, { screen: 'blue' }))
    if (mode === 'RGB') {
      edit(d, { op: 'fill', id, color: screen })
      assert.deepEqual(one(open(save(d))).pixelColor.channels, [175, 82, 72])
    }
  }
})
test('Opaque HDR pixels take precedence over a rounded preview without changing saved bytes', () => {
  const d = create(8, 8, '#ffffff', { depth: 32 })
  const id = edit(d, { op: 'layer', name: 'Color' })
  const pixel = { mode: 'RGB', depth: 32, channels: [-1.25, 0.00731, 3.378].map(Math.fround) }
  edit(d, { op: 'fill', id, color: pixel, selection: { x: 0, y: 0, width: 4, height: 8 } })
  const bytes = save(d)
  const e = open(bytes)
  const buf = nativeData(e.composite).data
  const p = (3 * 8 + 2) * 4
  buf[p + 1] = 0.013
  buf[p + 4 * 4] = 0.9
  assert.deepEqual(one(e).pixelColor, pixel)
  assert.equal(sampleColors(e, [{ x: 6, y: 3 }])[0].pixelColor.channels[0], Math.fround(0.9))
  assert.equal(buf[p + 1], Math.fround(0.013))
  assert.deepEqual(save(e), bytes)
  e.layers[1].opacity = 0.75
  assert.equal(one(e).pixelColor.channels[1], Math.fround(0.013))
})
test('An empty pixel does not replace the current paint with black', () => {
  assert.equal(sampledInk({}, { hex: '#000000', opacity: 0 }), undefined)
  assert.deepEqual(sampledInk({}, { hex: '#000000', opacity: 100 }), { hex: '#000000' })
})
