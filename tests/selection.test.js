import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  applyOperation as edit,
  createDocument,
  inspectDocument,
  locate,
  openDocument,
  saveDocument,
  renderDocument,
  snapshot,
} from '../core/document.js'
import {
  selectionWeight,
  coverageBytes,
  combineSelection,
  packedSelection,
  distanceField,
  describeSelection,
} from '../core/selection-mask.js'
import { boundaryLoops, pathsFromSelection } from '../core/selection-shape.js'
import { connected } from '../core/selection-color.js'
import { selectionPreview } from '../core/selection-preview.js'
import { meanPlane } from '../core/selection-refine.js'
import { plateSamples } from '../core/channels.js'
import { maxSample } from '../core/channel-bytes.js'
import { nativeData } from '../core/precision.js'
import { verifySaved } from '../core/audit.js'

const select = (d, kind, opts = {}) => edit(d, { op: 'select', kind, ...opts })
const pixel = (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data]
const weight = (d, x, y) => selectionWeight(d.selection, x, y)
const reopen = (d) => verifySaved(d, saveDocument(d))
const value = (d, id, x, y) => {
  const l = locate(d, id).l
  return pixel(l.canvas, x - l.left, y - l.top)
}
const box = { x: 5, y: 6, width: 25, height: 20 }
function partial(d) {
  const mask = new Uint8ClampedArray([0, 64, 128, 191, 255, 255, 128, 0])
  select(d, 'coverage', { coverage: { x: 1, y: 2, width: 4, height: 2, mask } })
}
test('Selection changes are transient and editable masks and paths survive a save', () => {
  const original = saveDocument(createDocument(64, 48, '#0077cc'))
  const doc = openDocument(original),
    id = doc.layers[0].id
  select(doc, 'rectangle', box)
  assert.equal(doc.dirty, false)
  assert.deepEqual(doc.selection, box)
  const before = snapshot(doc)
  select(doc, 'rectangle', { x: 8, y: 10, width: 5, height: 7, mode: 'subtract' })
  assert.equal(weight(doc, 9, 12), 0)
  assert.equal(weight(before, 9, 12), 255)
  assert.equal(inspectDocument(doc).selection.area, 465)
  assert.deepEqual(saveDocument(doc), original)
  edit(doc, { op: 'selectionToPath', tolerance: 0 })
  edit(doc, { op: 'selectionToPath', name: '图案', tolerance: 0.1 })
  edit(doc, { op: 'saveSelection', name: '选中' })
  const expected = coverageBytes(doc.selection, doc)
  edit(doc, { op: 'maskFromSelection', id })
  assert.equal(doc.selection, null)
  const after = reopen(doc)
  for (const op of [
    { kind: 'mask', id },
    { kind: 'path' },
    { kind: 'path', index: 0 },
    { kind: 'channel', index: 0 },
  ]) {
    edit(after, { op: 'select', ...op })
    assert.deepEqual(coverageBytes(after.selection, after), expected)
  }
  select(after, 'none')
  select(after, 'reselect')
  assert.equal(after.selection.width, 25)
})
test('Boolean selections, clipping, translation and inverse are stable without raster side effects', () => {
  const d = createDocument(16, 14)
  select(d, 'rectangle', { x: -3, y: -2, width: 7, height: 6 })
  assert.deepEqual(d.selection, { x: 0, y: 0, width: 4, height: 4 })
  select(d, 'column', { x: 3, mode: 'intersect' })
  assert.equal(describeSelection(d.selection).area, 4)
  select(d, 'row', { y: 2, mode: 'add' })
  assert.equal(describeSelection(d.selection).area, 19)
  select(d, 'row', { y: 2, mode: 'exclude' })
  assert.equal(describeSelection(d.selection).area, 3)
  select(d, 'transform', { matrix: [1, 0, 0, 1, 4, 3] })
  assert.equal(weight(d, 7, 4), 255)
  assert.equal(weight(d, 7, 5), 0)
  const old = d.selection
  select(d, 'invert')
  assert.equal(describeSelection(d.selection).area, 16 * 14 - 3)
  select(d, 'invert')
  assert.deepEqual(d.selection, old)
  assert.throws(() => select(d, 'rectangle', { x: 200, y: 44, width: 10, height: 10 }), /没有选中/)
  assert.deepEqual(d.selection, old)
  assert.throws(() => select(d, 'coverage', { coverage: { ...box, mask: new Uint8Array(1) } }))
  assert.deepEqual(d.selection, old)
})
test('Anti-aliased fill, erase, stroke, mask and filter respect partial, zero and full coverage', () => {
  const d = createDocument(8, 8, '#ffffff'),
    id = d.layers[0].id
  partial(d)
  for (const o of [
    { op: 'fill', color: '#000000' },
    { op: 'gradient', line: [0, 0, 8, 8], color: '#000000', end: '#000000' },
    {
      op: 'stroke',
      size: 12,
      points: [
        [0, 3],
        [7, 3],
      ],
      color: '#000000',
    },
    { op: 'filter', filter: 'invert' },
    { op: 'pixelFilter', kind: 'invert' },
  ]) {
    const copy = snapshot(d)
    edit(copy, { id, ...o })
    const check = reopen(copy)
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++) {
        const expected = 255 - weight(d, x, y)
        assert.deepEqual(
          value(check, id, x, y),
          [expected, expected, expected, 255],
          o.op + ' ' + x + ',' + y,
        )
      }
  }
  const a = snapshot(d)
  edit(a, { op: 'clear', id })
  const restored = reopen(a)
  assert.deepEqual(value(restored, id, 2, 2), [255, 255, 255, 191])
  assert.equal(value(restored, id, 1, 3)[3], 0)
  edit(d, { op: 'mask', id, x: 0, y: 0, width: 8, height: 8 })
  edit(d, {
    op: 'maskStroke',
    id,
    points: [
      [0, 3],
      [7, 3],
    ],
    size: 10,
    value: 0,
  })
  const mask = locate(reopen(d), id).l.mask.canvas
  assert.equal(pixel(mask, 1, 2)[0], 255)
  assert.equal(pixel(mask, 2, 2)[0], 191)
  assert.equal(pixel(mask, 1, 3)[0], 0)
})
test('Layer copy, component transparency, channel, live filter mask and adjustment mask agree', () => {
  for (const depth of [8, 16, 32]) {
    const d = createDocument(24, 14, '#ff8040', { depth, psb: depth === 16 })
    const id = d.layers[0].id
    partial(d)
    const a = coverageBytes(d.selection, d)
    const copy = edit(d, { op: 'layerViaSelection', id })
    const placed = edit(d, { op: 'convertSmart', id })
    edit(d, { op: 'smartFilter', id: placed, kind: 'invert' })
    const adj = edit(d, { op: 'adjustment', kind: 'invert' })
    edit(d, { op: 'saveSelection', name: '灯' })
    const after = reopen(d)
    if (depth > 8) assert.ok(nativeData(locate(after, copy).l.canvas))
    const samples = plateSamples(after, 0),
      max = maxSample(depth)
    assert.ok(samples.every((v, i) => Math.round((v * 255) / max) === a[i]))
    for (const [id, kind] of [
      [adj, 'mask'],
      [placed, 'filterMask'],
      [copy, 'transparency'],
    ]) {
      select(after, kind, { id })
      assert.deepEqual(coverageBytes(after.selection, after), a, kind + ' ' + depth)
    }
    const image = renderDocument(after)
    const mask = selectionPreview(image, after.selection, 'mask')
    assert.deepEqual(pixel(mask, 3, 2), [128, 128, 128, 255])
  }
})
test('Holes and diagonal contacts remain distinct and fill according to an even-odd path', () => {
  const d = createDocument(8, 8)
  const mask = Uint8ClampedArray.from([
    255, 0, 0, 0, 0, 0, 255, 255, 255, 0, 0, 255, 0, 255, 0, 0, 255, 255, 255, 0, 0, 0, 0, 0, 255,
  ])
  const coverage = { x: 1, y: 2, width: 5, height: 5, mask }
  select(d, 'coverage', { coverage })
  assert.equal(boundaryLoops(d.selection).length, 4)
  assert.equal(pathsFromSelection(d.selection, 0.2).length, 4)
  edit(d, { op: 'selectionToPath', tolerance: 0.1 })
  select(d, 'path')
  assert.deepEqual(coverageBytes(d.selection, coverage), mask)
})
test('Magic wand and grow follow 4-connected color, similar and color range include separate islands', () => {
  const d = createDocument(80, 60, '#ffffff')
  for (const x of [0, 35]) edit(d, { op: 'rect', x, y: 8, width: 20, height: 10, color: '#ff0000' })
  const options = { x: 5, y: 10, tolerance: 0, antialias: false }
  select(d, 'wand', options)
  assert.equal(describeSelection(d.selection).area, 200)
  select(d, 'wand', { ...options, contiguous: false })
  assert.equal(describeSelection(d.selection).area, 400)
  select(d, 'rectangle', { x: 3, y: 9, width: 2, height: 3 })
  select(d, 'grow', { ...options, tolerance: 10 })
  assert.equal(describeSelection(d.selection).area, 200)
  select(d, 'similar', { ...options, tolerance: 10 })
  assert.equal(describeSelection(d.selection).area, 400)
  select(d, 'colorRange', { colors: ['#ff0000'], fuzziness: 0 })
  assert.equal(describeSelection(d.selection).area, 400)
  select(d, 'colorRange', { range: 'highlights', low: 220, fuzziness: 0 })
  assert.equal(describeSelection(d.selection).area, 4400)
  select(d, 'colorRange', { points: [[4, 10]], distance: 20, fuzziness: 12 })
  assert.equal(weight(d, 4, 10), 255)
  assert.equal(weight(d, 35, 10), 0)
})
test('Geometric expansion, shrink, border, edge-aware refinement and partial samples', () => {
  const d = createDocument(64, 48, '#ff4030')
  edit(d, { op: 'rect', x: 32, y: 0, width: 32, height: 48, color: '#0030cc' })
  select(d, 'rectangle', box)
  select(d, 'expand', { radius: 3 })
  assert.equal(weight(d, 2, 6), 255)
  assert.equal(weight(d, 2, 3), 0)
  select(d, 'contract', { radius: 3 })
  assert.deepEqual(d.selection, box)
  select(d, 'border', { radius: 4 })
  assert.equal(weight(d, 7, 8), 0)
  assert.equal(weight(d, 5, 6), 255)
  select(d, 'rectangle', { x: 0, y: 0, width: 31, height: 48 })
  select(d, 'refine', { radius: 6, smartRadius: true })
  assert.ok(weight(d, 31, 24) > weight(d, 32, 24) + 125)
  select(d, 'feather', { radius: 2 })
  assert.ok(weight(d, 32, 24) > 0 && weight(d, 31, 24) < 255)
  assert.equal(weight(d, 0, 0), 255)
})
test('Guided matte refinement follows equal-luminance red and green boundaries', () => {
  const d = createDocument(60, 32, '#ff0000')
  edit(d, { op: 'rect', x: 30, y: 0, width: 30, height: 32, color: '#008200' })
  select(d, 'rectangle', { x: 0, y: 0, width: 29, height: 32 })
  select(d, 'refine', { radius: 5 })
  assert.ok(weight(d, 29, 16) > 165 && weight(d, 30, 16) < 15)
})

test('Graph-cut brush and box find contrasting objects. Sky is connected to the upper edge.', () => {
  const d = createDocument(128, 96, '#4499ff')
  edit(d, { op: 'ellipse', x: 29, y: 16, width: 70, height: 70, color: '#ff6633' })
  edit(d, { op: 'rect', x: 0, y: 89, width: 128, height: 7, color: '#23282a' })
  for (const [kind, o] of [
    ['subject', {}],
    [
      'quick',
      {
        points: [
          [57, 31],
          [68, 62],
        ],
        size: 12,
      },
    ],
    ['object', { x: 18, y: 6, width: 90, height: 83 }],
  ]) {
    select(d, kind, o)
    assert.equal(weight(d, 60, 37), 255, kind)
    assert.equal(weight(d, 10, 33), 0, kind)
    const area = describeSelection(d.selection).area
    assert.ok(Math.abs(area - Math.PI * 35 * 35) < 230, kind + ' ' + area)
  }
  select(d, 'sky')
  assert.ok(weight(d, 60, 40) < 15 && weight(d, 12, 18) > 242)
})
test('Distance fields, region connectivity and local means agree with slow references', () => {
  let v = 17
  const rnd = () => (v = (v * 1664525 + 1013904223) >>> 0) / 4294967296
  for (const [w, h] of [
    [1, 6],
    [2, 3],
    [14, 11],
    [8, 15],
  ]) {
    const m = Uint8ClampedArray.from({ length: w * h }, () => (rnd() < 0.42 ? 255 : 0))
    const dist = distanceField(m, w, h, true),
      mean = meanPlane(Float32Array.from(m), w, h, 3)
    const at = Array.from(m, (_, i) => i)
    const d = (i, j) => ((i % w) - (j % w)) ** 2 + (Math.floor(i / w) - Math.floor(j / w)) ** 2
    for (const i of at) {
      const nearest = Math.min(...at.filter((j) => m[j]).map((j) => d(i, j)))
      if (Number.isFinite(nearest)) assert.equal(dist[i], nearest)
      const inside = at.filter(
        (j) => Math.max(Math.abs((i % w) - (j % w)), Math.abs(Math.floor(i / w) - Math.floor(j / w))) <= 3,
      )
      assert.ok(Math.abs(mean[i] - inside.reduce((s, k) => s + m[k], 0) / inside.length) < 0.0001)
    }
    const reach = connected(
      m.map((x) => Number(x > 0)),
      w,
      h,
      m.indexOf(255),
    )
    const ref = new Set(m.includes(255) ? [m.indexOf(255)] : [])
    for (const i of ref) for (const j of at) if (m[j] && d(i, j) === 1) ref.add(j)
    assert.deepEqual(
      [...reach],
      at.map((i) => Number(ref.has(i))),
    )
  }
})

import { maskFromVision, prepareSubject } from '../core/subject.js'
test('Vision receives normalized regions, propagates fractional coverage and fails closed when required', async () => {
  const d = createDocument(8, 4, '#123456'),
    l = d.layers[0]
  const op = { op: 'select', kind: 'object', x: -2, y: 1, width: 6, height: 5, engine: 'vision' }
  const mask = Buffer.from([0, 128, 255, 0, 0, 70, 240, 0]).toString('base64')
  const original = saveDocument(d)
  let called = false
  const prepared = await prepareSubject(d, op, l, async ({ png, kind, region }) => {
    called = true
    assert.equal(kind, 'object')
    assert.deepEqual(region, [0, 0.25, 0.5, 1])
    assert.ok(png.startsWith('iVBOR'))
    return { mask, count: 2, width: 4, height: 2 }
  })
  assert.ok(called)
  edit(d, prepared)
  assert.equal(d.selection.engine, 'vision')
  assert.equal(d.selection.instances, 2)
  assert.ok(describeSelection(d.selection).partial > 0)
  assert.deepEqual(saveDocument(d), original)
  const image = renderDocument(d).getContext('2d').getImageData(0, 0, 8, 4)
  assert.throws(() => maskFromVision(d, image, { width: 10, height: 8, mask }), /尺寸/)
  assert.throws(() => maskFromVision(d, image, { width: 1, height: 1, mask: 'AA==' }), /主体/)
  await assert.rejects(() => prepareSubject(d, op, l, null), /Vision/)
  await assert.rejects(() => prepareSubject(d, { ...op, kind: 'people', engine: 'auto' }, l, null), /Vision/)
  const prior = d.selection
  const failed = async () => {
    throw Error('unavailable')
  }
  await assert.rejects(() => prepareSubject(d, op, l, failed), /unavailable/)
  const local = await prepareSubject(d, { ...op, engine: 'auto' }, l, failed)
  assert.equal(local.sourceEngine, 'local')
  assert.equal(local.fallback, 'unavailable')
  assert.equal(d.selection, prior)
})
test('Native subjects respect transparent areas, preserving the image when detection fails', async () => {
  const d = createDocument(8, 8, '#cccaaa')
  const l = d.layers[0],
    o = { op: 'select', kind: 'subject', engine: 'vision' }
  edit(d, { op: 'clear', id: l.id, selection: { x: 0, y: 0, width: 4, height: 8 } })
  const result = { mask: Buffer.alloc(64, 255).toString('base64'), width: 8, height: 8, count: 1 }
  const prepared = await prepareSubject(d, o, undefined, () => result)
  edit(d, prepared)
  assert.equal(describeSelection(d.selection).area, 32)
  assert.equal(weight(d, 0, 0), 0)
  const old = d.selection
  await assert.rejects(() => prepareSubject(d, o, undefined, () => ({ ...result, width: 5 })), /尺寸/)
  assert.equal(d.selection, old)
})

test('Component and luminance sources, cut and cut rollback keep their layer identities', () => {
  const d = createDocument(10, 10, '#ff4400'),
    id = d.layers[0].id
  select(d, 'component', { index: 1 })
  assert.equal(weight(d, 4, 3), 68)
  select(d, 'luminance')
  assert.equal(weight(d, 4, 3), 116)
  select(d, 'rectangle', { x: 3, y: 2, width: 4, height: 6 })
  assert.throws(() => edit(d, { op: 'layerViaSelection', id, merged: true, cut: true }), /单一像素层/)
  assert.deepEqual(value(d, id, 3, 2), [255, 68, 0, 255])
  const copy = edit(d, { op: 'layerViaSelection', id, cut: true })
  const result = reopen(d)
  assert.equal(result.layers.length, 2)
  assert.deepEqual(value(result, copy, 3, 2), [255, 68, 0, 255])
  assert.deepEqual(value(result, id, 3, 2), [0, 0, 0, 0])
  assert.deepEqual(value(result, id, 2, 2), [255, 68, 0, 255])
})
