import '../cli/engine.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writePsd } from 'ag-psd'
import { surface, openDocument, applyOperation, saveDocument, renderDocument } from '../core/document.js'
import { renderTile } from '../core/compositor.js'
import { boxFor } from '../core/planes.js'
import { verifySaved } from '../core/audit.js'
import { gradientSamples } from '../core/fills.js'
import { showInks } from '../core/process-pixels.js'
import { applyGradientPhase, detectGradientPhases } from '../core/gradient-dither.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { makeGeometry } from '../core/paths.js'
import { overlayCard } from './effect-edges.js'
import { compareCanvases } from '../core/difference.js'
import { scanPSD } from '../core/preserve.js'

const width = 128, height = 192
const pageSeeds = [317, 2935, 9753]
const layerSeeds = [45, 7171, 1170]
const ink = (v) => ({ r: v, g: v, b: v })
function noiseSequence() {
  let seed = 131072
  return Uint8Array.from({ length: 16386 }, () => {
    seed = seed * 16807 % 2147483647
    return seed >>> 23
  }).subarray(2)
}
const fill = {
  type: 'solid', name: 'Linear', style: 'linear', angle: 0, scale: 1,
  smoothness: 0, dither: true, align: false,
  colorStops: [0, 1].map((location) => ({ location, midpoint: 0.5, color: ink(location * 255) })),
  opacityStops: [0, 1].map((location) => ({ location, midpoint: 0.5, opacity: 1 })),
}
function ramp(seeds, stripes = false) {
  const sequence = noiseSequence()
  const c = surface(width, height), ctx = c.getContext('2d')
  const im = ctx.createImageData(width, height)
  for (let y = 0; y < height; y++) {
    const start = y * width + (stripes && y >= height / 2 ? 695 : 0)
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x)
      for (let k = 0; k < 3; k++) {
        const noise = seeds ? sequence[(seeds[k] + start) % 12281 + x] : 128
        im.data[i + k] = Math.floor(x * 255 / width + noise / 256)
      }
      im.data[i + 3] = 255
    }
  }
  ctx.putImageData(im, 0, 0)
  return c
}

function fixture(seeds, stripes = false) {
  const canvas = ramp(seeds, stripes)
  const mask = surface(32, 40)
  mask.getContext('2d').fillRect(0, 0, 32, 40)
  canvas.getContext('2d').drawImage(mask, 39, 7)
  return new Uint8Array(writePsd({
    width, height, canvas, children: [
      { name: 'Dither', canvas: ramp(layerSeeds), vectorFill: fill },
      { name: 'Cover', canvas: mask, left: 39, top: 7 },
    ],
  }))
}

const pixels = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data
const same = (a, b) => assert.ok(Buffer.from(a).equals(Buffer.from(b)))

test('a dithered overlay predicts excluded pixels and refuses stale composite data', async () => {
  const d = overlayCard()
  const l = d.layers[1]
  const original = pixels(d.composite)
  assert.deepEqual(l.overlayPhase?.phases, [1811, 610, 11978])
  assert.equal(overlayCard(true).layers[1].overlayPhase, undefined)
  same(saveDocument(d), d.original)
  const { payload, transfer } = await packDocument(d)
  const copy = unpackDocument(structuredClone(payload, { transfer }))
  copy.recompose = true
  copy.composite = null
  same(pixels(renderDocument(copy)), original)
  const changed = copy.layers[1]
  changed.effects.gradientOverlay[0].angle = 90
  const next = pixels(renderDocument(copy))
  assert.ok(!Buffer.from(next).equals(Buffer.from(original)))
  delete changed.overlayPhase
  same(pixels(renderDocument(copy)), next)
  applyOperation(d, { op: 'rebuildComposite' })
  const saved = verifySaved(d, saveDocument(d))
  same(pixels(renderDocument({ ...saved, recompose: true })), original)
})

function fade(seed, stride) {
  const sequence = noiseSequence()
  const c = surface(width, height), ctx = c.getContext('2d')
  const im = ctx.createImageData(width, height)
  for (let y = 0; y < height; y++) {
    const start = (seed + y * stride) % 12281
    for (let x = 0; x < width; x++) {
      const alpha = Math.floor(255 * (1 - x / width) + sequence[start + x] / 256)
      im.data.set([255, 0, 0, alpha], (y * width + x) * 4)
    }
  }
  ctx.putImageData(im, 0, 0)
  return c
}

test('separate opacity dither phases predict covered pixels and expire on shape edits', async () => {
  const vectorFill = {
    ...fill,
    colorStops: fill.colorStops.map((s) => ({ ...s, color: { r: 255, g: 0, b: 0 } })),
    opacityStops: fill.opacityStops.map((s) => ({ ...s, opacity: 1 - s.location })),
  }
  const { vectorMask } = makeGeometry({ width, height }, { kind: 'rectangle', x: 0, y: 0, width, height })
  const cached = fade(548, width), expected = fade(9125, width - 1)
  const hidden = surface(55, 150)
  hidden.getContext('2d').fillRect(0, 0, 55, 150)
  const canvas = fade(9125, width - 1)
  canvas.getContext('2d').drawImage(hidden, 31, 19)
  const bytes = new Uint8Array(writePsd({ width, height, canvas, children: [
    { name: 'Fade', canvas: cached, vectorFill, vectorMask },
    { name: 'Cover', left: 31, top: 19, canvas: hidden },
  ] }))
  const d = openDocument(bytes)
  const layer = d.layers[0], id = layer.id
  assert.deepEqual(layer.gradientPhase?.input, { stride: width, phase: 548 })
  assert.deepEqual(layer.gradientPhase?.output, { stride: width - 1, phase: 9125 })
  same(bytes, saveDocument(d))
  applyOperation(d, { op: 'set', id: d.layers[1].id, visible: false })
  const { payload, transfer } = await packDocument(d)
  const copy = unpackDocument(structuredClone(payload, { transfer }))
  // The regional renderer retains the input's original matte outside
  // the edit. Check alpha there and all four channels on a full redraw.
  const alpha = (c) => pixels(c).filter((_, i) => i % 4 === 3)
  same(alpha(renderDocument(copy)), alpha(expected))
  same(pixels(renderDocument({ ...copy, recompose: true })), pixels(expected))
  const saved = saveDocument(copy)
  const again = verifySaved(copy, saved)
  same(pixels(again.layers[0].canvas), pixels(cached))
  same(pixels(renderDocument({ ...again, recompose: true })), pixels(expected))
  applyOperation(copy, { op: 'move', id, x: 4, y: 5 })
  const moved = pixels(renderDocument(copy))
  assert.equal(moved[3], 0)
  assert.equal(moved[(5 * width + 4) * 4 + 3], 255)
  applyOperation(again, { op: 'editShape', id, gradient: {
    angle: 0, stops: [{ color: '#00ff00', opacity: 0.25 }, { color: '#00ff00', opacity: 0.25 }],
  } })
  const result = verifySaved(again, saveDocument(again))
  assert.deepEqual(Array.from(pixels(result.composite).slice(0, 4)), [0, 255, 0, 64])
  assert.equal(result.layers[0].gradientPhase, undefined)
})
for (const stripes of [false, true]) test('legacy gradient recovers hidden samples with stripes=' + stripes, () => {
  const bytes = fixture(pageSeeds, stripes)
  const d = openDocument(bytes)
  const layer = d.layers[0]
  assert.deepEqual(layer.gradientPhase?.phases, pageSeeds)
  assert.equal(layer.gradientPhase.restart?.step, stripes ? 96 : undefined)
  same(saveDocument(d), bytes)
  const raw = pixels(layer.canvas)
  same(raw, pixels(ramp(layerSeeds)))
  applyOperation(d, { op: 'set', id: d.layers[1].id, visible: false })
  const expected = pixels(ramp(pageSeeds, stripes))
  same(pixels(renderDocument(d)), expected)
  const b = boxFor(31, 35, 27, 102)
  const tile = renderTile(d, b, d.layers, null, true, true)
  for (let y = 0; y < b.h; y++) {
    const start = 4 * ((y + b.y) * width + b.x)
    for (let x = 0; x < 4 * b.w; x++)
      assert.equal(Math.round(tile[4 * y * b.w + x] * 255), expected[start + x])
  }
  const saved = saveDocument(d)
  verifySaved(d, saved)
  const again = openDocument(saved)
  same(pixels(again.layers[0].canvas), raw)
  same(pixels(again.composite), expected)
  same(pixels(renderDocument({ ...again, recompose: true })), expected)
})

test('a plausible but unrelated ramp cannot supply a dither phase', () => {
  const d = openDocument(fixture(null))
  assert.equal(d.layers[0].gradientPhase, undefined)
  applyOperation(d, { op: 'set', id: d.layers[1].id, visible: false })
  same(pixels(renderDocument({ ...d, recompose: true })), pixels(ramp(layerSeeds)))
})

test('classic device dither rounds stops twice without modifying the descriptor', () => {
  const c = { c: 0.57 * 255, m: 0.4567 * 255, y: 0, k: 0 }
  const gradient = { ...fill, colorStops: fill.colorStops.map((s) => ({ ...s, color: c })) }
  const doc = { mode: 'CMYK', depth: 8 }
  const table = gradientSamples(gradient, doc)
  for (const [i, v] of [c.c, c.m].entries())
    assert.equal(Math.round(table.inks[i] * 65280), Math.round(Math.round(v / 255 * 32768) * 255 / 128))
  assert.equal(gradient.colorStops[0].color.m, 0.4567 * 255)
})

test('a CMYK spline on the low side of an 8.8 boundary stays below it', () => {
  const colorStops = [0, 810, 1646, 2450].map((knot, i) => ({
    color: { c: 0, m: 0, y: [0, 0, 45.2625, 255][i], k: 0 },
    location: knot / 4096, midpoint: 0.5,
  }))
  const table = gradientSamples({ ...fill, smoothness: 1, colorStops }, { mode: 'CMYK', depth: 8 })
  const yellow = table.inks[4 * 1196 + 2]
  assert.equal(Math.floor((1 - yellow) * 255 + 111 / 256), 246)
  assert.equal(Math.floor((1 - yellow) * 255 + 112 / 256), 247)
})

test('ICC output rounds to the nearest byte before storage in normalized floats', () => {
  const a = new Float32Array([0, 0, 0, 1])
  a.black = new Float32Array([0])
  const codec = { decode(c, m, y, k, out) {
    out[0] = 153.5000042833959
    out[1] = 161.5000008817295
    out[2] = 210.499999
  } }
  showInks(a, codec, 8)
  assert.deepEqual(Array.from(a, v => Math.round(v * 255)), [154, 162, 210, 255])
})

test('a modern horizontal gradient recovers the layer transfer even behind a full-height cover', () => {
  const height = 1024
  const gradient = { ...fill, interpolationMethod: 'linear' }
  const grain = noiseSequence()
  // Introduce small per-plate rounding variations, as with an ICC table.
  const levels = Array.from({ length: width }, (_, x) => {
    const linear = x / width
    const enc = linear ? 1.055 * linear ** (1 / 2.4) - 0.055 : 0
    return [0, 1, 2].map(k => {
      const word = Math.round(enc * 32768) + (x ? (x + k) % 3 - 1 : 0)
      return Math.round(word * 255 / 128)
    })
  })
  function plate(seeds) {
    const c = surface(width, height), ctx = c.getContext('2d')
    const im = ctx.createImageData(width, height)
    for (let i = 0; i < width * height; i++) {
      const x = i % width
      for (let k = 0; k < 3; k++)
        im.data[i * 4 + k] = (levels[x][k] + grain[(seeds[k] + i - x) % 12281 + x]) >> 8
      im.data[i * 4 + 3] = 255
    }
    ctx.putImageData(im, 0, 0)
    return c
  }
  const canvas = plate(pageSeeds)
  const cover = surface(45, height)
  cover.getContext('2d').fillRect(0, 0, 45, height)
  canvas.getContext('2d').drawImage(cover, 49, 0)
  const d = openDocument(new Uint8Array(writePsd({
    width, height, canvas, children: [
      { name: 'Gradient', canvas: plate(layerSeeds), vectorFill: gradient },
      { name: 'Cover', canvas: cover, left: 49, top: 0 },
    ],
  })))
  assert.deepEqual(d.layers[0].gradientPhase?.phases, pageSeeds)
  applyOperation(d, { op: 'set', id: d.layers[1].id, visible: false })
  same(pixels(renderDocument({ ...d, recompose: true })), pixels(plate(pageSeeds)))
})

test('legacy grayscale recovers adjacent working words and the last column across a worker save', async () => {
  const grain = noiseSequence()
  const words = [23456, 5678, 30400]
  const colorStops = words.map((word, i) => ({
    color: { k: 255 * (1 - word / 32768) }, location: i / 2, midpoint: 0.5,
  }))
  const values = words.map((word, i) => Math.round((word + [0, -1, 1][i]) * 255 / 128))
  function paint(seed, stride) {
    const c = surface(width, height), ctx = c.getContext('2d')
    const im = ctx.createImageData(width, height)
    for (let i = 0; i < width * height; i++) {
      const x = i % width, y = Math.floor(i / width)
      const n = x < width / 2 ? 0 : 1, t = 2 * x / width - n
      const value = (1 - t) * values[n] + t * values[n + 1]
      const v = Math.floor((value + grain[(seed + y * stride) % 12281 + x]) / 256)
      im.data.set([v, v, v, 255], i * 4)
    }
    ctx.putImageData(im, 0, 0)
    return c
  }
  const original = paint(1241, width), composite = paint(9716, width - 2)
  const d = {
    width, height, mode: 'Grayscale', depth: 8, compatibility: { editable: true }, composite,
    layers: [{ canvas: original, left: 0, top: 0, vectorFill: { ...fill, colorStops } }],
  }
  detectGradientPhases(d)
  assert.equal(d.layers[0].gradientPhase?.stride, width - 2)
  const { payload } = await packDocument(d)
  const work = unpackDocument(structuredClone(payload))
  const layer = work.layers[0]
  const src = Float32Array.from(pixels(original), x => x / 255)
  const tile = boxFor(0, 0, width, height)
  const a = applyGradientPhase(src.slice(), work, layer, tile)
  same(Uint8Array.from(a, x => Math.round(255 * x)), pixels(composite))
  // A new layer raster invalidates the inference, even with the same descriptor.
  const changed = { ...layer, canvas: paint(823, width) }
  assert.deepEqual(applyGradientPhase(src.slice(), work, changed, tile), src)
  assert.deepEqual(layer.vectorFill.colorStops, colorStops)
})

// Two old shape formats store independent sequences for the layer
// raster and the page. Generate both from known scalar parameters.
function dualRamp(noise, change) {
  const box = boxFor(0, 0, width, height)
  const vectorFill = noise ? {
    type: 'noise', name: 'Clouds', colorModel: 'rgb', roughness: 0.5, min: [0.2, 0.1, 0, 0.55],
    max: [1, 0.7, 0.8, 1], randomSeed: 55910, addTransparency: true, restrictColors: true,
    style: 'linear', angle: 0, dither: true, align: true,
  } : { ...fill, style: 'radial', align: true }
  const outline = { ...fill, align: true, reverse: true }
  const vectorStroke = noise ? undefined : {
    fillEnabled: true, strokeEnabled: true, lineWidth: { units: 'Pixels', value: 4 },
    lineAlignment: 'inside', miterLimit: 4, lineCapType: 'butt', lineJoinType: 'miter',
    lineDashOffset: { units: 'Pixels', value: 0 }, lineDashSet: [], blendMode: 'normal',
    opacity: 1, content: outline, resolution: 72,
  }
  const { vectorMask } = makeGeometry({ width, height }, { kind: 'rectangle', ...box, width, height })
  const doc = { mode: 'RGB', depth: 8 }
  const table = gradientSamples(vectorFill, doc, !noise)
  const grain = noiseSequence()
  const seeds = noise
    ? [[...layerSeeds, 1283], [...pageSeeds, 8609]]
    : [[...layerSeeds, 3781, 947, 9593], [...pageSeeds, 5902, 106, 10697]]
  // The actual radius in the cached pixels differs from the nominal
  // half-width of 64. A contour saved in another unit can round this way.
  const square = 63 * 63
  function paint(phase) {
    const c = surface(width, height), ctx = c.getContext('2d')
    const im = ctx.createImageData(width, height)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const border = !noise && Math.min(x, y, width - x - 1, height - y - 1) < 4
        const i = 4 * (y * width + x)
        const j = noise ? x * 32 : Math.min(4096,
          Math.floor(Math.sqrt(((x - width / 2) ** 2 + (y - height / 2) ** 2) / square) * 4096))
        for (let k = 0; k < (noise ? 4 : 3); k++) {
          const q = border ? 65280 * (1 - x / width) : Math.round(table[4 * j + k] * 65280)
          const start = phase[(border ? 3 : 0) + k] + y * width
          im.data[i + k] = (q + grain[(start % 12281 || 12281) + x]) >> 8
        }
        if (!noise) im.data[i + 3] = 255
      }
    }
    ctx.putImageData(im, 0, 0)
    return c
  }
  const raster = paint(seeds[0]), canvas = paint(seeds[1])
  if (change) {
    const ctx = (change === 'cache' ? raster : canvas).getContext('2d')
    ctx.fillStyle = '#00ff00'
    ctx.fillRect(0, 0, 1, 1)
  }
  const layer = { name: 'Dithered shape', canvas: raster, vectorMask, vectorFill, vectorStroke }
  const source = new Uint8Array(writePsd({ width, height, canvas, children: [layer] }, { noBackground: true }))
  // Write the independent merged planes directly. The generic PSD writer
  // truncates a white matte and changes the low bit of translucent pixels.
  const { composite, channels } = scanPSD(source)
  const data = pixels(canvas), size = width * height
  const bytes = new Uint8Array(composite + 2 + channels * size)
  bytes.set(source.subarray(0, composite))
  for (let i = 0; i < size; i++) {
    const alpha = data[4 * i + 3]
    for (let k = 0; k < channels; k++)
      bytes[composite + 2 + k * size + i] = k === 3 ? alpha :
        255 - alpha + Math.round(data[4 * i + k] * alpha / 255)
  }
  return { d: openDocument(bytes), raster, canvas, square, seeds, bytes }
}

for (const noise of [false, true]) {
  test('dual dither restores ' + (noise ? 'translucent RGB noise' : 'a framed radial ramp'), async () => {
    const { d, raster, canvas, square, seeds, bytes } = dualRamp(noise)
    const l = d.layers[0], hint = l.gradientPhase
    assert.deepEqual(hint?.phases, seeds)
    assert.equal(hint.radius, noise ? undefined : square)
    same(bytes, saveDocument(d))
    same(pixels(l.canvas), pixels(raster))
    const { payload, transfer } = await packDocument(d)
    const worker = unpackDocument(structuredClone(payload, { transfer }))
    const preview = renderDocument({ ...worker, composite: null, recompose: true })
    assert.equal(compareCanvases(preview, canvas).max, 0)
    applyOperation(d, { op: 'rebuildComposite' })
    const next = verifySaved(d, saveDocument(d))
    assert.equal(compareCanvases(next.composite, canvas).max, 0)
    same(pixels(next.layers[0].canvas), pixels(raster))
    applyOperation(d, { op: 'editShape', id: l.id, color: '#304050', strokeWidth: 0 })
    const copy = verifySaved(d, saveDocument(d))
    assert.equal(copy.layers[0].gradientPhase, undefined)
    const p = pixels(copy.composite)
    assert.deepEqual(Array.from(p.slice(4 * 4000, 4 * 4001)), [48, 64, 80, 255])
  })
  test('dual dither rejects altered ' + (noise ? 'opacity' : 'frame') + ' pixels', () => {
    for (const where of ['cache', 'page']) {
      const { d } = dualRamp(noise, where)
      assert.equal(d.layers[0].gradientPhase, undefined, where)
    }
  })
}
