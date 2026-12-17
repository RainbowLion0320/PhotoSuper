import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument,
  applyOperation as act,
  saveDocument,
  renderDocument,
  inspectDocument,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { tiledPattern } from '../core/pattern-sample.js'
import { patternPixels } from '../core/fills.js'
import { patternSampler } from '../core/paint-samples.js'

const stripe = {
  name: '交织',
  id: 'woven',
  bounds: { w: 2, h: 1, x: 0, y: 0 },
  data: Uint8Array.of(255, 20, 0, 255, 0, 80, 50, 255),
}
const reopen = (d) => verifySaved(d, saveDocument(d))
test('snap the sum of phase and anchor only on direct or rotated pattern passes', () => {
  const w = 16,
    h = 13,
    data = new Uint8Array(w * h * 4)
  for (let i = 0; i < w * h; i++) data.set([i * 19, i * 33, i * 5, 255], i * 4)
  const pattern = { bounds: { w, h }, data, id: 'test' }
  const sample = (scale, angle, x, y) => tiledPattern(pattern, scale, angle, x, y)(8, 7, [])
  for (const [scale, angle] of [
    [1, 0],
    [0.5, 0],
    [0.25, 0],
    [1.5, 37],
    [0.7, -27],
    [1, 90],
  ]) {
    assert.deepEqual(sample(scale, angle, 3.5, -2.5), sample(scale, angle, 4, -2))
    assert.deepEqual(sample(scale, angle, 3.7, -2.7), sample(scale, angle, 4, -3))
  }
  for (const scale of [0.13, 0.35, 0.7, 1.5, 2])
    assert.notDeepEqual(sample(scale, 0, 3.5, -2.5), sample(scale, 0, 4, -2))
  const fill = { type: 'pattern', id: 'test', phase: { x: 0.3, y: -0.7 } }
  const a = patternPixels(
    fill,
    { x: 8, y: 7, w: 1, h: 1 },
    { x: 3.3, y: -1.8 },
    { depth: 8, patterns: [pattern] },
  )
  assert.deepEqual(
    Array.from(a, (v) => Math.round(v * 255)),
    [...sample(1, 0, 4, -2).slice(0, 3), 255],
  )
  assert.deepEqual(fill.phase, { x: 0.3, y: -0.7 })
})

test('pattern percent, half scale seam and partial reductions match native sampling', () => {
  const data = new Uint8Array(25 * 26 * 4)
  for (let i = 0; i < data.length; i += 4) {
    const x = (i / 4) % 25,
      y = Math.floor(i / 100)
    data.set([8 * x, 8 * y, ((x + y) % 2) * 255, 255], i)
  }
  const pattern = { data, bounds: { w: 25, h: 26 } }
  const row = (scale, k, x, width) => {
    const sample = tiledPattern(pattern, scale, 0, 0, 0)
    return Array.from({ length: width }, (_, i) => Math.round(sample(i + x, 0, [])[k]))
  }
  assert.deepEqual(row(0.75, 2, 0, 5), [0, 170, 169, 0, 170])
  assert.deepEqual(row(0.666, 0, 0, 5), row(0.67, 0, 0, 5))
  assert.deepEqual(row(0.5, 0, 10, 6), [164, 180, 96, 12, 28, 44])
  assert.deepEqual(row(0.25, 0, 0, 4), [12, 44, 76, 108])
  assert.deepEqual(row(1.75, 2, 0, 8), [0, 145, 219, 74, 73, 218, 146, 0])
})
test('rotated repeats preserve native phase and fine checker contrast at fractional scales', () => {
  // Generated coordinate ramps with a 1 px checker in blue. Expected RGB
  // triplets were sampled on the corresponding Photoshop-rendered fill.
  for (const [w, scale, angle, dx, dy, first, next] of [
    [32, 1, 45, 0, 0, [14, 163, 10], [166, 248, 22]],
    [25, 1.75, 29, 0, 0, [35, 82, 123], [184, 81, 178]],
    [25, 1.75, -29, 0, 0, [91, 14, 114], [27, 142, 139]],
    [25, 1.75, 29, 5, 2, [19, 64, 107], [168, 62, 153]],
    [25, 0.625, 45, 0, 0, [25, 57, 129], [45, 172, 131]],
    [32, 1.5, 180, 3, -1, [180, 180, 128], [100, 212, 128]],
    [25, 1.25, 60, 0, 0, [181, 123, 126], [104, 46, 163]],
    [32, 0.35, 30, 0, 0, [190, 174, 128], [102, 231, 128]],
  ]) {
    const h = w === 25 ? 26 : 32
    const data = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) data.set([8 * x, 8 * y, ((x + y) % 2) * 255, 255], 4 * (y * w + x))
    const sample = tiledPattern({ data, bounds: { w, h } }, scale, angle, dx, dy)
    for (const [x, y, expected] of [
      [16, 12, first],
      [127, 54, next],
    ]) {
      const out = sample(x, y, [], 4)
      assert.equal(out[7], 1)
      for (let k = 0; k < 3; k++)
        assert.ok(Math.abs(Math.round(out[4 + k]) - expected[k]) <= 3, String([scale, angle, x, y, k]))
    }
  }
})
test('rotated transparent texels never bleed hidden RGB and cached sampling is repeatable', () => {
  const data = new Uint8Array(5 * 7 * 4)
  for (let i = 0; i < data.length; i += 4) data.set(i % 20 < 8 ? [255, 0, 0, 255] : [0, 255, 255, 0], i)
  const pattern = { data, bounds: { w: 5, h: 7 } }
  const sample = tiledPattern(pattern, 1.37, -25, 8, 4)
  let blended = 0
  for (let y = -20; y < 20; y++)
    for (let x = -20; x < 20; x++) {
      const rgba = sample(x, y, [])
      assert.deepEqual(sample(x, y, []), rgba)
      assert.equal(rgba[1] + rgba[2], 0)
      if (rgba[3] > 0 && rgba[3] < 1) {
        assert.equal(Math.round(rgba[0]), 255)
        blended++
      }
    }
  assert.ok(blended > 200)
})
test('Pattern placement at integer coordinates, minification and wrapped transparent neighbours', () => {
  const large = tiledPattern(stripe, 2, 0, 1, 0)
  assert.deepEqual(large(1, 0, []), [255, 20, 0, 1])
  assert.deepEqual(large(2, 0, []), [127.5, 50, 25, 1])
  assert.deepEqual(large(-1, 1, []), [0, 80, 50, 1])
  const transparent = { ...stripe, data: Uint8Array.of(255, 20, 0, 255, 0, 80, 50, 0) }
  assert.deepEqual(tiledPattern(transparent, 2, 0, 0, 0)(-1, 0, []), [255, 20, 0, 0.5])
  assert.deepEqual(tiledPattern(transparent, 0.25, 0, 0, 0)(-1, 0, []), [255, 20, 0, 128 / 255])
  const odd = {
    bounds: { w: 5, h: 1 },
    data: Uint8Array.from({ length: 20 }, (_, i) => (i % 4 === 3 ? 255 : i * 10)),
  }
  const small = tiledPattern(odd, 0.8, 0, -3, 1)
  for (const x of [-1, 0, 1, 2, 4]) assert.deepEqual(small(x, 2, []), small(x + 4, 2, []))
})
test('A brush, overlay and periodic fill share phase even across tile boundaries', () => {
  const d = { patterns: [stripe] }
  const f = patternSampler(d, { patternId: stripe.id, patternScale: 1.25, patternAngle: 35, offset: [8, 3] })
  const data = patternPixels(
    { pattern: { id: stripe.id }, scale: 1.25, angle: 35, phase: { x: 3, y: -3 } },
    { x: 508, y: 100, w: 12, h: 5 },
    { x: 5, y: 6 },
    d,
  )
  for (let i = 0; i < 60; i++) {
    const v = f(508 + (i % 12), 100 + Math.floor(i / 12), [])
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(v[k] / 255 - data[i * 4 + k]) < 1e-6)
  }
})
test('adding a pattern style preserves the implicit canvas anchor of existing masked content', () => {
  const d = createDocument(40, 26, '#777777')
  d.patterns = [stripe]
  const selection = { x: 3, y: 4, width: 24, height: 10 }
  const id = act(d, { op: 'patternLayer', patternId: stripe.id, selection })
  const sample = (doc) => [
    ...renderDocument({ ...doc, recompose: true })
      .getContext('2d')
      .getImageData(5, 8, 1, 1).data,
  ]
  const before = sample(d)
  assert.equal(d.layers.at(-1).referencePoint, undefined)
  assert.deepEqual(before, [0, 80, 50, 255])
  act(d, { op: 'effect', id, kind: 'patternOverlay', patternId: stripe.id, opacity: 0 })
  assert.deepEqual(sample(d), before)
  const out = reopen(d)
  out.patterns = [stripe]
  assert.deepEqual(out.layers.at(-1).referencePoint, { x: 0, y: 0 })
  assert.deepEqual(sample(out), before)
  act(out, { op: 'move', id, x: 4, y: 4 })
  assert.deepEqual(sample(out), [255, 20, 0, 255])
})
test('Moving an image updates fxrp without rewriting the pattern descriptor or moving a canvas-anchored overlay', () => {
  const initial = createDocument(40, 26, '#777777')
  initial.patterns = [stripe]
  const op = { op: 'effect', id: 1, kind: 'patternOverlay', patternId: stripe.id, phaseX: 1, phaseY: 2 }
  act(initial, op)
  const sample = (d) => [
    ...renderDocument({ ...d, recompose: true })
      .getContext('2d')
      .getImageData(5, 8, 1, 1).data,
  ]
  assert.deepEqual(sample(initial), [255, 20, 0, 255])
  // The raw pattern table is supplied separately to isolate the effect's own record.
  const d = reopen(initial)
  d.patterns = [stripe]
  assert.equal(inspectDocument(d).layers[0].effects[0].phaseX, 1)
  act(d, { op: 'move', id: 1, x: 3, y: 4 })
  assert.deepEqual(sample(d), [0, 80, 50, 255])
  const moved = reopen(d)
  assert.deepEqual(moved.layers[0].referencePoint, { x: 3, y: 4 })
  moved.patterns = [stripe]
  act(moved, { ...op, align: false })
  assert.deepEqual(sample(moved), [255, 20, 0, 255])
  const frozen = reopen(moved)
  assert.equal(frozen.layers[0].effects.patternOverlay.align, false)
  act(frozen, { op: 'rotateCanvas', angle: 90 })
  assert.deepEqual(reopen(frozen).layers[0].referencePoint, { x: 22, y: 3 })
})
