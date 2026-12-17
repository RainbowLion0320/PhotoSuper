import { test } from 'node:test'
import assert from 'node:assert/strict'
import { alignFixture, focusFixture, stack, chart, origins } from './align-fixture.js'
import {
  applyOperation as edit,
  openDocument,
  renderDocument,
  saveDocument,
  snapshot,
  locate,
  surface,
} from '../core/document.js'
import { nativeData } from '../core/precision.js'
import { userMask } from '../core/user-mask.js'
import { verifySaved } from '../core/audit.js'
import { modeCopy } from '../app/save-copy.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { mapReferences } from '../core/references.js'
import { pointOnLayer } from '../core/align-plan.js'
import { largestRectangle } from '../core/coverage-rect.js'
import { controlPair } from '../core/align-pair.js'
import { project } from '../core/projective.js'
const open = (d) => openDocument(saveDocument(d))
const saved = (d) => verifySaved(d, saveDocument(d))
const ids = (d) => d.layers.map((l) => l.id)
const pixel = (canvas, x, y) => [...canvas.getContext('2d').getImageData(x, y, 1, 1).data]
const mask = (d, id) => userMask(locate(d, id).l).canvas
const pack = async (d) =>
  unpackDocument(structuredClone((await packDocument(d, undefined, undefined, true)).payload))
function area(canvas) {
  return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
}

test('untouched integer offsets survive multi-view refinement, scale changes and joint brightness compensation', () => {
  const d = open(alignFixture()),
    session = {}
  const original = d.layers.map((l) => l.canvas)
  const layers = ids(d)
  const id = edit(d, { op: 'autoAlign', ids: layers, reference: 2, extent: 'bounds' }, session)
  assert.equal(id, 2)
  assert.equal(session.alignment.status, 'matched')
  assert.equal(session.alignment.projection, 'reposition')
  assert.ok(session.alignment.p90 < 0.08 && session.alignment.count >= 60)
  assert.deepEqual([d.width, d.height], [640, 260])
  assert.deepEqual(
    d.layers.map((l) => [l.left, l.top]),
    origins,
  )
  assert.deepEqual(
    session.alignment.poses.map((p) => pointOnLayer(p, 0, 0)),
    [
      [-128, -24],
      [0, 0],
      [128, -20],
    ],
  )
  const top = edit(d, { op: 'autoBlend', ids: layers, reference: 1 }, session)
  assert.equal(top, 3)
  const result = saved(d)
  assert.equal(result.layers.length, 5)
  for (const id of layers) {
    assert.deepEqual(area(locate(result, id).l.canvas), area(original[id - 1]))
    assert.equal(userMask(locate(result, id).l).defaultColor, 255)
  }
  for (const l of [result.layers[2], result.layers[4]]) {
    assert.equal(l.adjustment.type, 'curves')
    assert.equal(l.clipping, true)
  }
  assert.equal(session.blending.area, 159744)
  assert.ok(session.blending.shared > 60000)
  const src = area(chart()),
    out = area(renderDocument(result))
  let total = 0,
    error = 0,
    max = 0
  for (let i = 0; i < out.length; i += 4) {
    if (!out[i + 3]) continue
    assert.equal(out[i + 3], 255)
    total++
    for (let j = 0; j < 3; j++) {
      const diff = Math.abs(out[i + j] - src[i + j])
      max = Math.max(max, diff)
      error += diff
    }
  }
  assert.equal(total, 159744)
  assert.ok(error / (3 * total) < 0.6 && max <= 4)
})

test('manual constraints respect direction, subpixels, locked anchors, canvas cropping and references', () => {
  const d = open(focusFixture())
  edit(d, { op: 'layerOptions', id: 2, protect: { position: true } })
  const op = {
    op: 'autoAlign',
    ids: [1, 2],
    projection: 'reposition',
    extent: 'keep',
    controls: [{ id: 2, reference: 1, points: [[42.8, 40, 67.3, 68.25]] }],
  }
  const s = {}
  const anchor = edit(d, op, s)
  assert.equal(anchor, 2)
  const [u, v] = pointOnLayer(s.alignment.poses[0], 67.3, 68.25)
  assert.ok(Math.hypot(u - 42.8, v - 40) < 0.0001)
  assert.equal(s.alignment.pairs[0].method, 'control')
  const shifted = mapReferences(op, (id) => id + 10)
  assert.deepEqual(shifted.ids, [11, 12])
  assert.equal(shifted.controls[0].id, 12)
  assert.equal(shifted.controls[0].reference, 11)
  assert.deepEqual(shifted.controls[0].points, op.controls[0].points)
  const bounds = saved(d)
  assert.equal(bounds.width, 320)
  assert.equal(bounds.layers[0].left, -25)
  assert.equal(bounds.layers[1].left, 0)
  const other = open(alignFixture(false, false))
  edit(other, { op: 'autoAlign', projection: 'reposition', ids: [1, 2, 3], extent: 'common' })
  assert.deepEqual([other.width, other.height], [128, 212])
  assert.deepEqual(
    other.layers.map((l) => l.left),
    [-256, -128, 0],
  )
})

test('control correspondences fit translation, similarity, affine and homography without changing anchor coordinates', () => {
  const context = { width: 900, height: 700 }
  for (const [model, m, n] of [
    ['reposition', [1, 0, 37, 0, 1, 31, 0, 0, 1], 1],
    ['collage', [0.9, 0.1, 37, -0.1, 0.9, 84, 0, 0, 1], 2],
    ['affine', [1, 0.1, 37, 0.12, 0.9, 84, 0, 0, 1], 3],
    ['perspective', [1, 0.1, 37, 0.12, 0.9, 84, 0.00032, 0.00045, 1], 4],
  ]) {
    const pts = [
      [12, 76],
      [460, 45],
      [85, 360],
      [700, 525],
    ]
      .slice(0, n)
      .map(([x, y]) => [x, y, ...project(m, x, y)])
    const manual = controlPair(context, context, pts, model)
    assert.equal(manual.model, model)
    const [x, y] = project(manual.matrix, 320, 180),
      [u, v] = project(m, 320, 180)
    assert.ok(Math.hypot(x - u, y - v) < 1e-6, model)
  }
  const same = [0, 0, 5, 5]
  assert.throws(() => controlPair(context, context, [same, same, same, same]), /共线/)
  assert.throws(() => controlPair(context, context, [[1, -3, 10, 10]]), /超出/)
})

test('focus masks wrap a pre-existing user mask in a group and retain the selection', () => {
  const base = focusFixture()
  edit(base, { op: 'mask', id: 1, x: 3, y: 5, width: 310, height: 150 })
  const d = open(base)
  edit(d, { op: 'select', kind: 'rectangle', x: 60, y: 40, width: 12, height: 44 })
  const old = area(mask(d, 1)),
    selection = d.selection,
    session = {}
  edit(d, { op: 'autoBlend', ids: [1, 2], method: 'focus' }, session)
  assert.equal(d.selection, selection)
  const copy = saved(d)
  const group = copy.layers[0]
  assert.equal(group.type, 'group')
  assert.equal(group.children[0].id, 1)
  assert.equal(session.blending.layers[0].mask, group.id)
  assert.deepEqual(area(mask(copy, 1)), old)
  assert.equal(pixel(mask(copy, 2), 82, 73)[0], 0)
  assert.equal(pixel(mask(copy, 2), 218, 73)[0], 255)
  assert.equal(pixel(mask(copy, 2), 82, 2)[0], 255)
  const rendered = renderDocument(copy)
  assert.deepEqual(pixel(rendered, 82, 73), pixel(group.children[0].canvas, 82, 73))
  assert.deepEqual(pixel(rendered, 218, 73), pixel(copy.layers[1].canvas, 218, 73))
  assert.ok(area(rendered).every((v, i) => i % 4 !== 3 || v === 255))
})

test('exposure fusion preserves native mask precision at 16 and 32 bits, and fractional source-over alpha', () => {
  for (const depth of [16, 32]) {
    const d = focusFixture()
    edit(d, { op: 'convertMode', mode: depth === 16 ? 'Grayscale' : 'RGB', depth })
    const next = open(d)
    edit(next, { op: 'autoBlend', ids: ids(next), method: 'exposure' })
    const copy = saved(next)
    const m = nativeData(mask(copy, copy.layers[1].id))
    assert.equal(m.data.BYTES_PER_ELEMENT, depth / 8)
    const mid = m.data[160 * 4] / (depth === 16 ? 65535 : 1)
    assert.ok(mid > 0.3 && mid < 0.7)
    assert.ok(
      m.data.some((value) => {
        const code = value * (depth === 16 ? 1 / 257 : 255)
        return Math.abs(code - Math.round(code)) > 0.2
      }),
    )
  }
  const d = focusFixture()
  edit(d, { op: 'set', id: 1, opacity: 0.42 })
  edit(d, { op: 'set', id: 2, opacity: 0.73 })
  const before = area(renderDocument(d))
  edit(d, { op: 'autoBlend', method: 'focus', ids: ids(d) })
  const after = area(renderDocument(d))
  assert.ok(before.every((v, i) => i % 4 !== 3 || Math.abs(v - after[i]) <= 1))
})

test('curved placements round-trip across the background transfer without replacing the smart objects', async () => {
  const d = open(alignFixture(true)),
    selected = ids(d)
  const steps = [
    { op: 'autoAlign', projection: 'spherical', fov: 55, extent: 'bounds', ids: selected },
    { op: 'autoBlend', ids: selected, trim: true, reference: selected[0] },
  ]
  const r = modeCopy(await pack(d), { op: 'photoMerge', steps })
  const { doc, preview } = await pack(r.product)
  assert.equal(preview.width, doc.width)
  assert.equal(r.session.alignment.projection, 'spherical')
  assert.ok(r.session.blending.crop.width > 400)
  assert.equal(d.width, 384)
  const reopened = saved(doc)
  for (const id of selected) {
    const l = locate(reopened, id).l
    assert.equal(l.type, 'smart')
    assert.equal(l.placedLayer.warp.style, 'custom')
    assert.ok(l.mask?.canvas)
    assert.equal(l.placedLayer.id, locate(d, id).l.placedLayer.id)
  }
  assert.equal(reopened.assets.length, 3)
  for (const original of d.assets)
    assert.deepEqual(reopened.assets.find((a) => a.id === original.id).data, original.data)
})

test('unusable or inconsistent sources fail atomically, with an explicit control-point fallback', () => {
  const d = stack([surface(150, 120), surface(150, 120)])
  const before = snapshot(d)
  assert.throws(() => edit(d, { op: 'autoAlign', ids: [1, 2] }), /对应点/)
  assert.throws(() => edit(d, { op: 'autoBlend', ids: [1, 2] }), /可见像素/)
  assert.throws(() => edit(d, { op: 'autoAlign', ids: [1, 2], reference: 9 }), /参考图层/)
  assert.throws(
    () => edit(d, { op: 'autoBlend', ids: [1, 2], seamless: true, method: 'exposure' }),
    /曝光融合/,
  )
  assert.deepEqual(before, snapshot(d))
  const original = focusFixture()
  original.layers[1].left = 270
  original.layers[0].left = -160
  assert.throws(() => edit(original, { op: 'autoBlend', ids: [1, 2] }), /重叠像素/)
  assert.ok(original.layers.every((l) => !l.mask))
  assert.deepEqual(largestRectangle(Uint8Array.of(0, 1, 1, 1, 0, 1, 1, 1, 1, 0, 0, 1), 4, 3), {
    x: 1,
    y: 0,
    width: 3,
    height: 2,
  })
})
