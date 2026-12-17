import '../cli/engine.js'
import {
  createDocument as create,
  openDocument as open,
  saveDocument as save,
  applyOperation as edit,
  snapshot,
} from '../core/document.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { shapeInfo } from '../core/shape-edit.js'
import { shapeColor } from '../core/shape-color.js'
import { renderPrecise } from '../core/compositor.js'
import { scanPSD } from '../core/preserve.js'
import { editedPlanes } from '../core/process-pixels.js'

const cyan = { c: 100, m: 0, y: 0, k: 0 },
  black = { c: 0, m: 0, y: 0, k: 100 }
const warm = { l: 50, a: 127, b: -128 },
  gray = { l: 75, a: 0, b: 0 }
const rect = {
  op: 'shape',
  kind: 'rectangle',
  x: 6,
  y: 5,
  width: 13,
  height: 11,
  strokeWidth: 2,
  position: 'outside',
}
function tags(bytes, id) {
  const r = scanPSD(bytes).records.find((x) => x.id === id)
  return (name) => {
    const b = r.blocks.find((b) => b.key === name)
    assert.ok(b, name)
    return bytes.slice(b.start, b.end)
  }
}

test('live vector fills and strokes keep native channels in layer and merged images through re-edit', () => {
  for (const mode of ['CMYK', 'Lab'])
    for (const depth of [8, 16])
      for (const psb of [true, false]) {
        let d = create(30, 24, null, { mode, depth, psb })
        const press = mode === 'CMYK',
          max = depth === 8 ? 255 : 65535
        const color = press ? cyan : warm,
          strokeColor = press ? black : gray
        const fill = press ? [0, max, max, max] : depth === 8 ? [128, 254, 0] : [32768, 65279, 0]
        const edge = press ? [max, max, max, 0] : depth === 8 ? [191, 128, 128] : [49151, 32768, 32768]
        const id = edit(d, { ...rect, color, strokeColor })
        const check = (a, b) => {
          const { process } = renderPrecise(d, true)
          assert.deepEqual(
            process.map((p) => p[10 * 30 + 11]),
            a,
          )
          assert.deepEqual(
            process.map((p) => p[10 * 30 + 5]),
            b,
          )
        }
        const l = d.layers.at(-1)
        const planes = editedPlanes(l.canvas, d)
        const sample = (x) => planes.map((p) => p[(10 - l.top) * l.canvas.width + x - l.left])
        assert.deepEqual(sample(11), fill)
        assert.deepEqual(sample(5), edge)
        check(fill, edge)
        const bytes = save(d)
        d = open(bytes)
        check(fill, edge)
        assert.deepEqual(save(d), bytes)
        const info = shapeInfo(d, d.layers.at(-1))
        assert.deepEqual(info.nativeColor, color)
        assert.deepEqual(info.nativeStrokeColor, strokeColor)
        const before = snapshot(d)
        edit(d, { op: 'editShape', id, color: strokeColor, strokeColor: color })
        check(edge, fill)
        d = open(save(d))
        check(edge, fill)
        d = before
        check(fill, edge)
        edit(d, { op: 'editShape', id, x: 5 })
        const prev = tags(bytes, id),
          next = tags(save(d), id)
        for (const name of ['vscg', 'vstk']) assert.deepEqual(next(name), prev(name))
      }
})
test('color validation rejects foreign, incomplete, non-finite and extra native axes', () => {
  for (const [mode, values] of [
    ['RGB', [cyan, warm]],
    ['Grayscale', [cyan, warm]],
    ['Lab', [cyan, { ...warm, l: -1 }, { ...warm, b: 127.01 }, { ...warm, a: -128.01 }]],
    [
      'CMYK',
      [
        warm,
        { c: 0, m: 0, y: 0 },
        { ...cyan, k: 101 },
        { ...cyan, c: NaN },
        { ...cyan, y: Infinity },
        { ...cyan, a: 0 },
        { ...cyan, c: '42' },
      ],
    ],
  ]) {
    const d = create(20, 20, null, { mode })
    for (const color of values) assert.throws(() => shapeColor(d, color))
  }
  const prior = { c: 15.3526236, m: 13.7235215, y: 30.13828, k: 0 }
  assert.equal(shapeColor({ mode: 'CMYK', depth: 8 }, { c: 6.02, m: 5.38, y: 11.82, k: 0 }, prior), prior)
})
test('legacy RGB fill records survive an unrelated stroke edit and can explicitly adopt document ink', () => {
  for (const mode of ['CMYK', 'Lab']) {
    let d = create(32, 22, null, { mode, depth: 16 })
    const id = edit(d, { ...rect, color: '#6c7dfa' })
    d.layers.at(-1).vectorFill.color = { r: 108, g: 125, b: 250 }
    const raw = save(d)
    d = open(raw)
    const v = shapeInfo(d, d.layers.at(-1))
    assert.equal(v.color, '#6c7dfa')
    edit(d, { op: 'editShape', id, strokeWidth: 3 })
    assert.deepEqual(tags(save(d), id)('vscg'), tags(raw, id)('vscg'))
    edit(d, { op: 'editShape', id, color: v.nativeColor })
    const updated = open(save(d))
    const target = updated.layers.at(-1)
    assert.ok(!Object.hasOwn(target.vectorFill.color, 'r'))
    assert.deepEqual(shapeInfo(updated, target).nativeColor, v.nativeColor)
  }
})
