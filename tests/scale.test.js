import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  applyOperation as run,
  createDocument,
  saveDocument,
  renderDocument,
  locate,
  snapshot,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { nativeData, attachData, normalizedOutput } from '../core/precision.js'
import { sampleField } from '../core/warp-map.js'
import { scaleJob, preparedScale } from '../core/content-scale.js'
import { carve, sampleSeams } from '../core/seam-carving.js'
import { userMask } from '../core/user-mask.js'
import { scanPSD } from '../core/preserve.js'
import { plateSamples } from '../core/channels.js'

function saved(d) {
  return verifySaved(d, saveDocument(d))
}
function photo(depth = 8) {
  const d = createDocument(96, 60, '#1d2f58', { depth })
  const g = d.layers[0].canvas.getContext('2d')
  g.fillStyle = '#f7aa3a'
  g.fillRect(32, 13, 31, 33)
  return d
}
const rect = { op: 'select', kind: 'rectangle', x: 31, y: 12, width: 33, height: 35 }
const op = { op: 'contentScale', scope: 'layer', id: 1, resizeCanvas: true }
function count(c) {
  const p = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
  let n = 0
  for (let k = 0; k < p.length; k += 4) if (p[k] > 180) n++
  return n
}
test('Both carving orders preserve a protected rectangle and all pixel values during shrink and expansion', () => {
  for (const order of ['width', 'height', 'auto'])
    for (const [width, height] of [
      [50, 40],
      [128, 87],
      [46, 77],
    ]) {
      const d = photo()
      run(d, rect)
      run(d, { ...op, width, height, order, protect: 'selection' })
      const a = saved(d)
      assert.deepEqual([a.width, a.height], [width, height])
      assert.equal(count(renderDocument(a)), 31 * 33)
      assert.deepEqual([a.layers[0].left, a.layers[0].top], [0, 0])
    }
})
test('Zero amount exactly matches the normal resampler, including alpha at edges', () => {
  for (const interpolation of ['nearest', 'bilinear', 'bicubic']) {
    const a = photo(),
      b = snapshot(a)
    run(a, { ...op, width: 42, height: 41, amount: 0, interpolation })
    run(b, { op: 'imageSize', width: 42, height: 41, interpolation })
    const read = (d) => renderDocument(d).getContext('2d').getImageData(0, 0, 42, 41).data
    assert.deepEqual(read(a), read(b))
  }
})
test('Marked removal takes precedence over ordinary energy, erasure restores it, protection takes precedence over removal', () => {
  const d = photo()
  const remove = {
    mode: 'remove',
    size: 34,
    points: [
      [47, 0],
      [47, 60],
    ],
  }
  const erase = { ...remove, mode: 'erase' }
  function adjusted(strokes) {
    const next = snapshot(d)
    run(next, { ...op, width: 61, strokes })
    return count(renderDocument(next))
  }
  assert.equal(adjusted([remove]), 0)
  assert.equal(adjusted([remove, erase]), 31 * 33)
  run(d, rect)
  run(d, { op: 'saveSelection', name: 'Subject' })
  const before = plateSamples(d, 0).slice()
  run(d, { ...op, width: 45, protectChannel: 0, removeChannel: 0 })
  const b = saved(d)
  assert.equal(count(renderDocument(b)), 31 * 33)
  assert.equal(plateSamples(b, 0).length, 45 * 60)
  assert.equal(before.length, 96 * 60)
})
test('Selection-only scale places an independent new layer, snaps the chosen anchor and leaves other records untouched', () => {
  const d = saved(photo())
  run(d, rect)
  const before = saveDocument(d),
    s = scanPSD(before)
  const id = run(d, {
    ...op,
    scope: 'selection',
    width: 54,
    anchor: 'right',
    resizeCanvas: false,
    output: 'new',
  })
  const bytes = saveDocument(d),
    t = scanPSD(bytes)
  const a = saved(d)
  const next = locate(a, id).l
  assert.deepEqual([next.left, next.top, next.canvas.width, next.canvas.height], [10, 12, 54, 35])
  assert.deepEqual([d.selection.x, d.selection.width], [10, 54])
  assert.deepEqual(
    before.slice(s.records[0].dataStart, s.records[0].dataEnd),
    bytes.slice(t.records[0].dataStart, t.records[0].dataEnd),
  )
})
test('Move only the resized selection, keep distant and off-canvas content. Copy option also retains the initial pixels', () => {
  for (const copy of [true, false]) {
    const d = photo()
    run(d, rect)
    run(d, { ...op, scope: 'selection', width: 55, resizeCanvas: false, x: 74, y: 11, copy })
    const l = saved(d).layers[0],
      g = l.canvas.getContext('2d')
    assert.equal(l.canvas.width, 129)
    assert.deepEqual([...g.getImageData(4, 4, 1, 1).data], [29, 47, 88, 255])
    assert.equal(g.getImageData(42, 16, 1, 1).data[3], copy ? 255 : 0)
    assert.ok(g.getImageData(117, 15, 1, 1).data[0] > 180)
  }
})
test('A cached preview and a headless rescale yield the same raw pixels. Stale dimensions and invalid options are rejected before mutation', () => {
  const d = photo(),
    a = snapshot(d),
    b = snapshot(d)
  const o = { ...op, width: 71, height: 60, rigidity: 1, skin: true }
  const { src, params } = scaleJob(d, d.layers[0], o)
  const plan = carve(src, params)
  run(a, { ...o, [preparedScale]: plan })
  run(b, o)
  assert.deepEqual(saveDocument(a), saveDocument(b))
  const before = saveDocument(d)
  for (const bad of [
    { width: 70, [preparedScale]: plan },
    { width: 0 },
    { amount: -1 },
    { skin: 1 },
    { protect: 'selection' },
    { protect: 'channel' },
    { output: 'hidden' },
    { strokes: [{ size: 0, mode: 'remove', points: [[1, 1]] }] },
    { anchor: 'x' },
    { scope: 'selection' },
    { order: 'other' },
    { x: 8 },
  ]) {
    assert.throws(() => run(d, { ...o, ...bad }))
    assert.deepEqual(before, saveDocument(d))
  }
})
test('Masked duplicate and unlinked mask dimensions survive PSD save, also when the source has a nonzero origin', () => {
  const d = photo()
  const id = run(d, { op: 'rect', width: 40, height: 30, x: 8, y: 9, color: '#ffaa00' })
  run(d, { op: 'mask', id, x: 20, y: 14, width: 12, height: 16 })
  const a = saved(d)
  const b = run(a, {
    ...op,
    id,
    width: 28,
    output: 'duplicate',
    resizeCanvas: false,
    protect: 'mask',
    anchor: 'topLeft',
  })
  const copy = saved(a)
  const orig = userMask(locate(copy, id).l),
    scaled = userMask(locate(copy, b).l)
  assert.deepEqual([orig.left, orig.top, orig.canvas.width], [20, 14, 12])
  assert.deepEqual([scaled.left, scaled.top, scaled.canvas.width], [8, 9, 28])
  assert.equal(scaled.canvas.getContext('2d').getImageData(14, 12, 1, 1).data[0], 255)
  run(a, { ...op, id, width: 42, resizeCanvas: false, linkedMask: false })
  assert.equal(userMask(locate(saved(a), id).l).canvas.width, 12)
})
test('Mask pixels past all four layer edges retain their coordinates relative to the matching edge', () => {
  const d = photo()
  const id = run(d, { op: 'rect', width: 40, height: 30, x: 10, y: 12, color: '#ffaa00' })
  run(d, { op: 'mask', id, x: 4, y: 7, width: 57, height: 50 })
  const g = userMask(locate(d, id).l).canvas.getContext('2d')
  for (const [x, y, k] of [
    [0, 0, 13],
    [56, 0, 87],
    [0, 49, 197],
    [56, 49, 30],
  ]) {
    g.fillStyle = `rgb(${k},${k},${k})`
    g.fillRect(x, y, 1, 1)
  }
  const copy = saved(d)
  run(copy, { ...op, id, width: 25, height: 22, resizeCanvas: false, anchor: 'topLeft' })
  const m = userMask(locate(saved(copy), id).l)
  assert.deepEqual([m.left, m.top, m.canvas.width, m.canvas.height], [4, 7, 42, 42])
  const at = (x, y) => m.canvas.getContext('2d').getImageData(x, y, 1, 1).data[0]
  assert.deepEqual([at(0, 0), at(41, 0), at(0, 41), at(41, 41)], [13, 87, 197, 30])
})
for (const depth of [16, 32])
  test(
    'Native values in an HDR or 16-bit protected region survive in the resized PSD at ' + depth + ' bits',
    () => {
      const d = photo(depth)
      const p = normalizedOutput(96, 60, depth)
      const color = depth === 32 ? [2.14, -0.036, 0.92617, 0.8522] : [53216, 511, 30996, 43978]
      for (let x = 0; x < 96; x++)
        for (let y = 0; y < 60; y++)
          p.data.set(x >= 32 && x < 63 && y >= 13 && y < 46 ? color : [0, 0, 0, 0], 4 * (y * 96 + x))
      attachData(d.layers[0].canvas, p)
      run(d, rect)
      run(d, { ...op, width: 53, protect: 'selection' })
      const pixels = nativeData(saved(d).layers[0].canvas)
      const value = p.data.slice(4 * (96 * 23 + 40), 4 * (96 * 23 + 41))
      const j = 4 * (53 * 25 + 28)
      assert.deepEqual(pixels.data.slice(j, j + 4), value)
    },
  )
test('Coordinate fields have bounded dimensions, obey edge modes, preserve hidden samples and avoid alpha fringes', () => {
  for (const [w, h, W, H] of [
    [1, 40, 1, 15],
    [50, 1, 4, 3],
    [8, 9, 1, 1],
    [20, 40, 300, 500],
  ]) {
    const data = new Uint8ClampedArray(4 * w * h).fill(255)
    const plan = carve({ width: w, height: h, data }, { width: W, height: H })
    for (const pt of [
      [0, 0],
      [W - 1, H - 1],
      [Math.floor(W / 2), Math.floor(H / 2)],
    ])
      assert.ok(sampleSeams(plan, ...pt, []).every(Number.isFinite))
  }
  const src = { data: Uint8ClampedArray.of(0, 0, 255, 0, 255, 0, 0, 255), width: 2, height: 1 }
  const at = (u, edge) => [
    ...sampleField(
      src,
      1,
      1,
      (x, y, p) => {
        p[0] = u
        p[1] = 0
      },
      'bilinear',
      edge,
    ).data,
  ]
  assert.deepEqual(at(0), [0, 0, 255, 0])
  assert.deepEqual(at(0.5), [255, 0, 0, 128])
  assert.deepEqual(at(2, 'wrap'), [0, 0, 255, 0])
  assert.deepEqual(at(2, 'transparent'), [0, 0, 0, 0])
})
