import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import '../cli/engine.js'
import { featherKernel, featherReach } from '../core/mask-feather.js'
import { maskPlane, boxFor } from '../core/planes.js'
import { surface, saveDocument, openDocument, renderDocument } from '../core/document.js'
import { featherCards } from './byte-feather.js'

test('8-bit feather, density and edge extension match the 31 Photoshop reference planes', () => {
  const images = new Map()
  for (const { file, d } of featherCards()) {
    const saved = openDocument(saveDocument(d))
    const c = renderDocument({ ...saved, recompose: true })
    const p = c.getContext('2d').getImageData(0, 0, 256, 192).data
    images.set(file, Buffer.from(p.filter((v, i) => i % 4 === 0)))
  }
  const hash = createHash('sha256')
  for (const file of [...images.keys()].sort()) hash.update(file).update(images.get(file))
  assert.equal(hash.digest('hex'), 'ec2694f0193d86f23948ce84e013a514a5fc20bfab85744b085124cc887014d7')
})

test('legacy 8-bit mask boxes divide a complete area with the early integer bias', () => {
  const w = 81
  const canvas = surface(w, w), c = canvas.getContext('2d')
  const im = c.createImageData(w, w)
  const source = Uint8Array.from({ length: w * w }, (_, i) => (i * 111 + (i >> 2)) & 255)
  source.forEach((v, i) => im.data.set([v, v, v, 255], 4 * i))
  c.putImageData(im, 0, 0)
  for (const [radius, widths] of [[3, [3, 2, 2, 1]], [6, [6, 5, 5, 2]]]) {
    let a = source
    for (const r of widths) {
      const area = (2 * r + 1) ** 2
      const out = new Uint8Array(a.length)
      for (let y = r; y < w - r; y++) for (let x = r; x < w - r; x++) {
        let value = Math.floor(area / 2) - 1
        for (let i = y - r; i <= y + r; i++)
          for (let j = x - r; j <= x + r; j++) value += a[i * w + j]
        out[y * w + x] = Math.floor(value / area)
      }
      a = out
    }
    for (const version of ['CS5', 'CC 2017']) {
      const l = { mask: { canvas, userMaskFeather: radius } }
      const typeDoc = { depth: 8, versionInfo: { readerName: 'Adobe Photoshop ' + version } }
      const tile = maskPlane(l, { ...boxFor(20, 20, 40, 40), typeDoc })
      for (let i = 0; i < tile.length; i++)
        assert.equal(Math.round(255 * tile[i]), a[(20 + Math.floor(i / 40)) * w + 20 + i % 40])
    }
  }
})

test('CC 2017 vector feather reads the outer tap without changing pixel masks or new documents', () => {
  const versionInfo = { readerName: 'Adobe Photoshop CC 2017' }
  const rect = [[32, 0], [64, 0], [64, 64], [32, 64]]
  const knots = rect.map(([x, y]) => ({ points: [x, y, x, y, x, y] }))
  const layer = { vectorMask: { paths: [{ knots }] }, mask: { disabled: true, vectorMaskFeather: 2 } }
  const b = boxFor(26, 24, 7, 1)
  const edge = (l, box) => Array.from(maskPlane(l, box), (x) => Math.round(256 * x))
  const old = { ...b, typeDoc: { versionInfo } }
  assert.deepEqual(edge(layer, old), [1, 4, 12, 29, 60, 104, 152])
  assert.deepEqual(edge(layer, b), [0, 2, 9, 26, 56, 99, 157])
  const canvas = surface(32, 64)
  canvas.getContext('2d').fillStyle = 'white'
  canvas.getContext('2d').fillRect(0, 0, 32, 64)
  const pixel = { mask: { canvas, left: 32, top: 0, userMaskFeather: 2 } }
  assert.deepEqual(edge(pixel, old), edge(layer, b))
  assert.equal(featherReach(2, versionInfo.readerName), 6)
})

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
