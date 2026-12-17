import test from 'node:test'
import assert from 'node:assert/strict'
import { initializeCanvas } from 'ag-psd'
import { createCanvas } from '@napi-rs/canvas'
import {
  applyOperation as act,
  createDocument,
  saveDocument,
  openDocument,
  renderDocument,
  locate,
  snapshot,
} from '../core/document.js'
import { shapeInfo } from '../core/shape-edit.js'
import { maskCache, shapeTile } from '../core/shape-paint.js'
import { userMask } from '../core/user-mask.js'
import { makeGeometry, insertAnchor, cubic, segmentPoints, pathBounds } from '../core/paths.js'
import { scanPSD } from '../core/preserve.js'
import { renderPrecise } from '../core/compositor.js'
import { resources } from '../core/resources.js'
import { structureDifferences, verifySaved } from '../core/audit.js'
initializeCanvas(createCanvas)
const get = (d, id) => locate(d, id).l
const read = (d) => verifySaved(d, saveDocument(d))
test('sided dash phases continue around corners and into holes without rewriting editable paths', () => {
  const d = createDocument(312, 192)
  const id = act(d, {
    op: 'shape', kind: 'rectangle', x: 28, y: 32, width: 252, height: 120, radius: [16, 16, 54, 16],
    color: '#000000', strokeColor: '#ffffff', strokeWidth: 3, dashes: [13, 6], position: 'inside',
  })
  act(d, { op: 'editShape', id, kind: 'ellipse', append: true, operation: 'subtract', x: 52, y: 79, width: 26, height: 26 })
  const sample = (doc) => {
    const layer = get(doc, id)
    const paths = structuredClone(layer.vectorMask.paths)
    const tile = shapeTile(doc, layer, { x: 0, y: 0, w: 312, h: 192 })
    const value = (x, y) => Math.round(255 * tile[4 * (x + 312 * y)])
    // Native inner edge starts at the bottom tangent, followed by a
    // counterclockwise hole. A fresh dash at every moveTo fails here.
    for (const [x, y, expected] of [
      [49, 33, 255], [63, 33, 0], [74, 33, 255], [29, 86, 255],
      [29, 98, 0], [278, 70, 0], [278, 80, 255], [55, 81, 255], [63, 77, 0],
      [66, 77, 255], [71, 79, 0], [75, 82, 255],
    ]) assert.ok(Math.abs(value(x, y) - expected) <= 4, String([x, y, value(x, y)]))
    assert.deepEqual(layer.vectorMask.paths, paths)
  }
  sample(d)
  sample(read(d))
})

test('inside paint shares edge alpha with its fill and outside paint occupies the remainder', () => {
  const d = createDocument(123, 80)
  const id = act(d, { op: 'shape', kind: 'ellipse', x: 12, y: 12, width: 96, height: 56, color: '#112233',
    strokeColor: '#ffffff', strokeWidth: 5, position: 'inside' })
  const bounds = { x: 0, y: 0, w: 123, h: 80 }
  const layer = get(d, id)
  const paint = (change) => shapeTile(d, { ...layer, vectorStroke: { ...layer.vectorStroke, ...change } }, bounds)
  const fill = paint({ strokeEnabled: false }), inside = paint({}), outside = paint({ lineAlignment: 'outside' })
  let edges = 0
  for (let i = 3; i < fill.length; i += 4) {
    if (fill[i] < 0.1 || fill[i] > 0.9) continue
    assert.equal(inside[i], fill[i])
    assert.ok(outside[i] > 0.999)
    edges++
  }
  assert.ok(edges > 40)
})

const bytes = (d, id) => {
  const v = saveDocument(d),
    r = scanPSD(v)
  const rec = r.records.find((x) => x.id === id)
  return {
    v,
    r,
    channel: (id) => {
      const c = rec.channels.find((p) => p.id === id)
      return v.slice(c.start, c.end)
    },
    tag: (k) => {
      const b = rec.blocks.find((p) => p.key === k)
      return v.slice(b.start, b.end)
    },
    res: (k) => resources(v, r).find((t) => t.id === k)?.payload,
  }
}
const sample = (d, x, y) => Array.from(renderDocument(d).getContext('2d').getImageData(x, y, 1, 1).data)
const rect = { kind: 'rectangle', x: 10, y: 10, width: 80, height: 52 }
const paint = { color: '#ff7351', strokeColor: '#274491', strokeWidth: 6, position: 'outside' }
const close = (a, b, t = 0.00005) => assert.ok(Math.abs(a - b) < t, a + ' vs ' + b)
const gradient = {
  method: 'perceptual',
  angle: 42,
  stops: [{ color: '#864bf8', opacity: 0.34 }, { color: '#4ad356', offset: 0.389 }, { color: '#ecc675' }],
}
const curve = {
  open: true,
  knots: [
    [10, 20, 10, 20, 10, 60],
    [70, 60, 70, 20, 70, 20],
  ],
}
test('Bezier subdivision preserves the curve and its extrema beyond the endpoint box', () => {
  const d = createDocument(96, 80)
  const p = makeGeometry(d, { kind: 'path', paths: [curve] }).vectorMask.paths[0]
  const orig = segmentPoints(p, 0)
  assert.deepEqual(pathBounds([p]), { x: 10, y: 20, w: 60, h: 30 })
  const q = insertAnchor(p, 0, 0.3)
  assert.equal(q.knots.length, 3)
  assert.equal(q.knots[1].linked, true)
  assert.equal(p.knots.length, 2)
  for (let i = 0; i <= 100; i++) {
    const t = i / 100,
      first = t < 0.3
    const split = cubic(segmentPoints(q, first ? 0 : 1), first ? t / 0.3 : (t - 0.3) / 0.7)
    split.forEach((v, j) => close(v, cubic(orig, t)[j], 1e-8))
  }
  assert.throws(() => insertAnchor(p, 1, 0.5))
})
test('live shapes and strokes round trip in native PSD and PSB color modes', () => {
  for (const psb of [true, false])
    for (const [mode, depth] of [
      ['RGB', 8],
      ['CMYK', 16],
      ['Lab', 8],
      ['Grayscale', 16],
      ['RGB', 32],
    ]) {
      let d = createDocument(100, 80, null, { mode, depth, psb, resolution: 300 })
      const id = act(d, { op: 'shape', ...rect, radius: [12, 0, 8, 3], ...paint })
      if (mode === 'Grayscale') {
        const [r, g, b, a] = sample(d, 24, 33)
        assert.ok(r === g && g === b && a === 255)
      } else {
        // Photoshop 27.4 resolves the two Lab byte triplets below.
        // Neither swatch can keep the exact input RGB monitor values.
        const labByte = mode === 'Lab' && depth === 8
        const center = labByte ? [254, 116, 82, 255] : [255, 115, 81, 255]
        assert.deepEqual(sample(d, 24, 33), center)
        const expected = [labByte ? 38 : 39, 68, 145, 255]
        assert.deepEqual(sample(d, 6, 36), expected)
        if (labByte) {
          const layered = read(d)
          const { process } = renderPrecise(layered, true)
          assert.deepEqual(process.map((p) => p[3606]), [77, 139, 81])
          assert.deepEqual(process.map((p) => p[3324]), [168, 180, 173])
          assert.deepEqual(sample(layered, 24, 33), center)
          assert.deepEqual(sample(layered, 6, 36), expected)
        }
      }
      assert.equal(sample(d, 0, 0)[3], 0)
      d = read(d)
      assert.equal(d.psb, psb)
      const l = get(d, id)
      assert.equal(l.type, 'vector')
      assert.deepEqual(shapeInfo(d, l).radius, [12, 0, 8, 3])
      const source = bytes(d, id)
      act(d, {
        op: 'editShape',
        id,
        gradient,
        strokeOpacity: 0.74,
        dashes: [4, 2],
        join: 'round',
        cap: 'round',
        position: 'center',
      })
      const edit = bytes(d, id)
      assert.deepEqual(edit.tag('vogk'), source.tag('vogk'))
      assert.deepEqual(edit.tag('vsms'), source.tag('vsms'))
      d = read(d)
      const s = shapeInfo(d, get(d, id))
      assert.equal(s.gradient.stops[1].color, '#4ad356')
      close(s.gradient.stops[1].offset, 0.389, 0.00025)
      assert.deepEqual(s.dashes, [4, 2])
      assert.equal(s.strokeOpacity, 0.74)
      act(d, { op: 'editShape', id, gradient: { angle: 24 }, radius: 16, x: 5, width: 70 })
      d = read(d)
      const s2 = shapeInfo(d, get(d, id))
      assert.equal(s2.gradient.angle, 24)
      assert.deepEqual(s2.gradient.stops, s.gradient.stops)
      assert.equal(s2.x, 5)
      assert.deepEqual(s2.radius, [16, 16, 16, 16])
    }
})
test('compound primitive and custom paths remain editable, including linked and unlinked transforms', () => {
  let d = createDocument(100, 80)
  const id = act(d, { op: 'shape', ...rect, color: '#ff0000' })
  act(d, {
    op: 'editShape',
    id,
    append: true,
    kind: 'ellipse',
    x: 20,
    y: 20,
    width: 35,
    height: 35,
    operation: 'subtract',
  })
  assert.equal(sample(d, 36, 36)[3], 0)
  assert.deepEqual(sample(d, 75, 36), [255, 0, 0, 255])
  d = read(d)
  assert.equal(get(d, id).vectorMask.paths.length, 2)
  act(d, { op: 'editShape', id, operation: 'intersect', component: 1 })
  assert.equal(sample(d, 36, 36)[3], 255)
  assert.equal(sample(d, 75, 36)[3], 0)
  act(d, { op: 'editShape', id, matrix: [1, 0, 0, 1, 13, 5] })
  d = read(d)
  close(get(d, id).vectorMask.paths[0].knots[0].points[2], 23)
  const star = act(d, { op: 'shape', ...rect, kind: 'star', sides: 7, ratio: 0.38, rotation: -30 })
  const line = act(d, { op: 'shape', kind: 'line', x: 78, y: 6, x2: 20, y2: 73, strokeWidth: 2 })
  const p = act(d, { op: 'shape', paths: [curve], strokeWidth: 12 })
  d = read(d)
  assert.equal(get(d, star).vectorMask.paths[0].knots.length, 14)
  assert.equal(shapeInfo(d, get(d, star)).sides, 7)
  assert.equal(shapeInfo(d, get(d, line)).x2, 20)
  assert.equal(get(d, p).vectorMask.paths[0].open, true)
  assert.equal(get(d, p).vectorStroke.fillEnabled, false)
  act(d, { op: 'editShape', id: p, linked: false })
  assert.throws(() => act(d, { op: 'move', id: p, x: 10, y: 10 }))
  const state = snapshot(d)
  act(d, { op: 'editShape', id: p, linked: true })
  act(d, { op: 'move', id: p, x: get(d, p).left + 5, y: get(d, p).top + 2 })
  close(get(read(d), p).vectorMask.paths[0].knots[0].points[2], 15)
  close(get(state, p).vectorMask.paths[0].knots[0].points[2], 10)
})
test('saved paths, clipping and work path mutate independently without rewriting layer records', () => {
  for (const psb of [false, true]) {
    let d = createDocument(100, 80, '#99c0ce', { psb })
    const id = act(d, { op: 'shape', ...rect, radius: 9 })
    d = read(d)
    const raw = bytes(d, id)
    act(d, { op: 'path', action: 'work', paths: [curve] })
    act(d, { op: 'path', action: 'save', name: 'Curve' })
    act(d, { op: 'path', action: 'save', id, name: '印刷 裁切 🎨' })
    act(d, { op: 'path', action: 'clip', index: 1, flatness: 2.25 })
    d = read(d)
    const last = bytes(d, id)
    assert.deepEqual(
      last.v.slice(last.r.recordStart, last.r.recordEnd),
      raw.v.slice(raw.r.recordStart, raw.r.recordEnd),
    )
    assert.deepEqual(last.v.slice(last.r.composite), raw.v.slice(raw.r.composite))
    assert.equal(last.res(1025).length, 26 * 5)
    assert.equal(d.clippingPath.name, '印刷 裁切 🎨')
    assert.equal(d.clippingPath.flatness, 2.25)
    assert.throws(() => act(d, { op: 'path', action: 'rename', index: 1, name: 'Curve' }))
    act(d, { op: 'path', action: 'remove', index: 0 })
    act(d, { op: 'path', action: 'rename', index: 0, name: '边界' })
    act(d, { op: 'path', action: 'clear' })
    assert.equal(d.workPath, undefined)
    d = read(d)
    assert.deepEqual(bytes(d, id).res(2000), last.res(2001))
    assert.equal(bytes(d, id).res(2001), undefined)
    assert.equal(d.clippingPath.name, '边界')
    act(d, { op: 'path', action: 'update', index: 0, paths: [curve] })
    act(d, { op: 'path', action: 'work', sourcePath: 0 })
    d = read(d)
    assert.equal(d.savedPaths[0].paths[0].open, true)
    assert.equal(d.workPath.paths[0].knots.length, 2)
    act(d, { op: 'path', action: 'remove', index: 0 })
    d = read(d)
    assert.equal(d.clippingPath, undefined)
    assert.equal(d.savedPaths.length, 0)
    assert.ok(!bytes(d, id).r.globalKeys.includes('pths'))
    assert.equal(bytes(d, id).res(2999), undefined)
  }
})

test('pixel and vector mask properties stay independent when one is changed or removed', () => {
  let d = createDocument(100, 80, '#882211')
  const id = 1
  act(d, { op: 'vectorMask', id, ...rect, density: 0.6, feather: 1.5 })
  assert.equal(userMask(get(d, id)), undefined)
  act(d, { op: 'mask', id, x: 14, y: 0, width: 31, height: 65 })
  act(d, { op: 'maskOptions', id, density: 0.7, feather: 2.25 })
  d = read(d)
  const orig = bytes(d, id)
  act(d, { op: 'vectorMask', id, action: 'options', invert: true, density: 0.22, linked: false })
  d = read(d)
  assert.deepEqual(bytes(d, id).channel(-2), orig.channel(-2))
  const l = get(d, id)
  assert.equal(l.vectorMask.notLink, true)
  assert.equal(l.mask.userMaskFeather, 2.25)
  assert.equal(l.mask.vectorMaskFeather, 1.5)
  close(l.mask.userMaskDensity, 0.7, 0.004)
  close(l.mask.vectorMaskDensity, 0.22, 0.004)
  const alt = snapshot(d)
  act(d, { op: 'removeMask', id })
  const preserved = get(read(d), id)
  assert.equal(userMask(preserved), undefined)
  close(preserved.mask.vectorMaskDensity, 0.22, 0.004)
  act(alt, { op: 'vectorMask', id, action: 'remove' })
  const only = get(read(alt), id)
  assert.equal(only.vectorMask, undefined)
  assert.equal(only.mask.userMaskFeather, 2.25)
  assert.equal(only.mask.vectorMaskDensity, undefined)
  assert.deepEqual(bytes(alt, id).channel(-2), orig.channel(-2))
})
test('dual -2/-3 masks can be painted, detached or collapsed without clipping baked outer strokes', () => {
  for (const depth of [8, 16]) {
    let d = createDocument(100, 80, null, { depth })
    const id = act(d, { op: 'shape', ...rect, ...paint })
    const shape = get(d, id)
    shape.mask = { fromVectorData: true, ...maskCache(d, shape) }
    d = read(d)
    assert.deepEqual(sample({ ...d, recompose: true }, 7, 40), [39, 68, 145, 255])
    act(d, { op: 'mask', id, x: 0, y: 0, width: 58, height: 80 })
    act(d, { op: 'maskOptions', id, feather: 1.25, density: 0.8 })
    d = read(d)
    const before = bytes(d, id)
    const layer = get(d, id)
    assert.equal(userMask(layer).canvas.width, 58)
    assert.equal(layer.mask.fromVectorData, true)
    assert.equal(layer.realMask.canvas.width, 58)
    act(d, { op: 'editShape', id, radius: 8 })
    d = read(d)
    assert.deepEqual(bytes(d, id).channel(-3), before.channel(-3))
    assert.notDeepEqual(bytes(d, id).channel(-2), before.channel(-2))
    act(d, {
      op: 'maskStroke',
      id,
      points: [
        [30, 10],
        [30, 60],
      ],
      size: 12,
      value: 0,
    })
    d = read(d)
    close(sample({ ...d, recompose: true }, 30, 34)[3], 51, 3)
    const both = bytes(d, id)
    act(d, { op: 'editShape', id, kind: 'fill' })
    const fill = get(read(d), id)
    assert.equal(fill.vectorMask, undefined)
    assert.equal(fill.realMask, undefined)
    assert.equal(fill.mask.userMaskFeather, 1.25)
    assert.deepEqual(bytes(d, id).channel(-2), both.channel(-3))
    const alt = openDocument(both.v)
    act(alt, { op: 'removeMask', id })
    const vector = get(read(alt), id)
    assert.equal(userMask(vector), undefined)
    assert.ok(vector.vectorMask.paths.length)
  }
})
test('readback audit catches a shifted control point or a changed gradient, rejects bad edits atomically', () => {
  const d = createDocument(100, 80)
  const id = act(d, { op: 'shape', ...rect, gradient })
  const old = saveDocument(d)
  for (const o of [
    { strokeWidth: -1 },
    { matrix: [1, 2] },
    { dashes: [0, 0] },
    { paths: [{ knots: [[NaN, 0]] }] },
    { radius: [2, 0] },
    { kind: 'path', paths: [{ knots: [{ linked: true, points: [5, 0, 10, 0, 20, 30] }] }] },
  ])
    assert.throws(() => act(d, { op: 'editShape', id, ...o }))
  assert.deepEqual(saveDocument(d), old)
  const alt = openDocument(old)
  get(alt, id).vectorMask.paths[0].knots[0].points[0] += 0.25
  get(alt, id).vectorStroke.lineWidth.value++
  assert.match(structureDifferences(d, alt).issues[0].field, /knots/)
  const changed = openDocument(old)
  get(changed, id).vectorFill.colorStops[0].color.g = 0
  assert.match(structureDifferences(d, changed).issues[0].field, /colorStops/)
})
