import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  snapshot,
} from '../core/document.js'
import { renderRegion } from '../core/compositor.js'
import { deviceBrush } from '../core/brush-device.js'
import { sampleColors } from '../core/measurements.js'
import { layerFrame } from '../core/component-edit.js'
import { devicePlanes, separatedMode } from '../core/process-pixels.js'
import { verifySaved } from '../core/audit.js'
const reopen = (d) => verifySaved(d, save(d))
const cases = [
  ['CMYK', 8, [1, 2, 3, 75]],
  ['CMYK', 16, [14, 1737, 18, 778]],
  ['Lab', 8, [63, 230, 18]],
  ['Lab', 16, [34567, 111, 45678]],
  ['RGB', 16, [123, 567, 33333]],
  ['RGB', 32, [-1.25, 0.018, 2.78]],
  ['Grayscale', 16, [30927]],
  ['Grayscale', 32, [0.35799]],
]
const thumb = (d) =>
  renderRegion(d, { x: 0, y: 0, width: d.width, height: d.height })
    .getContext('2d')
    .getImageData(0, 0, d.width, d.height).data
function raw(d, x, y) {
  const l = d.layers.at(-1)
  const p = layerFrame(l, d.depth)
  const j = (y - l.top) * p.width + x - l.left
  return separatedMode(d)
    ? devicePlanes(d, l, p).map((plane) => plane[j])
    : [...p.data.slice(4 * j, 4 * j + (d.mode === 'RGB' ? 3 : 1))]
}
for (const [mode, depth, list] of cases) {
  const channels = depth === 32 ? list.map(Math.fround) : list
  const color = { mode, depth, channels }
  test(mode + ' ' + depth + ' sampled paint survives native brush, legacy line and erasure', () => {
    const d = create(98, 48, '#ffffff', { mode, depth })
    edit(d, { op: 'fill', id: 1, color, selection: { x: 6, y: 5, width: 30, height: 29 } })
    const e = reopen(d)
    const sample = sampleColors(e, [{ x: 17, y: 22 }], 5)[0]
    assert.deepEqual(sample.pixelColor, color)
    const p = {
      op: 'stroke',
      id: 1,
      color: sample.pixelColor,
      size: 13,
      points: [
        [52, 7],
        [84, 7],
      ],
    }
    edit(e, p)
    edit(e, {
      ...p,
      brush: { shape: 'pencil' },
      points: [
        [52, 28],
        [82, 28],
      ],
    })
    edit(e, { ...p, brush: { opacity: 0.5 }, erase: true, size: 5, points: [[64, 28]] })
    const f = reopen(e)
    for (const [x, y] of [
      [19, 20],
      [56, 7],
      [64, 28],
      [79, 28],
    ])
      assert.deepEqual(raw(f, x, y), channels)
    const m = depth === 32 ? 1 : depth === 16 ? 65535 : 255
    assert.ok(Math.abs(layerFrame(f.layers[0], depth).data[(28 * 98 + 64) * 4 + 3] / m - 0.5) < 0.002)
  })
  test(mode + ' ' + depth + ' live preview and final pressure brush agree across dirty tile updates', () => {
    const d = create(282, 53, '#ffccaa', { mode, depth })
    edit(d, { op: 'move', id: 1, x: -3, y: 2 })
    const old = thumb(d)
    const points = [
      [1, 6, 0.1],
      [72, 14, 0.8],
      [123, 22, 0.67],
      [139, 35, 0.52],
      [196, 43, 0.6],
      [280, 30, 1],
    ]
    const o = {
      op: 'stroke',
      id: 1,
      color,
      size: 25,
      points,
      brush: { pressureOpacity: true, opacity: 0.61, flow: 0.84, hardness: 0.56 },
      selection: {
        x: 12,
        y: 8,
        width: 270,
        height: 40,
        mask: Uint8Array.from({ length: 270 * 40 }, (_, i) => 55 + (i % 200)),
      },
    }
    const live = snapshot(d),
      l = live.layers[0]
    const field = deviceBrush(d, d.layers[0], o, false)
    Object.assign(l, { left: field.box.left, top: field.box.top, canvas: field.preview() })
    for (const pt of points) {
      field.add(pt)
      field.draw(true)
    }
    field.finish()
    field.draw(true)
    const e = snapshot(d)
    edit(e, o)
    assert.deepEqual(thumb(live), thumb(e))
    assert.deepEqual(thumb(d), old)
    assert.notDeepEqual(thumb(e), old)
    assert.deepEqual(raw(live, 123, 22), raw(e, 123, 22))
  })
}
test('an RGB preview shares only the original input with its commit and cannot alter history', () => {
  const doc = create(360,240,'#285396')
  const layer = doc.layers[0], strokeFrames = new WeakMap()
  const original = save(doc)
  const stroke = { op:'stroke',id:layer.id,color:'#da934a',size:41,
    points:[[17,20],[106,107],[155,99],[247,201]],brush:{smoothing:.45,seed:133} }
  const live = deviceBrush(doc,layer,stroke,false,undefined,strokeFrames)
  const preview = live.preview()
  const input = strokeFrames.get(layer.canvas)
  assert.equal(input.data.length,4*doc.width*doc.height)
  for (const p of stroke.points) {
    live.add(p)
    live.draw(true)
  }
  live.finish()
  live.draw(true)
  // Painting must be replayed from the input, even if the presentation
  // buffer has been changed since the last pointer event.
  layerFrame({canvas:preview},8).data.fill(0)
  const cached = snapshot(doc), regular = snapshot(doc)
  edit(cached,stroke,{strokeFrames})
  edit(regular,stroke)
  assert.equal(strokeFrames.get(layer.canvas),input)
  assert.deepEqual(save(cached),save(regular))
  assert.notDeepEqual(thumb(cached),thumb(doc))
  const erase = {...stroke,erase:true}
  edit(cached,erase,{strokeFrames})
  edit(regular,erase)
  assert.deepEqual(save(cached),save(regular))
  assert.deepEqual(save(doc),original)
})

test('reject a malformed device color before changing a stroke or selection', () => {
  const d = create(24, 24, '#aaaaaa', { mode: 'CMYK', depth: 16 })
  const a = save(d)
  const original = { mode: 'CMYK', depth: 16, channels: [1, 2, 3, 4] }
  for (const patch of [
    { mode: 'RGB' },
    { depth: 8 },
    { channels: [1, 2, 3] },
    { channels: [1, 2, 3, 4.5] },
    { channels: [4, 3, -3, 1] },
    { extra: 2 },
  ]) {
    const color = { ...original, ...patch }
    assert.throws(() => edit(d, { op: 'stroke', color, id: 1, size: 10, points: [[3, 5]] }))
    assert.throws(() => edit(d, { op: 'fill', color, id: 1 }))
  }
  assert.deepEqual(save(d), a)
})
