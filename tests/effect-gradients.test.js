import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { effectGradients } from './effect-gradients.js'
import { saveDocument, openDocument, renderDocument, surface } from '../core/document.js'
import { styleLayers } from '../core/styles.js'
import { gradientPixels, gradientSamples } from '../core/fills.js'
import { makeGeometry } from '../core/paths.js'

test('effect ramps at five orientations and long reflected frames reproduce Photoshop RGB planes', () => {
  const digest = createHash('sha256')
  for (const [file, doc] of effectGradients()) {
    const d = openDocument(saveDocument(doc))
    const canvas = renderDocument({ ...d, recompose: true })
    const rgba = canvas.getContext('2d').getImageData(0, 0, d.width, d.height).data
    const pixels = d.width * d.height
    const planes = Buffer.alloc(3 * pixels)
    for (let i = 0; i < pixels; i++)
      for (let k = 0; k < 3; k++) planes[k * pixels + i] = rgba[4 * i + k]
    digest.update(file).update(planes)
  }
  // Photoshop 27.4 layer visibility toggle and resave, independently
  // verified by tests/check-effect-gradients.py on 10,137,990 values.
  assert.equal(digest.digest('hex'), 'a95411227ec2094e58a6f86063fe126e8187888b66fe8edb62831fb0c96c5d4f')
})

test('CC 2018 converts classic effect stops to working levels before byte interpolation', () => {
  const stop = { r: 1.5, g: 3.5, b: 5.5 }
  const g = {
    type: 'solid',
    colorStops: [0, 1].map((location) => ({ location, midpoint: 0.5, color: stop })),
  }
  const read = (readerName) => {
    const doc = { depth: 8, mode: 'RGB', versionInfo: { readerName } }
    const lut = gradientSamples(g, doc, true)
    return Array.from(lut.slice(0, 3), (v) => Math.round(v * 65280))
  }
  assert.deepEqual(read('Adobe Photoshop CC 2018'), [383, 894, 1406])
  assert.deepEqual(read('Adobe Photoshop 2026'), [384, 896, 1408])
  assert.deepEqual(read('Adobe Photoshop CC 2017'), [383, 894, 1406])
})

test('aligned CS5 overlays measure the painted rectangle while modern shapes use the path', () => {
  const d = { width: 30, height: 20, mode: 'RGB', depth: 8 }
  const box = { x: 0, y: 0, w: 30, h: 20 }
  const canvas = surface(20, 14)
  canvas.getContext('2d').fillRect(2, 2, 16, 10)
  const gradient = {
    type: 'solid',
    colorStops: [0, 1].map((location) => ({
      location, midpoint: 0.5, color: { r: location * 255, g: 0, b: 0 },
    })),
  }
  const effect = { type: 'linear', angle: 0, gradient, align: true, opacity: 1 }
  const layer = {
    canvas, left: 4, top: 2, vectorFill: { type: 'color' },
    ...makeGeometry(d, { kind: 'rectangle', x: 4, y: 2, width: 20, height: 14 }),
    effects: { gradientOverlay: [effect] },
  }
  const sample = (readerName) => styleLayers(layer, box, { ...d, versionInfo: { readerName } }).inside[0].src
  const legacy = sample('Adobe Photoshop CS5')
  const modern = sample('Adobe Photoshop CS6')
  assert.notDeepEqual(legacy, modern)
  assert.deepEqual(legacy, gradientPixels(effect, box, { x: 6, y: 4, w: 16, h: 10 }, d, true))
  assert.deepEqual(modern, gradientPixels(effect, box, { x: 4, y: 2, w: 20, h: 14 }, d, true))
})
