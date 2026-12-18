import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { grainCards } from './gradient-grain.js'
import { createDocument, applyOperation, saveDocument, openDocument, surface } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { compositePlanes, unpackRows } from '../core/merged.js'
import { detectGradientPhases } from '../core/gradient-dither.js'
import { attachData, decodeLinear } from '../core/precision.js'
import { fillPixels } from '../core/fills.js'
import { grayStop } from '../core/gradient-device.js'

// Digest every uncompressed plate checked by check-gradient-grain.py
// against actual Photoshop 27.4 saves, including alpha and HDR headroom.
test('seeded color and alpha grain survive an uncached redraw at all three channel depths', () => {
  const first = createHash('sha256'),
    second = createHash('sha256')
  function update(hash, file, bytes) {
    hash.update(file)
    const scan = scanPSD(bytes)
    for (const plane of compositePlanes(bytes, scan).list)
      hash.update(unpackRows(plane, (scan.width * scan.depth) / 8, scan.height, scan.psb))
  }
  let count = 0
  for (const [{ file, mode }, d] of grainCards()) {
    const bytes = saveDocument(d)
    update(first, file, bytes)
    const doc = openDocument(bytes)
    assert.deepEqual(saveDocument(doc), bytes)
    const l = doc.layers.at(-1)
    if (mode === 'Grayscale') assert.ok(l.vectorFill.colorStops.every((s) => 'k' in s.color))
    l.canvas = undefined
    l.forceVector = true
    applyOperation(doc, { op: 'rebuildComposite' })
    update(second, file, saveDocument(doc))
    count++
  }
  assert.equal(count, 150)
  const expected = '72ae5a3e34439b2444a83cb642548a2e2f6750bdd07b9047de0b0b72f95431db'
  assert.equal(first.digest('hex'), expected)
  assert.equal(second.digest('hex'), expected)
})

const F = Math.fround
const phases = [12269, 3517, 516]
function legacy(mode, width = 39, height = 13) {
  let seed = 131072
  const grain = Uint8Array.from({ length: 16386 }, () => {
    seed = (seed * 16807) % 2147483647
    return seed >>> 23
  }).subarray(2)
  const data = new Float32Array(width * height * 4)
  for (let j = 0; j < width * height; j++) {
    const x = j % width,
      y = (j - x) / width
    for (let k = 0; k < 3; k++) {
      const start = phases[mode === 'RGB' ? k : 0]
      const n = grain[((start + y * width) % 12281) + x]
      const raw = F(n * F(1 / 8355840))
      data[j * 4 + k] = F(1 - F(1 - raw))
    }
    data[j * 4 + 3] = 1
  }
  const vectorFill = {
    type: 'solid',
    style: 'linear',
    angle: 0,
    scale: 1,
    align: false,
    dither: true,
    colorStops: [0, 1].map((location) => ({
      location,
      midpoint: 0.5,
      color: mode === 'Grayscale' ? { k: 255 } : { r: 0, g: 0, b: 0 },
    })),
    opacityStops: [0, 1].map((location) => ({ location, midpoint: 0.5, opacity: 1 })),
  }
  const layer = { opacity: 1, blendMode: 'normal', fillOpacity: 1, vectorFill }
  const composite = attachData(surface(width, height), { width, height, data })
  const doc = {
    width,
    height,
    mode,
    depth: 32,
    layers: [layer],
    compatibility: { editable: true },
    composite,
  }
  return { doc, layer, data }
}

test('old float ramps recover only the period starts and recompute every tile independently', () => {
  for (const mode of ['RGB', 'Grayscale']) {
    const { doc, layer, data } = legacy(mode)
    detectGradientPhases(doc)
    assert.deepEqual(layer.floatGradientPhase.starts, mode === 'RGB' ? phases : [phases[0]])
    const expected = data.slice()
    data.fill(1)
    const region = { x: 9, y: 0, w: 24, h: 10 }
    const ramp = layer.vectorFill
    const pixels = fillPixels(ramp, layer, region, doc)
    for (let j = 0; j < region.w * region.h; j++) {
      const pos = Math.floor(j / region.w) * doc.width + region.x + (j % region.w)
      for (let k = 0; k < 3; k++)
        assert.equal(F(1 - F(1 - F(decodeLinear(pixels[j * 4 + k])))), expected[pos * 4 + k])
    }
    const fresh = { ...ramp }
    assert.deepEqual(fillPixels(fresh, layer, region, doc), fillPixels(fresh, {}, region, doc))
    const resized = { ...doc, width: 91 }
    assert.deepEqual(fillPixels(ramp, layer, region, resized), fillPixels(ramp, {}, region, resized))
  }
})

test('short, corrupt, missing or translucent references cannot supply a legacy grain hint', () => {
  const corrupt = legacy('RGB'),
    missing = legacy('RGB'),
    translucent = legacy('RGB')
  corrupt.data[corrupt.data.length - 2] += 1 / 65536
  missing.doc.compositeIncomplete = true
  translucent.data[translucent.data.length - 1] = 0.6
  for (const fixture of [legacy('RGB', 3, 3), corrupt, missing, translucent]) {
    detectGradientPhases(fixture.doc)
    assert.equal(fixture.layer.floatGradientPhase, undefined)
  }
})

test('gray fills convert foreign RGB via lightness and preserve imported colors while moving a stop', () => {
  const d = createDocument(48, 16, null, { mode: 'Grayscale', depth: 16 })
  const stops = ['#ff0000', '#00ff00', '#0000ff'].map((color) => ({ color }))
  const id = applyOperation(d, { op: 'gradientLayer', gradient: { stops, angle: 0 } })
  const l = d.layers.at(-1)
  const values = l.vectorFill.colorStops.map((s) => 1 - s.color.k / 255)
  const native = [0.3707352876663208, 0.802743673324585, 0.15709567070007324]
  assert.deepEqual(
    values.map((v) => Math.round(v * 32768)),
    native.map((v) => Math.round(v * 32768)),
  )
  const red = { r: 255, g: 0, b: 0 }
  assert.ok(Math.abs(1 - grayStop(d, red).k / 255 - native[0]) < 6e-8)
  l.vectorFill.colorStops[0].color = red
  applyOperation(d, {
    op: 'gradientLayer',
    id,
    gradient: { stops: [{ color: '#ff0000', offset: 0.1 }, stops[1], stops[2]] },
  })
  assert.deepEqual(d.layers.at(-1).vectorFill.colorStops[0].color, red)
})
