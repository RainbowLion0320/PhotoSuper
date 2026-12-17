import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  applyOperation as edit,
  createDocument as create,
  saveDocument as save,
  openDocument as open,
  renderDocument,
  locate,
  flatten,
  snapshot,
} from '../core/document.js'
import { prepareSmartLayers } from '../core/smart-contents.js'
import { smartCanvas } from '../core/smart-pixels.js'
import { compareCanvases } from '../core/difference.js'
import { verifySaved } from '../core/audit.js'
import { extractAsset } from '../core/linked-data.js'
import { operationGuide, operationSchema } from '../cli/operation-guide.js'

const at = (d, id) => locate(d, id).l
const reopen = (d) => verifySaved(d, save(d))
const compare = (a, b) => compareCanvases(renderDocument(a), renderDocument(b))
function place(doc, child, options = {}) {
  return edit(doc, {
    op: 'placeSmart',
    data: save(child),
    canvas: smartCanvas(child),
    filename: child.psb ? 'nested.psb' : 'nested.psd',
    x: 16,
    y: 10,
    ...options,
  })
}
function content(opts = {}) {
  const d = create(110, 64, '#1a3422', { psb: true, ...opts })
  edit(d, {
    op: 'shape',
    kind: 'rectangle',
    x: 10,
    y: 6,
    width: 88,
    height: 51,
    color: '#267f64',
    radius: [4, 4, 4, 4],
    name: 'Panel',
  })
  edit(d, {
    op: 'text',
    name: 'Heading',
    x: 15,
    y: 38,
    text: 'Title',
    color: '#ffffff',
    size: 18,
    font: 'ArialMT',
  })
  return d
}
const restore = (d, id, extra = {}) => edit(d, { op: 'smartToLayers', id, ...extra })

test('converting one instance keeps its hidden original and shared source, and the new title is independent', () => {
  let d = create(272, 117, '#eeeeee')
  const id = place(d, content()),
    copy = edit(d, { op: 'duplicate', id })
  edit(d, { op: 'move', id: copy, x: 150, y: 10 })
  d = reopen(d)
  const original = extractAsset(d, at(d, id)).data,
    before = snapshot(d)
  const group = restore(d, id)
  assert.equal(compare(before, d).max, 0)
  assert.equal(at(d, id).hidden, true)
  assert.equal(at(d, copy).hidden, false)
  assert.equal(at(d, group).children.length, 3)
  const title = at(d, group).children[2]
  assert.deepEqual(title.text.transform.slice(4), [31, 48])
  assert.equal(at(d, group).children[1].type, 'vector')
  edit(d, { op: 'editText', id: title.id, text: 'River' })
  d = reopen(d)
  assert.equal(at(d, title.id).text.text, 'River')
  assert.equal(d.assets.length, 1)
  for (const smart of [id, copy]) {
    const data = extractAsset(d, at(d, smart)).data
    assert.deepEqual(Buffer.from(data), Buffer.from(original))
    assert.equal(open(data).layers[2].text.text, 'Title')
  }
  const ids = flatten(d.layers).map((l) => l.id)
  assert.equal(new Set(ids).size, ids.length)
})

test('original size uses the placement center, current size keeps live text, the group mask and blend', () => {
  const parent = create(310, 220, '#a048ed')
  const id = place(parent, content(), { x: 64, y: 58, width: 165, height: 96, rotation: 17 })
  edit(parent, { op: 'mask', id, x: 50, y: 62, width: 166, height: 90 })
  edit(parent, { op: 'set', id, opacity: 0.75, blendMode: 'multiply' })
  const d = reopen(parent),
    orig = snapshot(d)
  const a = restore(d, id, { keepOriginal: false, name: 'Detail' })
  const b = restore(orig, id, { placement: 'original', keepOriginal: false })
  const saved = reopen(d),
    centered = reopen(orig)
  assert.equal(saved.assets.length, 0)
  for (const group of [at(saved, a), at(centered, b)]) {
    assert.equal(group.blendMode, 'multiply')
    assert.equal(group.opacity, 191 / 255)
    assert.equal(group.mask.left, 50)
    assert.equal(group.mask.canvas.height, 90)
    assert.equal(group.children[2].type, 'text')
  }
  assert.equal(at(saved, a).name, 'Detail')
  assert.ok(
    Math.abs(at(saved, a).children[2].text.transform[0] - Math.cos((17 * Math.PI) / 180) * 1.5) < 1e-6,
  )
  assert.deepEqual(at(centered, b).children[2].text.transform, [1, 0, 0, 1, 107, 112])
  assert.ok(compare(parent, saved).mae < compare(parent, centered).mae)
})

test('internal pixels beyond the embedded canvas stay editable behind a group vector mask', () => {
  let d = create(220, 147, '#ffffff')
  const child = create(86, 52, '#387794')
  edit(child, { op: 'rect', x: -19, y: -4, width: 150, height: 38, color: '#d63399' })
  const id = place(d, child, { x: 43, y: 62 })
  d = reopen(d)
  const prev = snapshot(d)
  const gid = restore(d, id)
  const saved = reopen(d)
  assert.equal(at(saved, gid).children[1].left, 24)
  assert.ok(at(saved, gid).vectorMask)
  assert.equal(compare(prev, saved).max, 0)
})

test('selected layer comp is applied only to the extracted instance', () => {
  const inner = create(50, 45, '#995522', { psb: true })
  const blue = edit(inner, { op: 'rect', x: 0, y: 0, width: 50, height: 45, color: '#1155ff' })
  edit(inner, { op: 'comp', action: 'add', name: 'A' })
  edit(inner, { op: 'set', id: blue, visible: false })
  edit(inner, { op: 'comp', action: 'add', name: 'B' })
  const d = create(176, 105, '#452244')
  const id = place(d, inner)
  edit(d, { op: 'smartComp', id, ref: 'A' })
  const before = reopen(d)
  const gid = restore(d, id)
  const after = reopen(d)
  assert.equal(compare(before, after).max, 0)
  assert.equal(at(after, gid).children[1].hidden, false)
  assert.equal(open(extractAsset(after, at(after, id)).data).layers[1].hidden, true)
})

test('nested smart objects keep native smart filters, new identities and shared assets across PSD and PSB', () => {
  for (const depth of [8, 16, 32]) {
    const inner = create(54, 28, '#807755', { depth })
    const child = create(164, 64, '#227744', { depth, psb: true })
    const id = place(child, inner)
    edit(child, { op: 'smartFilter', id, kind: 'gaussian blur', params: { radius: 1.25 } })
    const duplicate = edit(child, { op: 'duplicate', id })
    edit(child, { op: 'move', id: duplicate, x: 90, y: 20 })
    const parent = create(215, 135, '#ddeeff', { depth })
    const instance = place(parent, child)
    const d = reopen(parent)
    const group = restore(d, instance, { keepOriginal: false })
    const expanded = reopen(d)
    const [, a, b] = at(expanded, group).children
    assert.equal(a.placedLayer.id, b.placedLayer.id)
    assert.notEqual(a.placedLayer.placed, b.placedLayer.placed)
    assert.equal(expanded.assets.length, 1)
    assert.equal(expanded.filterStore.byId.size, 2)
    edit(expanded, { op: 'smartFilter', id: b.id, action: 'update', index: 0, params: { radius: 4 } })
    const result = reopen(expanded)
    assert.equal(at(result, b.id).placedLayer.filter.list[0].filter.radius.value, 4)
    assert.equal(at(result, a.id).placedLayer.filter.list[0].filter.radius.value, 1.25)
  }
})

test('single clean content restores one layer and retains clipping, label and opacity', () => {
  let d = create(220, 110, '#283e34')
  const low = edit(d, { op: 'rect', x: 5, y: 10, width: 52, height: 28, color: '#227744', name: 'Rectangle' })
  edit(d, { op: 'set', id: low, opacity: 0.4, clipping: true })
  const id = edit(d, { op: 'convertSmart', id: low })
  edit(d, { op: 'layerOptions', id, label: 'blue' })
  d = reopen(d)
  const gid = restore(d, id, { keepOriginal: false })
  const saved = reopen(d),
    l = at(saved, gid)
  assert.equal(l.type, 'pixel')
  assert.equal(l.layerColor, 'blue')
  assert.equal(l.clipping, true)
  assert.equal(l.opacity, 0.4)
  assert.equal(saved.assets.length, 0)
  assert.equal(saved.layers.length, 2)
})

test('perspective text and warp offer an original-size fallback, and failures cannot mutate the parent', () => {
  for (const opts of [{ quad: [18, 15, 114, 12, 112, 84, 9, 65] }, { warp: { style: 'arc', bend: 35 } }]) {
    const d = create(204, 128)
    const id = place(d, content(), opts)
    const prior = save(d)
    assert.throws(() => restore(d, id), /原始尺寸/)
    assert.equal(d.layers.length, 2)
    assert.ok(at(d, id).placedLayer)
    assert.deepEqual(save(d), prior)
    const target = restore(d, id, { placement: 'original' })
    assert.equal(at(reopen(d), target).children[2].type, 'text')
  }
})

test('never follows a linked path and rejects protected or invalid requests before removing an instance', async () => {
  let d = create(160, 90)
  const link = place(d, content(), { linked: true, linkPath: '../not-opened/title.psb' })
  const id = place(d, content())
  const pixel = d.layers[0].id
  d = reopen(d)
  assert.throws(() => restore(d, link), /外部文件/)
  await assert.rejects(() => prepareSmartLayers(d, at(d, link), () => assert.fail()), /外部文件/)
  assert.throws(() => restore(d, pixel), /智能对象/)
  for (const args of [{ placement: 'invalid' }, { keepOriginal: 1 }, { interpolation: 'invalid' }]) {
    assert.throws(() => restore(d, id, args))
    assert.equal(
      operationSchema('smartToLayers').safeParse({ op: 'smartToLayers', id, ...args }).success,
      false,
    )
  }
  assert.equal(operationGuide({ op: 'smartToLayers' }).scope, 'canvas')
  edit(d, { op: 'layerOptions', id, protect: { all: true } })
  assert.throws(() => restore(d, id), /解锁/)
  assert.equal(at(d, id).hidden, false)
})
