import test from 'node:test'
import assert from 'node:assert/strict'
import { readPsd } from 'ag-psd'
import { hdrCard } from './hdr-fixture.js'
import {
  createDocument,
  openDocument,
  saveDocument,
  renderDocument,
  applyOperation as act,
} from '../core/document.js'
import { renderTile, renderPrecise } from '../core/compositor.js'
import { nativeData } from '../core/precision.js'
import { boxFor } from '../core/planes.js'
import { expandCoverage, coverageDistance } from '../core/distance.js'

const close = (actual, expected, delta = 2e-6) => {
  assert.equal(actual.length, expected.length)
  for (let i = 0; i < expected.length; i++)
    assert.ok(Math.abs(actual[i] - expected[i]) <= delta, `${i}: ${actual[i]} vs ${expected[i]}`)
}
const sample = (d, x = 0) => [
  ...renderDocument({ ...d, recompose: true })
    .getContext('2d')
    .getImageData(x, 0, 1, 1).data,
]
const paint = (color, width = 2) => createDocument(width, 1, color).layers[0]
const ink = (r, g, b) => [r, g, b].map((x) => (x / 255) ** 2.2)
for (const psb of [false, true])
  test(
    'Linear composition survives source preservation, exposure and live fills in ' + (psb ? 'PSB' : 'PSD'),
    () => {
      const d = hdrCard(psb)
      const bytes = saveDocument(d),
        reopened = openDocument(bytes)
      const raw = readPsd(bytes, { useImageData: true })
      close(
        Object.values(raw.children[2].vectorFill.color),
        ink(64, 128, 192).map((v) => 255 * v),
      )
      close(
        Object.values(raw.children[3].vectorFill.colorStops[0].color),
        ink(32, 160, 64).map((v) => v * 255),
      )
      assert.deepEqual(reopened.layers[2].vectorFill.color, { r: 64, g: 128, b: 192 })
      const precise = renderPrecise(d)
      const result = renderPrecise({ ...reopened, recompose: true })
      close(result.data, precise.data)
      close(nativeData(reopened.composite).data, precise.data)
      const point = (x) => [...result.data.slice(4 * x, 4 * x + 4)]
      close(point(0), [...[-0.0625, 0.25, 2].map((v) => (2 * (v * 127 + 128)) / 255), 1])
      close(point(34), [...ink(64, 128, 192).map((v) => 2 * v), 1])
      close(point(64), [...ink(32, 160, 64).map((v) => 2 * v), 1])
      close(point(100), [-0.125, 0.5, 4, 1])
      close(sample(d, 100), [0, 186, 255, 255], 1)
      act(reopened, {
        op: 'editAdjustment',
        id: reopened.layers.at(-1).id,
        kind: 'exposure',
        settings: { exposure: -1 },
      })
      const updated = openDocument(saveDocument(reopened))
      close([...nativeData(updated.composite).data.slice(-4)], [-0.03125, 0.125, 1, 1])
    },
  )
test('A clipping stack on an adjustment or pass-through group preserves coverage on transparent edges', () => {
  const d = createDocument(2, 1)
  const base = { ...paint('#ff0000', 1), opacity: 128 / 255 }
  const clip = { ...paint('#0000ff'), clipping: true }
  for (const stack of [
    [base, { adjustment: { type: 'invert' } }],
    [{ children: [base], blendMode: 'pass through' }],
  ]) {
    d.layers = [...stack, clip]
    assert.deepEqual(sample(d), [0, 0, 255, 128])
    assert.deepEqual(sample(d, 1), [0, 0, 0, 0])
  }
  let children = [base]
  for (let k = 0; k < 28; k++) children = [{ children, blendMode: 'pass through' }, { ...clip }]
  d.layers = [paint('#ffffff'), ...children]
  close(sample(d), [127, 127, 255, 255], 1)
  assert.deepEqual(sample(d, 1), [255, 255, 255, 255])
})
test('Knockout reaches only the appropriate lower surface in isolated and pass-through groups', () => {
  const d = createDocument(2, 1)
  for (const mode of ['pass through', 'normal'])
    for (const depth of [1, 2]) {
      const cut = { ...paint('#000000', 1), knockout: true, knockoutDepth: depth, fillOpacity: 0 }
      d.layers = [
        { ...paint('#ff0000'), background: true },
        paint('#00ff00'),
        { children: [paint('#0000ff'), cut], blendMode: mode },
      ]
      assert.deepEqual(
        sample(d),
        mode === 'pass through' && depth === 2 ? [255, 0, 0, 255] : [0, 255, 0, 255],
      )
      assert.deepEqual(sample(d, 1), [0, 0, 255, 255])
    }
})
test('Subpixel dilation and glow respect partial contours, empty seeds and off-center tile bounds', () => {
  const a = new Float32Array(11 * 7)
  a[2 * 11 + 4] = 0.375
  const q = expandCoverage(a, 11, 7, 3)
  close([q[2 * 11 + 1], q[2 * 11 + 7], q[5 * 11 + 4]], [0.375, 0.375, 0.375])
  const dist = coverageDistance(a, 11, 7)
  close([dist[2 * 11 + 4], dist[3 * 11 + 5], dist[5 * 11 + 8]], [0.625, Math.SQRT2 + 0.625, 5.625])
  assert.equal(coverageDistance(new Float32Array(3), 3, 1)[0], Infinity)
  const d = createDocument(540, 38)
  const id = act(d, { op: 'rect', x: 502, y: 11, width: 13, height: 19, color: '#22bbaa' })
  for (const kind of ['stroke', 'dropShadow', 'outerGlow']) act(d, { op: 'effect', id, kind })
  const field = renderTile(d, boxFor(472, 0, 68, 38))
  for (const [x, w] of [
    [472, 40],
    [512, 28],
  ]) {
    const tile = renderTile(d, boxFor(x, 0, w, 38))
    for (let y = 0; y < 38; y++) {
      const j = 4 * (y * 68 + x - 472)
      close(tile.subarray(4 * w * y, 4 * w * (y + 1)), field.subarray(j, j + 4 * w))
    }
  }
})
