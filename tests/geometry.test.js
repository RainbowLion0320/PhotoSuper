import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  applyOperation as edit,
  createDocument,
  locate,
  openDocument,
  renderDocument,
  saveDocument,
  snapshot,
} from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { layerBytes } from '../core/pixel-preservation.js'
import { originalPlane, plateSamples } from '../core/channels.js'
import { nativeData, attachData } from '../core/precision.js'
import { selectionWeight } from '../core/selection-mask.js'
import { verifySaved } from '../core/audit.js'
import { pathBounds } from '../core/paths.js'
import { pagePlan } from '../core/geometry-plan.js'

const layer = (d, id) => locate(d, id).l
const reopen = (d) => verifySaved(d, saveDocument(d))
const pixel = (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data]
const size = (d) => [d.width, d.height]
const rect = (l) => [l.left, l.top, l.canvas.width, l.canvas.height]
const mask = (d, x, y) => selectionWeight(d.selection, x, y)
function pattern(d) {
  const ctx = d.layers[0].canvas.getContext('2d')
  const a = ctx.createImageData(d.width, d.height)
  for (let i = 0; i < a.data.length; i += 4)
    a.data.set([(19 * i) % 256, (3 * i + 7) % 256, (i / 4) % 255, i % 8 ? 255 : 125], i)
  ctx.putImageData(a, 0, 0)
  return d
}
function channels(d) {
  const bytes = d.original,
    s = scanPSD(bytes)
  const l = s.records[0]
  return l.channels.map((c) => layerBytes(bytes, c, l.right - l.left, l.bottom - l.top, d.depth, d.psb))
}
test('Crop by selection keeps the full raster outside the canvas, and reveal works after a round trip', () => {
  const initial = reopen(pattern(createDocument(21, 13)))
  const original = channels(initial)
  edit(initial, { op: 'select', kind: 'rectangle', x: 4, y: 3, width: 8, height: 6 })
  edit(initial, { op: 'crop' })
  assert.equal(initial.selection, null)
  let d = reopen(initial)
  assert.deepEqual(size(d), [8, 6])
  assert.deepEqual(rect(d.layers[0]), [-4, -3, 21, 13])
  assert.deepEqual(channels(d), original)
  edit(d, { op: 'revealAll' })
  d = reopen(d)
  assert.deepEqual(size(d), [21, 13])
  assert.deepEqual(rect(d.layers[0]), [0, 0, 21, 13])
  assert.deepEqual(channels(d), original)
  edit(d, { op: 'crop', x: 3, y: 2, width: 7, height: 6, deletePixels: true })
  d = reopen(d)
  assert.deepEqual(rect(d.layers[0]), [0, 0, 7, 6])
  edit(d, { op: 'revealAll' })
  assert.deepEqual(size(d), [7, 6])
})
test('Quarter turns, reflections and translations preserve every original channel word', () => {
  for (const mode of ['RGB', 'Grayscale', 'Lab', 'CMYK'])
    for (const depth of [8, 16, 32]) {
      if (depth === 32 && ['Lab', 'CMYK'].includes(mode)) continue
      const d = reopen(pattern(createDocument(7, 5, null, { mode, depth, psb: depth === 16 })))
      const scan = scanPSD(d.original)
      const before = channels(d)
      const original = Array.from({ length: scan.channels }, (_, i) => originalPlane(d.original, scan, i))
      for (let i = 0; i < 4; i++) edit(d, { op: 'rotateCanvas', angle: 90 })
      for (let i = 0; i < 2; i++) edit(d, { op: 'rotateCanvas', flipX: true, flipY: true })
      const round = reopen(d)
      assert.deepEqual(channels(round), before)
      const saved = scanPSD(round.original)
      for (const [i, data] of original.entries())
        assert.deepEqual(originalPlane(round.original, saved, i), data)
      edit(d, { op: 'crop', x: 1, y: 1, width: 3, height: 2, deletePixels: true })
      edit(d, { op: 'rotateCanvas', angle: 90 })
      const result = channels(reopen(d))
      const stride = depth / 8
      for (const [i, data] of before.entries()) {
        const expected = [15, 8, 16, 9, 17, 10].flatMap((at) =>
          Array.from(data.subarray(at * stride, (at + 1) * stride)),
        )
        assert.deepEqual([...result[i]], expected)
      }
    }
})
test('Resolution without resampling never re-encodes the layer or merged payload', () => {
  const d = reopen(pattern(createDocument(15, 9, null, { depth: 16 })))
  const original = d.original
  edit(d, { op: 'imageSize', resample: false, resolution: 299.75 })
  const next = reopen(d)
  assert.deepEqual(size(next), [15, 9])
  assert.equal(next.resolution, 299.75)
  assert.deepEqual(channels(next), channels(d))
  assert.deepEqual(
    next.original.slice(scanPSD(next.original).records[0].start),
    original.slice(scanPSD(original).records[0].start),
  )
  assert.throws(() => edit(next, { op: 'imageSize', resample: false, width: 11 }), /重新采样/)
  assert.throws(() => edit(next, { op: 'imageSize', width: 0 }), /需要/)
  assert.equal(next.dirty, false)
})
test('Downsampling filters alpha in premultiplied form and keeps signed and HDR samples', () => {
  const d = createDocument(2, 2)
  const ctx = d.layers[0].canvas.getContext('2d')
  ctx.fillStyle = '#ff3300'
  ctx.fillRect(0, 0, 1, 2)
  edit(d, { op: 'imageSize', height: 1, interpolation: 'area' })
  const out = pixel(d.layers[0].canvas, 0, 0)
  assert.equal(out[0], 255)
  assert.ok(Math.abs(out[1] - 51) <= 1)
  assert.equal(out[3], 128)
  const hdr = createDocument(4, 3, null, { depth: 32 })
  const data = new Float32Array(48)
  for (let i = 0; i < 48; i += 4) data.set([2.75, -0.125, 0.002, 1], i)
  attachData(hdr.layers[0].canvas, { width: 4, height: 3, data })
  edit(hdr, { op: 'imageSize', height: 5, width: 7, interpolation: 'bicubic' })
  const a = nativeData(reopen(hdr).layers[0].canvas).data
  for (let i = 0; i < a.length; i += 4) {
    assert.equal(a[i], 2.75)
    assert.equal(a[i + 1], -0.125)
    assert.equal(a[i + 3], 1)
  }
})
test('Area integration averages alternating lines exactly, while nearest preserves pixel art', () => {
  for (const interpolation of ['area', 'nearest']) {
    const d = createDocument(24, 14, '#000000')
    const g = d.layers[0].canvas.getContext('2d')
    g.fillStyle = '#ffffff'
    for (let i = 0; i < 24; i += 2) g.fillRect(i, 0, 1, 14)
    edit(d, { op: 'imageSize', height: 7, interpolation })
    assert.deepEqual(size(d), [12, 7])
    const result = reopen(d)
    for (const x of [0, 5, 11])
      assert.equal(pixel(result.layers[0].canvas, x, 6)[0], interpolation === 'nearest' ? 0 : 128)
  }
})
test('Crop and rotation carry guides, fractional Alpha masks, work path, selection and layer masks together', () => {
  let d = createDocument(40, 24, '#e5d2c3', { depth: 16, psb: true })
  const id = d.layers[0].id
  edit(d, { op: 'guide', action: 'add', location: 10.25, direction: 'vertical', color: '#11cc88' })
  edit(d, { op: 'select', kind: 'rectangle', x: 10, y: 6, width: 12, height: 9 })
  edit(d, { op: 'saveSelection', name: '装饰' })
  edit(d, { op: 'selectionToPath', tolerance: 0 })
  edit(d, { op: 'maskFromSelection', id })
  edit(d, { op: 'select', kind: 'channel', index: 0 })
  edit(d, { op: 'crop', x: 4, y: 4, width: 28, height: 18, keepSelection: true })
  edit(d, { op: 'rotateCanvas', angle: 90 })
  assert.deepEqual(size(d), [18, 28])
  assert.equal(mask(d, 7, 6), 255)
  assert.equal(mask(d, 16, 11), 0)
  d = reopen(d)
  assert.deepEqual(rect(layer(d, id).mask), [7, 6, 9, 12])
  assert.equal(d.guides[0].location, 6.25)
  assert.equal(d.guides[0].direction, 'horizontal')
  assert.equal(d.guides[0].color.toLowerCase(), '#11cc88')
  const plate = plateSamples(d, 0)
  for (const kind of ['mask', 'path', 'channel']) {
    edit(d, { op: 'select', kind, ...(kind === 'mask' ? { id } : kind === 'channel' ? { index: 0 } : {}) })
    for (let y = 0; y < 28; y++)
      for (let x = 0; x < 18; x++) assert.equal(mask(d, x, y), plate[y * 18 + x] / 257)
  }
})
test('Guide layout respects margins, paired gutters, stable ids and ruler precision', () => {
  const d = createDocument(100, 70)
  edit(d, {
    op: 'guide',
    action: 'layout',
    margins: [5, 10, 5, 10],
    gutter: 4,
    columns: 2,
    rows: 1,
    color: '#fd1133',
  })
  const next = reopen(d)
  assert.deepEqual(
    next.guides.map((v) => v.location),
    [10, 48, 52, 90, 5, 65],
  )
  const ids = next.guides.map((v) => v.id)
  assert.equal(new Set(ids).size, 6)
  edit(next, { op: 'guide', action: 'move', index: 1, location: -6.51 })
  const moved = reopen(next)
  assert.equal(moved.guides[1].location, -6.5)
  assert.deepEqual(
    moved.guides.map((v) => v.id),
    ids,
  )
  edit(moved, { op: 'guide', action: 'remove', index: 3 })
  assert.equal(reopen(moved).guides.length, 5)
  edit(moved, { op: 'guide', action: 'clear' })
  assert.equal(reopen(moved).guides.length, 0)
})
test('Container and child selected together transform only once, live text remains editable', () => {
  let d = createDocument(120, 84)
  const shape = edit(d, {
    op: 'shape',
    kind: 'rectangle',
    x: 15,
    y: 10,
    width: 30,
    height: 15,
    color: '#bb0044',
  })
  const t = edit(d, { op: 'text', x: 12, y: 56, text: 'Hello', font: 'ArialMT', size: 12, color: '#000000' })
  const group = edit(d, { op: 'group', ids: [t, shape] })
  d = reopen(d)
  edit(d, { op: 'transform', ids: [group, shape], matrix: [1, 0, 0, 1, 14, -4] })
  let n = reopen(d)
  assert.equal(layer(n, t).text.transform[4], 26)
  assert.ok(Math.abs(pathBounds(layer(n, shape).vectorMask.paths).x - 29) < 0.01)
  edit(n, { op: 'imageSize', width: 240 })
  n = reopen(n)
  assert.deepEqual(layer(n, t).text.transform.slice(0, 4), [2, 0, 0, 2])
  edit(n, { op: 'editText', id: t, text: 'After' })
  assert.equal(layer(reopen(n), t).text.text, 'After')
  const prior = saveDocument(n)
  assert.throws(() => edit(n, { op: 'crop', quad: [5, 12, 210, 0, 228, 142, 30, 147] }), /文字/)
  assert.deepEqual(saveDocument(n), prior)
})
test('A protected descendant rejects a multi-layer change without half-applying it', () => {
  const d = createDocument(32, 20, '#aabbcc')
  const r = edit(d, { op: 'rect', x: 1, y: 1, width: 10, height: 9, color: '#888888' })
  const g = edit(d, { op: 'group', ids: [1, r] })
  layer(d, r).locked = true
  const before = snapshot(d)
  assert.throws(() => edit(d, { op: 'transform', id: g, x: 14 }), /受保护/)
  assert.deepEqual(rect(layer(d, 1)), rect(layer(before, 1)))
  assert.equal(d.layers[0], layer(d, g))
  assert.throws(() => edit(d, { op: 'transform', ids: [1, 1], x: 15 }), /图层/)
})
test('Free transform of a selection moves or copies just the selected pixels', () => {
  for (const copy of [true, false]) {
    const d = createDocument(40, 20)
    const g = d.layers[0].canvas.getContext('2d')
    g.fillStyle = '#ff3300'
    g.fillRect(3, 5, 8, 6)
    edit(d, { op: 'select', kind: 'rectangle', x: 3, y: 5, width: 8, height: 6 })
    edit(d, { op: 'transform', id: 1, target: 'selection', copy, x: 20, y: 7 })
    assert.equal(mask(d, 20, 7), 255)
    assert.equal(mask(d, 19, 7), 0)
    const out = renderDocument(reopen(d))
    assert.deepEqual(pixel(out, 21, 8), [255, 51, 0, 255])
    assert.equal(pixel(out, 4, 6)[3], copy ? 255 : 0)
  }
})
test('Mask-only transforms leave layer coordinates and every original color sample in place', () => {
  const d = createDocument(50, 30, '#112233')
  edit(d, { op: 'mask', id: 1, x: 10, y: 3, width: 24, height: 16 })
  const a = reopen(d)
  edit(a, { op: 'transform', target: 'mask', id: 1, x: 7, y: 4, width: 12, height: 8 })
  const b = reopen(a)
  assert.deepEqual(rect(b.layers[0]), [0, 0, 50, 30])
  assert.deepEqual(rect(b.layers[0].mask), [7, 4, 12, 8])
  assert.deepEqual(pixel(renderDocument(b), 15, 7), [17, 34, 51, 255])
  assert.equal(pixel(renderDocument(b), 20, 7)[3], 0)
})
test('Trim, anchored extension and perspective cropping map the working area explicitly', () => {
  const d = createDocument(50, 30)
  const ctx = d.layers[0].canvas.getContext('2d')
  ctx.fillStyle = '#33cc66'
  ctx.fillRect(6, 4, 26, 17)
  edit(d, { op: 'trim', top: false })
  assert.deepEqual(size(d), [26, 21])
  edit(d, {
    op: 'canvasSize',
    relative: true,
    width: 10,
    height: 12,
    anchor: 'bottomRight',
    background: '#0000ff',
  })
  assert.deepEqual(size(d), [36, 33])
  assert.deepEqual(pixel(renderDocument(d), 25, 27), [51, 204, 102, 255])
  assert.deepEqual(pixel(renderDocument(d), 3, 5), [0, 0, 255, 255])
  const op = { op: 'crop', quad: [7, 2, 31, 3, 28, 30, 6, 31], outputWidth: 25, outputHeight: 25 }
  assert.deepEqual(size(pagePlan(d, op)), [25, 25])
  edit(d, op)
  assert.deepEqual(size(reopen(d)), [25, 25])
  assert.throws(() => edit(d, { op: 'crop', quad: [0, 0, 1, 0, 0, 1, 1, 1] }))
})
