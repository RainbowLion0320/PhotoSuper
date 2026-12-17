import test from 'node:test'
import assert from 'node:assert/strict'
import { initializeCanvas, readPsd } from 'ag-psd'
import { createCanvas } from '@napi-rs/canvas'
import {
  createDocument,
  applyOperation as apply,
  locate,
  renderDocument,
  saveDocument,
  openDocument,
  snapshot,
  inspectDocument,
} from '../core/document.js'
import { blendModes, makeBlend } from '../core/blend.js'
import { maskPlane, boxFor } from '../core/planes.js'
import { compareCanvases } from '../core/difference.js'
import { scanPSD } from '../core/preserve.js'
import { effectKeys } from '../core/styles.js'
import { adjustmentKinds } from '../core/adjustment-edit.js'
import { parseCube } from '../core/lut.js'

initializeCanvas(createCanvas)
const pixel = (c, x = 0, y = 0) => [...c.getContext('2d').getImageData(x, y, 1, 1).data]
const render = (d) => renderDocument({ ...d, recompose: true })
const again = (d) => openDocument(saveDocument(d))
const rectangle = (d, color = '#ff0000', x = 0, y = 0, width = d.width, height = d.height) =>
  apply(d, { op: 'rect', x, y, width, height, color })
const lookup = (d, id) => locate(d, id).l
const near = (actual, expected, delta = 1) =>
  assert.ok(
    actual.every((v, i) => Math.abs(v - expected[i]) <= delta),
    actual + ' vs ' + expected,
  )

test('all 27 Photoshop blend mode keys persist across saves and transparent composition is stable', () => {
  assert.equal(blendModes.length, 27)
  let d = createDocument(5, 3, '#294863')
  const id = rectangle(d, '#d4ba89')
  apply(d, { op: 'set', id, opacity: 128 / 255, fillOpacity: 160 / 255 })
  for (const mode of blendModes) {
    apply(d, { op: 'set', id, blendMode: mode })
    const before = render(d)
    d = again(d)
    assert.equal(lookup(d, id).blendMode, mode)
    assert.equal(lookup(d, id).fillOpacity, 160 / 255)
    assert.ok(compareCanvases(before, render(d)).max <= 1, mode)
    const fn = makeBlend(mode)
    if (fn)
      for (const v of [0, 0.3, 0.5, 1]) {
        const color = fn([], v, 0, 1, 1 - v, 1, 0)
        for (const value of color)
          assert.ok(Number.isFinite(value) && value >= -1e-6 && value <= 1.00001, mode)
      }
  }
})

test('clipped pixels change color only where the base has coverage, including across a saved prefix', () => {
  let d = createDocument(8, 3)
  const id = rectangle(d, '#ff0000', 1, 0, 4, 3)
  apply(d, { op: 'set', id, opacity: 128 / 255 })
  d = again(d)
  const clip = rectangle(d, '#0000ff', 3, 0, 5, 3)
  apply(d, { op: 'set', id: clip, clipping: true })
  const c = renderDocument(d)
  assert.deepEqual(pixel(c, 0), [0, 0, 0, 0])
  assert.deepEqual(pixel(c, 1), [255, 0, 0, 128])
  assert.deepEqual(pixel(c, 4), [0, 0, 255, 128])
  assert.deepEqual(pixel(c, 7), [0, 0, 0, 0])
  const d2 = again(d)
  assert.equal(lookup(d2, clip).clipping, true)
  apply(d2, { op: 'set', id: clip, clipping: false })
  const d3 = again(d2)
  assert.equal(lookup(d3, clip).clipping, false)
  assert.equal(pixel(render(d3), 7)[3], 255)
  assert.throws(() => apply(d3, { op: 'set', id: 1, clipping: true }), /剪贴/)
})

test('nonseparable blend and special fill distinguish opacity from scaled source', () => {
  const d = createDocument(2, 1, '#c0c0c0')
  const id = rectangle(d, '#808080')
  apply(d, { op: 'set', id, blendMode: 'linear dodge', opacity: 128 / 255 })
  near(pixel(render(d)), [224, 224, 224, 255])
  apply(d, { op: 'set', id, opacity: 1, fillOpacity: 128 / 255 })
  near(pixel(render(d)), [255, 255, 255, 255])
  const mix = makeBlend('luminosity')([], 1, 0, 0, 0.2, 0.2, 0.2)
  assert.ok(Math.abs(mix[0] - 2 / 3) < 1e-7)
})
test('layer masks use independently retained density, feather, default and disable state', () => {
  let d = createDocument(26, 12, '#000000')
  const id = rectangle(d, '#ffffff')
  apply(d, { op: 'mask', id, x: 0, y: 0, width: 13, height: 12 })
  apply(d, { op: 'maskOptions', id, density: 128 / 255, feather: 1.5 })
  const old = snapshot(d)
  d = again(d)
  const mask = lookup(d, id).mask
  assert.equal(mask.userMaskDensity, 128 / 255)
  assert.equal(mask.userMaskFeather, 1.5)
  const result = render(d)
  assert.equal(pixel(result, 22, 6)[0], 127)
  assert.ok(pixel(result, 12, 6)[0] > pixel(result, 13, 6)[0])
  assert.ok(pixel(result, 13, 6)[0] > 127)
  apply(d, { op: 'maskOptions', id, disabled: true })
  d = again(d)
  assert.equal(pixel(render(d), 22, 6)[0], 255)
  assert.equal(pixel(render(old), 22, 6)[0], 127)
})

test('pixel, vector and feather coverage agree across tile boundaries', () => {
  const d = createDocument(1024, 12, '#ff0000')
  apply(d, { op: 'mask', id: 1, x: 13, y: 0, width: 501, height: 12 })
  apply(d, { op: 'maskOptions', id: 1, feather: 2 })
  const l = lookup(d, 1)
  const whole = maskPlane(l, boxFor(0, 0, 1024, 12))
  const t = maskPlane(l, boxFor(512, 0, 512, 12))
  for (let y = 0; y < 12; y++)
    for (let x = 0; x < 512; x++) assert.ok(Math.abs(whole[y * 1024 + 512 + x] - t[y * 512 + x]) < 0.00001)
  const path = (x, operation) => ({
    open: false,
    operation,
    knots: [
      [x, 1],
      [x + 6, 1],
      [x + 6, 10],
      [x, 10],
    ].map((p) => ({ points: [...p, ...p, ...p] })),
  })
  const vector = maskPlane(
    { vectorMask: { paths: [path(509, 'combine'), path(513, 'subtract')] } },
    boxFor(510, 1, 6, 9),
  )
  near([...vector.slice(0, 6)], [1, 1, 1, 0, 0, 0], 0.01)
})

test('live layer effects survive an original-record patch without touching source channels', () => {
  let d = createDocument(34, 24, '#0000ff')
  const id = rectangle(d, '#00ff00', 7, 7, 20, 10)
  d = again(d)
  const channels = (d) => {
    const r = scanPSD(d.original).records[1]
    return d.original.slice(r.dataStart, r.dataEnd)
  }
  const original = channels(d)
  const saved = snapshot(d)
  apply(d, { op: 'set', id, fillOpacity: 0 })
  apply(d, { op: 'effect', id, kind: 'solidFill', color: '#ff0000' })
  apply(d, { op: 'effect', id, kind: 'stroke', color: '#ffff00', size: 2 })
  assert.deepEqual(pixel(render(d), 10, 8), [255, 0, 0, 255])
  assert.deepEqual(pixel(render(d), 6, 8), [255, 255, 0, 255])
  assert.deepEqual(pixel(render(saved), 10, 8), [0, 255, 0, 255])
  d = again(d)
  assert.deepEqual(channels(d), original)
  assert.equal(lookup(d, id).fillOpacity, 0)
  assert.equal(lookup(d, id).effects.stroke[0].size.value, 2)
  apply(d, { op: 'effect', id, kind: 'stroke', index: 1, color: '#ffffff', size: 1 })
  d = again(d)
  assert.equal(lookup(d, id).effects.stroke.length, 2)
  apply(d, { op: 'effect', id, kind: 'stroke', index: 1, remove: true })
  apply(d, { op: 'effect', id, kind: 'solidFill', enabled: false })
  d = again(d)
  assert.deepEqual(channels(d), original)
  assert.equal(lookup(d, id).effects.stroke.length, 1)
  assert.deepEqual(pixel(render(d), 10, 8), [0, 0, 255, 255])
})
test('each standalone style can be enabled, saved, reopened and removed', () => {
  for (const kind of effectKeys.filter((k) => k !== 'patternOverlay')) {
    let d = createDocument(32, 32)
    const id = rectangle(d, '#8090a0', 8, 8, 16, 16)
    apply(d, { op: 'effect', id, kind })
    const prev = render(d)
    d = again(d)
    assert.equal(inspectDocument(d).layers[0].effects[0].kind, kind)
    assert.ok(compareCanvases(prev, render(d)).max <= 2, kind)
    apply(d, { op: 'effect', id, kind, remove: true })
    assert.equal(lookup(again(d), id).effects, undefined, kind)
  }
})

const cube = 'LUT_3D_SIZE 2\n1 1 1\n0 1 1\n1 0 1\n0 0 1\n1 1 0\n0 1 0\n1 0 0\n0 0 0\n'
test('all 16 native adjustment types can round trip, re-edit and leave original pixels alone', () => {
  let d = again(createDocument(36, 24, '#004488'))
  assert.equal(adjustmentKinds.length, 16)
  for (const kind of adjustmentKinds) {
    const settings = kind === 'color lookup' ? { cube } : {}
    const id = apply(d, { op: 'adjustment', kind, settings })
    d = again(d)
    assert.equal(lookup(d, id).adjustment.type, kind)
    const px = pixel(render(d))
    apply(d, { op: 'editAdjustment', id, kind, settings })
    d = again(d)
    near(pixel(render(d)), px, 2)
    assert.deepEqual(pixel(d.layers[0].canvas), [0, 68, 136, 255])
  }
  assert.deepEqual(
    readPsd(d.original)
      .children.slice(1)
      .map((l) => l.adjustment.type),
    adjustmentKinds,
  )
  const fn = parseCube(cube),
    out = []
  fn(out, 0.2, 0.4, 0.6)
  near(out, [0.8, 0.6, 0.4], 0.0001)
  assert.throws(() => parseCube(cube.slice(0, -8)), /CUBE/)
})

test('channel edits, masked adjustments, blend strength, undo and invalid parameters', () => {
  let d = createDocument(12, 12, '#406080')
  const level = apply(d, { op: 'adjustment', kind: 'levels', settings: { 'rgb.midtoneInput': 2 } })
  apply(d, { op: 'mask', id: level, x: 2, y: 2, width: 6, height: 6 })
  d = again(d)
  near(pixel(render(d), 4, 4), [128, 156, 181, 255])
  assert.deepEqual(pixel(render(d)), [64, 96, 128, 255])
  const previous = snapshot(d)
  apply(d, { op: 'editAdjustment', id: level, kind: 'levels', settings: { 'green.highlightOutput': 0 } })
  d = again(d)
  near(pixel(render(d), 4, 4), [128, 0, 181, 255])
  near(pixel(render(previous), 4, 4), [128, 156, 181, 255])
  const id = apply(d, {
    op: 'adjustment',
    kind: 'curves',
    curves: {
      blue: [
        [0, 255],
        [255, 0],
      ],
    },
  })
  d = again(d)
  assert.deepEqual(pixel(render(d)), [64, 96, 127, 255])
  apply(d, {
    op: 'editAdjustment',
    id,
    kind: 'curves',
    curves: {
      red: [
        [0, 255],
        [255, 0],
      ],
    },
  })
  d = again(d)
  assert.deepEqual(pixel(render(d)), [191, 96, 127, 255])
  assert.throws(
    () => apply(d, { op: 'editAdjustment', id: level, kind: 'levels', settings: { 'red.constructor': 9 } }),
    /未知/,
  )
  assert.throws(
    () =>
      apply(d, {
        op: 'editAdjustment',
        id: level,
        kind: 'levels',
        settings: { 'red.shadowInput': 250, 'red.highlightInput': 120 },
      }),
    /黑场/,
  )
  assert.throws(() => apply(d, { op: 'effect', id, kind: 'dropShadow', size: 9000 }), /数值/)
})

test('black/white reference comparison reports transparency differences even on black shapes', () => {
  const a = render(createDocument(2, 2))
  const b = render(createDocument(2, 2, '#000000'))
  const m = compareCanvases(a, b)
  assert.equal(m.max, 255)
  assert.equal(m.mae, 255)
  assert.deepEqual(m.bounds, [0, 0, 2, 2])
  assert.equal(compareCanvases(a, a).changed, 0)
})
