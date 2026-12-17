import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mapCard, withExtra, addMapStop, sunset, noiseMap } from './map-fixture.js'
import { chartDoc } from './lut-fixture.js'
import {
  createDocument,
  openDocument,
  saveDocument,
  applyOperation as act,
  inspectDocument,
  renderDocument,
} from '../core/document.js'
import { verifySaved, structureDifferences } from '../core/audit.js'
import { mapRamp } from '../core/gradient-map.js'
import { sampleGradient } from '../core/gradient-sample.js'
import { scanPSD } from '../core/preserve.js'
import { processTransform, makeColorTransform } from '../core/tone.js'
import { processCodec } from '../core/process-pixels.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { makeRamp } from '../app/background-save.js'
import { operations } from '../cli/schema.js'
const kind = 'gradient map'
const top = (d) => d.layers.at(-1)
const open = (d) => verifySaved(d, saveDocument(d))
const set = (doc, gradient) => act(doc, { op: 'editAdjustment', id: top(doc).id, kind, gradient })
const add = (gradient) => ({ op: 'adjustment', kind, gradient })
const colors = (d) => top(d).adjustment.colorStops
const raw = (d) => top(d).adjustmentOrigin.bodies.grdm
const at = (b) => {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const offset = b[4] ? 8 : 4
  return offset + 6 + v.getUint32(offset) * 2
}
test('grdm insertion keeps old 16-bit colors, reserved fields, unknown tail and unmodified source data in a background save', async () => {
  const b = withExtra()
  const d = openDocument(b)
  const initial = raw(d).slice()
  const original = at(initial)
  assert.deepEqual(saveDocument(d), b)
  addMapStop(d, top(d))
  const { payload, transfer } = await packDocument(d)
  const edited = unpackDocument(structuredClone(payload, { transfer }))
  const e = open(edited)
  const changed = raw(e),
    pos = at(changed)
  assert.deepEqual(changed.slice(-6), Uint8Array.of(0x41, 0x62, 0x43, 0x64, 0, 0))
  const alternate = openDocument(saveDocument(e))
  const previous = mapRamp(top(openDocument(b)).adjustment)
  set(alternate, previous)
  assert.deepEqual(raw(open(alternate)), initial)
  for (const [x, y] of [
    [0, 0],
    [1, 1],
    [2, 3],
    [3, 4],
  ])
    assert.deepEqual(
      changed.slice(pos + 20 * y, pos + 20 * y + 20),
      initial.slice(original + 20 * x, original + 20 * x + 20),
    )
  assert.equal(top(e).adjustment.opacityStops.length, 4)
  assert.equal(colors(e).length, 5)
  assert.equal(top(e).adjustment.reverse, false)
  const g = mapRamp(top(e).adjustment)
  g.stops[0].midpoint = 0.66
  g.stops[0].offset = 0.07
  g.name = 'Ink and amber'
  set(e, g)
  const moved = open(e)
  assert.equal(colors(moved)[0].midpoint, 0.66)
  assert.equal(colors(moved)[0].color.r, 0x1812 / 257)
  const a = raw(moved)
  assert.deepEqual(a.slice(at(a) + 8, at(a) + 20), initial.slice(original + 8, original + 20))
  colors(moved)[2].color.r++
  assert.match(JSON.stringify(structureDifferences(e, moved)), /colorStops.2.r/)
})
test('solid and noise transfer to PSB, keep signed 32-bit seeds and revive inactive opacity data', () => {
  for (const mode of ['RGB', 'CMYK', 'Lab', 'Grayscale'])
    for (const depth of ['RGB', 'Grayscale'].includes(mode) ? [8, 16, 32] : [8, 16]) {
      const d = createDocument(18, 12, '#eac435', { mode, depth, psb: depth > 8 })
      act(d, add(sunset))
      const initial = open(d)
      const opacity = top(initial).adjustment.opacityStops
      set(initial, noiseMap)
      const result = open(initial)
      const ramp = inspectDocument(result).layers[0].gradient
      assert.equal(ramp.noise.randomSeed, -10031)
      assert.equal(ramp.noise.colorModel, 'lab')
      assert.equal(ramp.noise.restrictColors, true)
      assert(!ramp.stops)
      assert.deepEqual(top(result).adjustment.opacityStops, opacity)
      set(result, { stops: [{ color: '#222222' }, { color: '#fafafa' }] })
      const edited = open(result)
      assert.equal(top(edited).adjustment.gradientType, 'solid')
      assert.equal(top(edited).adjustment.randomSeed, -10031 >>> 0)
      assert.equal(top(edited).adjustment.reverse, true)
    }
})
test('same-space classic maps retain the original process color coordinates including K', () => {
  for (const mode of ['Lab', 'CMYK']) {
    const d = createDocument(8, 9, '#234876', { mode, depth: 16 })
    act(d, { op: 'adjustment', kind, gradientPreset: 2 })
    const paint = mode === 'CMYK' ? { c: 121, m: 45, y: 117, k: 162 } : { l: 0.78, a: 0.36, b: -0.68 }
    for (const s of colors(d)) s.color = paint
    const file = open(d),
      a = top(file).adjustment
    const g = mapRamp(a)
    g.stops[0].midpoint = 0.33
    set(file, g)
    const copy = open(file)
    assert.deepEqual(
      colors(copy).map((v) => v.color),
      [paint, paint],
    )
    assert.deepEqual(
      colors(copy).map((v) => v.color),
      colors(file).map((v) => v.color),
    )
    assert.ok(colors(copy).every((v) => (mode === 'CMYK' ? 'k' in v.color : 'l' in v.color)))
    const codec = processCodec(copy),
      fn = processTransform(top(copy).adjustment, copy, codec)
    const out = []
    fn(out, 0.25, 0.5, 0.9, 0.6)
    const ideal =
      mode === 'CMYK'
        ? [121, 45, 117, 162].map((x) => 1 - x / 255)
        : [0.78, codec.neutral * (1 + (0.36 * 127) / 128), codec.neutral * 0.32, 1]
    for (let i = 0; i < 4; i++) assert(Math.abs(out[i] - ideal[i]) < 0.0002)
  }
})
test('integer RGB map stops survive saving without attenuating the mapped color (Photoshop 27.4)', () => {
  for (const depth of [8, 16])
    for (const method of ['classic', 'perceptual', 'linear']) {
      const samples = []
      for (const opacity of [0, 1]) {
        const d = createDocument(16, 10, '#808080', { depth })
        act(
          d,
          add({
            ...sunset,
            method,
            dither: false,
            reverse: false,
            opacityStops: [
              { offset: 0, opacity },
              { offset: 1, opacity },
            ],
          }),
        )
        const q = open(d)
        assert.deepEqual(
          top(q).adjustment.opacityStops.map((s) => s.opacity),
          [opacity, opacity],
        )
        samples.push([...q.composite.getContext('2d').getImageData(1, 1, 1, 1).data])
      }
      assert.deepEqual(samples[0], samples[1])
      assert.ok(samples[0][0] > 220 && samples[0][2] < 110)
    }
})
const digest = (data) => createHash('sha256').update(data).digest('hex')
test('narrow gradient-map dither crosses tile edges without changing document phase', () => {
  for (const [width, height, hash] of [
    [1024, 512, '86342a9af229d8c0c64438e0f915aab2930478e8eb623fe0a89cf840b93a9694'],
    [1200, 1150, 'c7afb6823737acba5b89200e1bdc5dbc0f60d71711673ea2291cab13672cf133'],
    [317, 2871, '28126bfd95717ab15b15fa052252b73901d1791475a7cbadf29358550d269be2'],
    [1057, 179, 'fd1988905f21dc65ef17b69e3a52f493f2405ae60d7070f0703c6685d8e2c06f'],
  ]) {
    const d = createDocument(width, height, '#808080')
    act(
      d,
      add({
        stops: [
          { color: '#000000', offset: 2040 / 4096 },
          { color: '#ffffff', offset: 2072 / 4096 },
        ],
        dither: true,
        method: 'classic',
        smoothness: 0,
      }),
    )
    const pixels = renderDocument(d).getContext('2d').getImageData(0, 0, width, height).data
    assert.equal(digest(Uint8Array.from({ length: width * height }, (_, j) => pixels[4 * j])), hash)
  }
})
test('input dither matches the 27.4 host at black, white and transparent RGB stops and skips HDR', () => {
  const data = (color, depth, dither, opacity = 1) => {
    const d = createDocument(32, 24, color, { depth })
    act(
      d,
      add({
        stops: [
          { color: '#451123', opacity },
          { color: '#2569d8', opacity },
        ],
        dither,
      }),
    )
    return renderDocument(d)
      .getContext('2d')
      .getImageData(0, 0, 32, 24)
      .data.filter((_, i) => i % 4 !== 3)
  }
  for (const [c, opacity, expected] of [
    ['#000000', 1, 'a26bf6258f6ad4fea29c0e11cdb15448d3bf61e8d528184ec779c11cea9d70f0'],
    ['#ffffff', 1, 'df5e54b38a5e246261713e538bab6fe8c6d74a6c14ade5ae16779e0542183881'],
    ['#74756e', 0, '4a0f02a614db27346e462c5c27399b1a876a5c296f249191ea6b74bac424a383'],
  ])
    assert.equal(digest(data(c, 8, true, opacity)), expected)
  assert.deepEqual(data('#74756e', 32, false), data('#74756e', 32, true))
  assert.notDeepEqual(data('#7a7a7a', 8, true), data('#7a7a7a', 8, false))
  const d = mapCard()
  const f = makeColorTransform(top(d).adjustment, d)
  const v = []
  assert.equal(f(v, 1, 1, 1), 0)
  assert.equal(f(v, 0.5, 0.5, 0.5) > 0, true)
})
test('luminosity-weighted extraction is deterministic for mixed plates, area masks and a single tone', async () => {
  const d = chartDoc()
  const g = sampleGradient(d, 11)
  const sampled = await makeRamp(d, new AbortController().signal, 11)
  assert.deepEqual(g, sampled.data)
  assert.equal(g.stops.length, 11)
  assert(g.stops.every((x, i, a) => !i || a[i - 1].offset < x.offset))
  const command = { op: 'adjustment', kind, auto: { method: 'gradient', count: 11 } }
  operations.parse([command])
  const id = act(d, command)
  const a = mapRamp(top(open(d)).adjustment)
  assert.deepEqual(a.stops, g.stops)
  act(d, { ...command, op: 'editAdjustment', id })
  assert.deepEqual(mapRamp(top(open(d)).adjustment), a)
  for (const mode of ['RGB', 'Lab', 'CMYK', 'Grayscale']) {
    const d = createDocument(24, 12, '#4cafb9', { mode })
    act(d, { op: 'select', kind: 'rectangle', x: 1, y: 1, width: 8, height: 7 })
    const sampled = sampleGradient(d)
    assert.deepEqual(
      sampled.stops.map((s) => s.offset),
      [0, 1],
    )
    assert.equal(sampled.stops[0].color, sampled.stops[1].color)
  }
  assert.throws(() => sampleGradient(createDocument(5, 5)), /可见/)
})
test('a v1 gradient remains v1 until a different method is set, and invalid edits leave the original intact', () => {
  const d = chartDoc()
  act(d, { op: 'adjustment', kind, gradientPreset: 5 })
  const e = open(d)
  assert.equal(raw(e)[1], 1)
  const g = mapRamp(top(e).adjustment)
  set(e, g)
  assert.equal(raw(open(e))[1], 1)
  set(e, { method: 'linear' })
  assert.equal(raw(open(e))[1], 3)
  const bytes = saveDocument(e)
  const invalid = [
    add({ stops: [] }),
    add({ noise: { colorModel: 'hsl' } }),
    add({ noise: { randomSeed: 3.4 } }),
    add({ offsetX: 2 }),
    { ...add(sunset), settings: { reverse: false } },
    { ...add(sunset), kind: 'curves' },
    { ...add(sunset), auto: { method: 'gradient' } },
    { op: 'adjustment', kind, auto: { method: 'gradient', count: 65 } },
  ]
  for (const op of invalid) {
    assert.throws(() => act(e, op))
    assert.deepEqual(saveDocument(e), bytes)
  }
  assert(scanPSD(bytes).records.at(-1).keys.includes('grdm'))
})

test('new map swatches use document components while moving old pins preserves foreign precision', async () => {
  for (const [mode, keys] of [
    ['CMYK', 'cmyk'],
    ['Lab', 'lab'],
    ['Grayscale', 'k'],
  ]) {
    for (const depth of [8, 16]) {
      const doc = createDocument(10, 5, '#af6090', { mode, depth })
      act(doc, add({ ...sunset, dither: false }))
      const stored = open(doc)
      assert(colors(stored).every((s) => Object.keys(s.color).join('') === keys))
      colors(stored)[2].color = { r: 4007 / 257, g: 19133 / 257, b: 60457 / 257 }
      const old = open(stored)
      const ramp = inspectDocument(old).layers[0].gradient
      const before = colors(old).map((s) => s.color)
      ramp.stops[2].offset = 0.67
      ramp.stops[0].midpoint = 0.28
      ramp.stops[3].color = '#bf52ab'
      set(old, ramp)
      const { payload, transfer } = await packDocument(old)
      const edited = open(unpackDocument(structuredClone(payload, { transfer })))
      const after = colors(edited).map((s) => s.color)
      assert.deepEqual(after.slice(0, 3), before.slice(0, 3))
      assert.notDeepEqual(after[3], before[3])
      assert.equal(Object.keys(after[3]).join(''), keys)
      const settings = inspectDocument(edited).layers[0].settings
      act(edited, { op: 'editAdjustment', kind, id: top(edited).id, settings })
      assert.deepEqual(
        colors(open(edited)).map((s) => s.color),
        after,
      )
    }
  }
})
test('two identical display colors preserve different raw records when the first stop moves', () => {
  const d = createDocument(10, 6, '#d0b49c', { mode: 'CMYK', depth: 16 })
  act(d, add({ stops: [{ color: '#222222' }, { color: '#222222' }] }))
  for (const [i, s] of colors(d).entries()) s.color = { r: 34 + i / 257, g: 34, b: 34 }
  const source = open(d)
  const ramp = mapRamp(top(source).adjustment, source)
  assert.equal(ramp.stops[0].color, ramp.stops[1].color)
  ramp.stops[0].offset = 0.11
  set(source, ramp)
  assert.deepEqual(
    colors(open(source)).map((s) => s.color.r),
    [8738 / 257, 8739 / 257],
  )
})
test('single-channel 8-bit maps index by sixteen and quantize Lab axes in the working ramp', () => {
  for (const mode of ['Grayscale', 'Lab']) {
    const d = createDocument(6, 4, '#808080', { mode })
    act(
      d,
      add({
        method: 'classic',
        smoothness: 0,
        stops: [
          { offset: 4080 / 4096, color: '#000000' },
          { offset: 1, color: '#ffffff' },
        ],
      }),
    )
    const a = top(d).adjustment
    const transform =
      mode === 'Grayscale' ? makeColorTransform(a, d) : processTransform(a, d, processCodec(d))
    const out = []
    transform(out, 1, 1, 1, 1)
    assert(Math.abs(out[0]) < 0.0002)
    if (mode === 'Lab') {
      for (const s of a.colorStops) s.color = { l: 0.78, a: 0.36, b: -0.68 }
      processTransform(a, d, processCodec(d))(out, 0.5, 0.5, 0.5, 1)
      assert.deepEqual(
        out.slice(0, 3).map((v) => Math.round(v * 255)),
        [199, 173, 41],
      )
    }
  }
})

test('Adobe CMYK map import rounds inverted color words before byte conversion without rewriting the stop', () => {
  const d = createDocument(5, 4, '#000000', { mode: 'CMYK', depth: 16 })
  act(d, { op: 'adjustment', kind, settings: { method: 'classic' } })
  const color = { c: 0, m: 0, y: 255 - 51530 / 257, k: 0 }
  for (const s of colors(d)) s.color = color
  const q = open(d)
  const out = []
  processTransform(top(q).adjustment, q, processCodec(q))(out, 0.5, 0.2, 0.7, 0.1)
  assert(Math.abs(out[2] - (1 - 0.2138)) < 1e-6)
  assert.equal(Math.round((1 - out[2]) * 255), 55)
  assert.equal(Math.round(colors(open(q))[0].color.y * 257), 65535 - 51530)
})

test('CMYK map edits preserve foreign words, move same-looking separations and modify only K', () => {
  const d = createDocument(48, 27, '#8c5732', { mode: 'CMYK', depth: 16, psb: true })
  const a = { c: 100, m: 100, y: 100, k: 1.23 },
    b = { ...a, k: 1.24 }
  const stops = [
    { color: a, offset: 0 },
    { color: b, offset: 0.5 },
    { color: { c: 93.76, m: 2.12, y: 3.15, k: 74.61 }, offset: 1 },
  ]
  act(d, operations.parse([add({ stops })])[0])
  for (const [i, s] of colors(d).entries())
    for (const k of 'cmyk') {
      const ink = s.color[k] * 257
      assert.equal(Math.ceil((Math.round(ink) * 10000) / 65535) / 100, stops[i].color[k])
    }
  const rawColor = { c: 60731 / 257, m: 4571 / 257, y: 129 / 257, k: 1428 / 257 }
  colors(d)[2].color = rawColor
  const e = open(d)
  const before = structuredClone(colors(e))
  const ramp = inspectDocument(e).layers[0].gradient
  assert.equal(ramp.stops[0].color, ramp.stops[1].color)
  assert.deepEqual(ramp.stops[0].nativeColor, a)
  assert.deepEqual(ramp.stops[1].nativeColor, b)
  ramp.stops[0].offset = 0.72
  ramp.stops[2].nativeColor.k = 17.36
  set(e, ramp)
  assert.deepEqual(before[2].color, rawColor)
  const after = colors(open(e))
  assert.deepEqual(
    after.slice(0, 2).map((s) => s.color),
    [before[1].color, before[0].color],
  )
  for (const k of 'cmy') assert.equal(after[2].color[k], rawColor[k])
  assert.equal(Math.ceil((Math.round(after[2].color.k * 257) * 10000) / 65535), 1736)
})

test('Changing Lab axes and validating native gradient maps respects the target document', () => {
  const d = createDocument(54, 22, '#6b2238', { mode: 'Lab', depth: 8 })
  const l = { l: 73.47, a: -117.59, b: 80.25 }
  const r = { l: 36.13, a: 21.21, b: -72.65 }
  act(d, add({ stops: [{ color: l }, { color: r }] }))
  const doc = open(d),
    g = mapRamp(top(doc).adjustment, doc)
  assert.deepEqual(
    g.stops.map((s) => s.nativeColor),
    [l, r],
  )
  g.stops[1].nativeColor.b = -100.01
  set(doc, g)
  const e = open(doc)
  const edited = mapRamp(top(e).adjustment, e)
  assert.deepEqual(
    edited.stops.map((s) => s.nativeColor),
    [l, { ...r, b: -100.01 }],
  )
  const original = saveDocument(e)
  for (const bad of [{ ...r, a: 127.01 }, { l: 52 }, { c: 0, m: 1, y: 2, k: 3 }]) {
    assert.throws(() => set(e, { stops: [{ color: l }, { color: bad }] }))
    assert.deepEqual(saveDocument(e), original)
  }
  const rgb = createDocument(54, 22, '#6b2238')
  assert.throws(() => act(rgb, add(g)))
})
