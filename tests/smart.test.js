import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  applyOperation as edit,
  openDocument,
  createDocument,
  inspectDocument,
  renderDocument,
  saveDocument,
  locate,
  flatten,
  snapshot,
  surface,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { assetById, extractAsset, linkedRecords } from '../core/linked-data.js'
import { openContents, updateContents, sourceCanvas } from '../core/smart-contents.js'
import {
  homography,
  project,
  inverseMatrix,
  placementTransforms,
  projectedPixels,
} from '../core/projective.js'
import { nativeData, attachData } from '../core/precision.js'
import { scanPSD } from '../core/preserve.js'
import { readDescriptor } from '../core/descriptor-bytes.js'

const reopen = (d) => verifySaved(d, saveDocument(d))
const layer = (d, id) => locate(d, id).l
const placement = (d, id) => layer(d, id).placedLayer
const original = (d, id) => extractAsset(d, layer(d, id))
const pixel = (canvas, x, y) => [...canvas.getContext('2d').getImageData(x, y, 1, 1).data]
const near = (actual, expected) => assert.ok(actual.every((v, i) => Math.abs(v - expected[i]) < 1e-8))
function material(color = '#336699', w = 24, h = 18) {
  const inner = createDocument(w, h, color, { psb: true })
  edit(inner, { op: 'shape', kind: 'ellipse', x: 3, y: 4, width: 10, height: 8, color: '#febe40' })
  edit(inner, { op: 'text', text: '原稿', x: 1, y: 12, font: 'ArialMT', size: 7, color: '#eaeafa' })
  return { canvas: renderDocument(inner), filename: '内嵌的文稿.psb', data: saveDocument(inner) }
}
const q = [4, 7, 51, 9, 42, 48, 8, 35]

test('projection and inverse, Photoshop perspective carrier, flip and validation', () => {
  const m = homography(q),
    inv = inverseMatrix(m),
    p = placementTransforms(q)
  assert.deepEqual(p.nonAffineTransform, q)
  for (const [i, [x, y]] of [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ].entries()) {
    near(project(m, x, y), q.slice(2 * i, 2 * i + 2))
    near(project(inv, ...q.slice(2 * i, 2 * i + 2)), [x, y])
    near(
      p.transform.slice(i * 2, i * 2 + 2),
      [q[i * 2], q[i * 2 + 1]].map((v) => v * (m[6] * x + m[7] * y + 1)),
    )
  }
  assert.throws(() => homography([0, 0, 1, 1, 0, 1, 1, 0]), /折叠/)
  const src = surface(2, 1)
  const g = src.getContext('2d')
  g.fillStyle = '#0000ee'
  g.fillRect(0, 0, 1, 1)
  const result = projectedPixels(src, [4, 0, 0, 0, 0, 2, 4, 2], { interpolation: 'bilinear' })
  assert.equal(pixel(result.canvas, 0, 1)[3], 0)
  assert.deepEqual(pixel(result.canvas, 2, 1), [0, 0, 238, 191])
  const precision = attachData(src, {
    width: 2,
    height: 1,
    data: Float32Array.of(0.015, 1.1, 1.3, 1, 0.5, 0.7, 0.9, 1),
  })
  const transformed = projectedPixels(precision, [2, 0, 0, 0, 0, 1, 2, 1], { depth: 32 })
  assert.deepEqual(
    [...nativeData(transformed.canvas).data],
    [...Float32Array.of(0.5, 0.7, 0.9, 1, 0.015, 1.1, 1.3, 1)],
  )
})

test('edit shared embedded PSB, isolate one instance and retain earlier history with native text and paths', async () => {
  for (const psb of [true, false]) {
    const mat = material(),
      doc = createDocument(70, 52, null, { psb })
    const id = edit(doc, { op: 'placeSmart', ...mat, x: 3, y: 4 })
    const copy = edit(doc, { op: 'duplicate', id })
    edit(doc, { op: 'smartTransform', id: copy, quad: q })
    const d = reopen(doc)
    assert.equal(d.assets.length, 1)
    assert.equal(placement(d, id).id, placement(d, copy).id)
    assert.notEqual(placement(d, id).placed, placement(d, copy).placed)
    assert.deepEqual(placement(d, copy).nonAffineTransform, q)
    assert.deepEqual(original(d, id).data, mat.data)
    assert.equal(inspectDocument(d).layers[0].smart.instances, 2)
    const before = snapshot(d),
      a = await openContents(d, layer(d, id))
    assert.ok(a.doc.psb)
    edit(a.doc, { op: 'replaceText', find: '原稿', replacement: '更新' })
    edit(d, updateContents(id, a.doc, a.file))
    const re = reopen(d)
    assert.equal(placement(re, id).id, a.file.id)
    assert.deepEqual(placement(re, copy).nonAffineTransform, q)
    assert.equal((await openContents(re, layer(re, copy))).doc.layers[2].text.text, '更新')
    assert.equal((await openContents(before, layer(before, copy))).doc.layers[2].text.text, '原稿')
    edit(re, { op: 'replaceSmart', id: copy, scope: 'instance', ...material('#1b4a5a', 48, 36) })
    const last = reopen(re)
    assert.equal(last.assets.length, 2)
    assert.notEqual(placement(last, id).id, placement(last, copy).id)
    assert.equal(placement(last, copy).width, 48)
    assert.deepEqual(placement(last, copy).nonAffineTransform, q)
    assert.equal((await openContents(last, layer(last, copy))).doc.layers[1].type, 'vector')
    assert.deepEqual(pixel(renderDocument(last), 3, 4), [51, 102, 153, 255])
  }
})

test('relative links have no embedded payload and are never followed, transforms work offline, rebinding changes native tags', async () => {
  const d = createDocument(90, 70),
    mat = material()
  const id = edit(d, { op: 'placeSmart', ...mat, linked: true, linkPath: '../assets/title.psb' })
  const re = reopen(d),
    p = placement(re, id)
  assert.equal(p.external, true)
  const f = assetById(re, p.id)
  assert.equal(f.linkedFile.relativePath, '../assets/title.psb')
  assert.ok(!f.data?.length)
  assert.ok(linkedRecords(re.original).blocks.has('lnkE'))
  assert.throws(() => original(re, id), /外部/)
  let called = 0
  assert.equal(
    await sourceCanvas(
      re,
      layer(re, id),
      () => {
        called++
      },
      true,
    ),
    undefined,
  )
  assert.equal(called, 0)
  edit(re, { op: 'smartTransform', id, rotation: 17 })
  assert.ok(layer(re, id).previewFromCache)
  const last = reopen(re)
  assert.equal(placement(last, id).id, p.id)
  assert.throws(
    () =>
      edit(last, {
        op: 'replaceSmart',
        ...mat,
        id,
        linked: true,
        linkPath: 'https://example.invalid/path.psd',
      }),
    /相对/,
  )
  edit(last, { op: 'replaceSmart', id, ...mat })
  const embedded = reopen(last),
    keys = scanPSD(embedded.original).records[1].keys
  assert.ok(!keys.includes('SoLE') && keys.includes('PlLd') && keys.includes('SoLd'))
  assert.deepEqual(original(embedded, id).data, mat.data)
  edit(embedded, { op: 'rasterSmart', id })
  const flat = reopen(embedded)
  assert.equal(flat.assets.length, 0)
  assert.equal(layer(flat, id).type, 'pixel')
  assert.ok(!scanPSD(flat.original).records[1].keys.some((k) => ['PlLd', 'SoLd', 'SoLE'].includes(k)))
})

test('group copy creates an independent resource only once per shared material, removing the last reference prunes it', () => {
  const doc = createDocument(70, 56)
  const a = edit(doc, { op: 'placeSmart', ...material() })
  const b = edit(doc, { op: 'duplicate', id: a })
  const text = edit(doc, { op: 'text', text: 'Label', size: 11, x: 3, y: 15 })
  const group = edit(doc, { op: 'group', ids: [a, b, text], name: '共享' })
  const d = reopen(doc)
  const copy = edit(d, { op: 'duplicate', id: group, independent: true })
  const re = reopen(d)
  const [x, y, z] = layer(re, copy).children
  assert.equal(re.assets.length, 2)
  assert.notEqual(x.placedLayer.id, placement(re, a).id)
  assert.equal(x.placedLayer.id, y.placedLayer.id)
  assert.equal(z.text.text, 'Label')
  assert.equal(new Set(flatten(re.layers).map((l) => l.id)).size, flatten(re.layers).length)
  edit(re, { op: 'delete', id: copy })
  assert.equal(reopen(re).assets.length, 1)
  edit(re, { op: 'delete', id: group })
  assert.equal(reopen(re).assets.length, 0)
})

test('quilt warp reopens, an unrelated descriptor stays byte identical after movement and independent duplication', async () => {
  const d = createDocument(90, 62)
  const points = Array.from({ length: 28 }, (_, i) => [
    (i % 7) * 4,
    Math.floor(i / 7) * 6 + (i === 10 ? 3 : 0),
  ])
  const id = edit(d, {
    op: 'placeSmart',
    ...material(),
    warp: { style: 'custom', rows: 4, columns: 7, points },
  })
  const first = reopen(d)
  const before = linkedRecords(first.original).byId.get(placement(first, id).id)
  const block = (doc, id) => {
    const tag = scanPSD(doc.original).records[layer(doc, id).source].blocks.find((t) => t.key === 'SoLd')
    return readDescriptor(doc.original.subarray(tag.data, tag.end), 8).at('quiltWarp').bytes
  }
  const old = block(first, id)
  const clone = edit(first, { op: 'duplicate', id, independent: true })
  edit(first, { op: 'move', id: clone, x: 2, y: 1 })
  const last = reopen(first)
  assert.deepEqual(block(last, clone), old)
  assert.deepEqual(block(last, id), old)
  assert.deepEqual(linkedRecords(last.original).byId.get(placement(first, id).id).raw, before.raw)
  const p = placement(last, clone)
  assert.equal(p.warp.customEnvelopeWarp.meshPoints[10].y, 9)
  const src = await sourceCanvas(last, layer(last, clone))
  edit(last, { op: 'smartTransform', id: clone, canvas: src, warp: { style: 'flag', bend: 20 } })
  assert.equal(placement(reopen(last), clone).warp.style, 'flag')
})

test('nested conversions isolate selected layers, outer opacity is applied only once', async () => {
  const d = createDocument(100, 64, null)
  const bottom = edit(d, { op: 'rect', x: 1, y: 1, width: 80, height: 60, color: '#00bbbb' })
  const top = edit(d, { op: 'text', text: 'Caption', size: 12, x: 6, y: 30 })
  edit(d, { op: 'set', id: bottom, opacity: 0.6 })
  const before = pixel(renderDocument(d), 4, 4)
  const one = edit(d, { op: 'convertSmart', id: bottom })
  assert.deepEqual(pixel(renderDocument(d), 4, 4), before)
  const group = edit(d, { op: 'convertSmart', ids: [one, top] })
  const re = reopen(d)
  assert.equal(re.assets.length, 1)
  const nested = await openContents(re, layer(re, group))
  assert.equal(nested.doc.layers.length, 2)
  assert.equal(nested.doc.layers[1].text.text, 'Caption')
  const inner = await openContents(nested.doc, nested.doc.layers[0])
  assert.equal(inner.doc.layers.length, 1)
  assert.equal(inner.doc.layers[0].opacity, 1)
})
