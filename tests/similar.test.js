import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createDocument as create, applyOperation as edit, saveDocument as save } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { coverageBytes } from '../core/selection-mask.js'
import { wandRegion } from '../core/wand.js'
import { exactColors } from '../core/selection-range.js'
import { plateSamples } from '../core/channels.js'

function row(samples, mask, opts = {}, depth = 8) {
  const d = { width: samples.length, height: 1 }
  const seed = { x: 0, y: 0, width: mask.length, height: 1, mask: Uint8ClampedArray.from(mask) }
  const image =
    depth === 8
      ? { ...d, data: new Uint8ClampedArray(samples.flatMap((v) => (Array.isArray(v) ? v : [v, v, v, 255]))) }
      : { ...d, depth, left: 0, top: 0, plane: Float32Array.from(samples) }
  const result = wandRegion(
    d,
    null,
    { kind: 'similar', tolerance: 0, antialias: false, ...opts },
    image,
    seed,
  )
  return [...coverageBytes(result, d)]
}

test('Similar trims both extremes in a ten-pixel reference but keeps the original selection', () => {
  const source = [0, 100, 100, 100, 100, 110, 110, 110, 110, 255, 0, 100, 105, 110, 255]
  const full = Array(10).fill(255)
  assert.deepEqual(row(source, full), [...full, 0, 255, 255, 255, 0])
  assert.deepEqual(row(source, full, { colorMatch: 'channels' }), [...full, 255, 255, 0, 255, 255])
})

test('Sample coverage and opacity determine eligibility together, independently from connectivity', () => {
  const source = [12, [200, 200, 200, 160], 12, 200, 12]
  assert.deepEqual(row(source, [255, 200]), [255, 200, 255, 0, 255])
  assert.deepEqual(row(source, [255, 204]), [255, 255, 255, 255, 255])
  assert.deepEqual(row(source, [255, 120], { kind: 'grow' }), [255, 120, 0, 0, 0])
  assert.deepEqual(row([12, 14, 90], [255, 60], { antialias: true }), [255, 190, 0])
  assert.deepEqual(row([[100, 10, 5, 0], 12, [45, 67, 99, 0]], [255]), [255, 0, 255])
})

test('HDR similarity represents highlights above white and supports exact signed channels', () => {
  const sample = [1, 1.1, 2, 4, 8, 16, 20]
  assert.deepEqual(row(sample, [255], { tolerance: 65 }, 32), [255, 255, 255, 0, 0, 0, 0])
  assert.deepEqual(row([16, 32, 8], [255], {}, 32), [255, 255, 0])
  assert.deepEqual(row([-0.5, -0.6, -0.5], [255], { colorMatch: 'channels' }, 32), [255, 0, 255])
})

test('Exact swatch tables keep whole tuples across collisions and growth', () => {
  for (const [mode, depth] of [
    ['CMYK', 16],
    ['RGB', 8],
    ['RGB', 32],
    ['Grayscale', 32],
  ]) {
    const colors = exactColors({ mode, depth })
    const tuple = (i) => (depth === 32 ? [Math.fround(i * 1e-42), -1, 0.125, 1] : [i & 255, i >> 8, 150, i])
    for (let i = 0; i < 12000; i += 2) colors.insert(...tuple(i))
    for (let i = 0; i < 12000; i++) assert.equal(colors.has(...tuple(i)), !(i % 2))
    if (mode === 'CMYK') assert.equal(colors.has(2, 0, 150, 6), false)
  }
})

test('A merged native selection can be grown, expanded across a gap and saved intact in PSB', () => {
  const d = create(60, 20, null, { mode: 'CMYK', depth: 16, psb: true })
  const select = (kind, opts = {}) => edit(d, { op: 'select', kind, id: 1, ...opts })
  const params = { colorMatch: 'channels', tolerance: 0, merged: true }
  assert.throws(() => select('grow', params), /请先建立选区/)
  for (const x of [0, 20, 40])
    edit(d, {
      op: 'fill',
      id: 1,
      color: { mode: 'CMYK', depth: 16, channels: [0, 0, 0, x === 20 ? 99 : 98] },
      selection: { x, y: 0, width: 20, height: 20 },
    })
  select('rectangle', { x: 4, y: 6, width: 2, height: 2 })
  for (const bad of [{ colorMatch: 'unknown' }, { merged: 1 }, { antialias: 'false' }, { tolerance: 0.75 }])
    assert.throws(() => select('similar', bad), /颜色匹配|布尔|整数/)
  select('grow', params)
  assert.equal(d.selection.width, 20)
  select('similar', params)
  assert.equal(d.selection.width, 60)
  edit(d, { op: 'saveSelection', name: 'Exact' })
  const e = verifySaved(d, save(d))
  const plane = plateSamples(e, 0)
  for (let i = 0; i < plane.length; i++) assert.equal(plane[i], i % 60 >= 20 && i % 60 < 40 ? 0 : 65535)
})
