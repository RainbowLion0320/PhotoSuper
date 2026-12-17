import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createDocument as create,
  openDocument as open,
  applyOperation as edit,
  saveDocument as save,
  snapshot,
} from '../core/document.js'
import { layerFrame } from '../core/component-edit.js'
import { devicePlanes, separatedMode } from '../core/process-pixels.js'
import { verifySaved } from '../core/audit.js'
import { maxSample } from '../core/channel-bytes.js'
import { attachData } from '../core/precision.js'
import { makePattern, writePAT } from '../core/pattern-library.js'

const paper = { c: 0, m: 0, y: 0, k: 0 },
  black = { ...paper, k: 100 }
const edge = { l: 45, a: 105, b: -109 }
const ramp = (mode) => ({
  angle: 0,
  method: 'classic',
  stops: (mode === 'CMYK'
    ? [black, paper]
    : mode === 'Lab'
      ? [edge, { l: 70, a: -103, b: 119 }]
      : ['#000000', '#ffffff']
  ).map((color) => ({ color })),
})
const values = (d, l = d.layers.at(-1)) => {
  const p = layerFrame(l, d.depth)
  return separatedMode(d) ? devicePlanes(d, l, p) : [0, 1, 2].map((k) => p.data.filter((v, i) => i % 4 === k))
}
const reopen = (d) => verifySaved(d, save(d))
for (const [mode, depth] of [
  ['CMYK', 8],
  ['CMYK', 16],
  ['Lab', 8],
  ['Lab', 16],
  ['RGB', 16],
  ['RGB', 32],
]) {
  test(mode + ' ' + depth + ' raster gradients match the native fill cache across file saves', () => {
    const max = maxSample(depth)
    const d = create(1024, 12, '#888888', { mode, depth, psb: depth === 16 })
    const gradient = ramp(mode)
    edit(d, { op: 'gradient', id: 1, gradient })
    edit(d, { op: 'gradientLayer', gradient })
    const after = reopen(d)
    const actual = values(after, after.layers[0])
    assert.deepEqual(actual, values(after))
    if (mode === 'CMYK') for (const plane of actual.slice(0, 3)) assert.ok(plane.every((v) => v === max))
    if (depth > 8) assert.equal(new Set(actual[mode === 'CMYK' ? 3 : 0]).size, 1024)
  })
}
test('ink changes with identical display proxies survive edits, offsets and history snapshots', () => {
  const d = create(8, 7, null, { mode: 'CMYK', depth: 16 })
  const first = { c: 100, m: 100, y: 100, k: 70.3 },
    second = { ...first, k: 94.76 }
  edit(d, { op: 'fill', id: 1, color: first })
  const src = reopen(d),
    old = snapshot(src)
  edit(src, { op: 'move', id: 1, x: -2, y: 1 })
  const before = values(old).map((v) => v.slice())
  edit(src, { op: 'fill', id: 1, color: second, selection: { x: 1, y: 3, width: 2, height: 1 } })
  const after = reopen(src)
  const actual = values(after)
  assert.equal(after.layers[0].left, -2)
  assert.equal(after.layers[0].top, 0)
  assert.deepEqual(values(old), before)
  assert.notEqual(actual[3][3 * 10 + 3], before[3][0])
  assert.ok(Math.abs(actual[3][3 * 10 + 3] / 65535 - 0.0524) < 0.00002)
  for (let y = 0; y < 7; y++)
    for (let x = 0; x < 8; x++) {
      if (y === 2 && [3, 4].includes(x)) continue
      for (const [i, plane] of actual.entries()) assert.equal(plane[(y + 1) * 10 + x], before[i][y * 8 + x])
    }
})
test('blend in ink space and keep original coverage through bucket, rim and soft selection', () => {
  let d = create(42, 32, null, { mode: 'CMYK', depth: 16 })
  edit(d, { op: 'fill', id: 1, color: { ...paper, k: 50 }, opacity: 0.4 })
  d = reopen(d)
  edit(d, { op: 'fill', id: 1, color: { ...paper, k: 50 }, blendMode: 'multiply', preserveAlpha: true })
  const before = values(d)
  assert.ok(Math.abs(before[3][0] - 16384) <= 1)
  const selection = { x: 4, y: 3, width: 30, height: 26 }
  edit(d, { op: 'bucket', id: 1, x: 8, y: 9, color: black, selection, preserveAlpha: true })
  edit(d, {
    op: 'strokeSelection',
    id: 1,
    selection,
    position: 'inside',
    width: 2,
    color: paper,
    preserveAlpha: true,
  })
  edit(d, {
    op: 'fill',
    id: 1,
    color: paper,
    preserveAlpha: true,
    selection: { x: 12, y: 10, width: 3, height: 1, mask: Uint8Array.of(0, 127, 255) },
  })
  const e = reopen(d)
  const [c, m, y, k] = values(e)
  for (const v of [c, m, y]) assert.ok(v.every((value) => value === 65535))
  assert.equal(k[3 * 42 + 4], 65535)
  assert.deepEqual([...k.slice(10 * 42 + 12, 10 * 42 + 15)], [0, 127 * 257, 65535])
  const p = layerFrame(e.layers[0], 16)
  assert.ok(p.data.every((v, i) => i % 4 !== 3 || v === 26214))
  assert.throws(() => edit(e, { op: 'fill', id: 1, blendMode: 'clear', preserveAlpha: true }), /锁定/)
})
test('linear HDR edits keep samples outside the display gamut and retain hidden color', () => {
  const d = create(3, 1, null, { depth: 32 })
  const data = Float32Array.of(-1, 3, 5, 1, 0.25, 0.1, 4, 0.5, 1.4, 2, -3, 0)
  attachData(d.layers[0].canvas, { width: 3, height: 1, data })
  const selection = { x: 0, y: 0, width: 1, height: 1 }
  edit(d, { op: 'fill', id: 1, selection, color: '#ffffff', opacity: 0.5 })
  const p = layerFrame(d.layers[0], 32)
  assert.deepEqual([...p.data.slice(0, 4)], [0, 2, 3, 1])
  assert.deepEqual(p.data.slice(4), data.slice(4))
  assert.deepEqual(layerFrame(reopen(d).layers[0], 32).data, p.data)
  edit(d, { op: 'fill', id: 1, selection, blendMode: 'clear', opacity: 0.25 })
  assert.deepEqual([...layerFrame(d.layers[0], 32).data.slice(0, 4)], [0, 2, 3, 0.75])
})
test('area aliases resolve before native sampling and preserve non-byte pattern values', () => {
  const d = create(4, 2, null, { depth: 32 })
  const samples = Float32Array.of(-0.25, 0.003, 1.35, 1, 0.4156, 0.1286, 0.0123, 1)
  const bytes = writePAT([makePattern(2, 1, samples, 'precision')])
  edit(d, { op: 'pattern', action: 'import', bytes })
  edit(d, { op: 'fill', id: 1, patternId: '@last' })
  const p = layerFrame(reopen(d).layers[0], 32)
  for (let i = 0; i < p.data.length; i++) assert.ok(Math.abs(p.data[i] - samples[i % 8]) < 1e-6)
})
test('paint rejects wrong color spaces, mismatched axes, and ink values on masks', () => {
  const d = create(20, 12, '#113355', { mode: 'CMYK' })
  const before = save(d)
  for (const color of [edge, { ...black, c: 101 }, { m: 12 }, { ...paper, x: 9 }]) {
    assert.throws(() => edit(d, { op: 'fill', id: 1, color }))
    assert.throws(() => edit(d, { op: 'gradient', id: 1, color, end: black }))
  }
  assert.throws(() => edit(d, { op: 'bucket', id: 1, target: 'mask', color: black, x: 5, y: 2 }))
  assert.deepEqual(save(d), before)
  assert.ok(open(before))
})
