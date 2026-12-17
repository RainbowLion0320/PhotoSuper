import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  applyOperation as edit,
  createDocument,
  saveDocument,
  openDocument,
  locate,
  renderDocument,
  snapshot,
  inspectDocument,
} from '../core/document.js'
import { verifySaved, structureDifferences } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { metadataEntries, descriptorRows } from '../core/layer-metadata.js'
import { readDescriptor } from '../core/descriptor-bytes.js'
import { resolveLayerStates } from '../core/layer-comps.js'
import { renderComp, compSheet } from '../core/proof-sheet.js'
import { sourceCanvas, updateContents } from '../core/smart-contents.js'
import { extractAsset } from '../core/linked-data.js'
import { view } from '../core/resources.js'
const get = (d, id) => locate(d, id).l
const comp = (d, action, o = {}) => edit(d, { op: 'comp', action, ...o })
const rect = (d, color = '#113355') => edit(d, { op: 'rect', x: 3, y: 5, width: 18, height: 12, color })
const reopen = (d) => verifySaved(d, saveDocument(d))
const pixel = (c, x = 4, y = 8) => [...c.getContext('2d').getImageData(x, y, 1, 1).data]
const ink = (d, x) => pixel(renderDocument(d), x)
const merged = (bytes) => bytes.slice(scanPSD(bytes).composite)
const shmd = (bytes, id) => {
  const r = scanPSD(bytes).records.find((r) => r.id === id)
  return metadataEntries(
    bytes,
    r.blocks.find((b) => b.key === 'shmd'),
  )
}
const settings = (b, id) => readDescriptor(shmd(b, id).find((e) => e.key === 'cmls').data)

test('PSD and PSB switch only the recorded properties and restore the last unsaved state', () => {
  for (const psb of [false, true]) {
    let d = createDocument(140, 60, '#cc6018', { depth: psb ? 16 : 8, psb })
    const id = rect(d),
      type = edit(d, { op: 'text', text: 'Title', x: 16, y: 47, size: 18 })
    comp(d, 'add', { name: 'Front', comment: 'Title & callout' })
    edit(d, { op: 'set', id: type, visible: false })
    edit(d, { op: 'move', id, x: 85, y: 3 })
    edit(d, { op: 'set', id, opacity: 0.48, fillOpacity: 0.88, blendMode: 'screen' })
    comp(d, 'add', { name: 'Back', appearance: false })
    d = reopen(d)
    edit(d, { op: 'move', id, x: 44, y: 14 })
    assert.equal(d.layerComps.lastApplied, undefined)
    const history = snapshot(d)
    comp(d, 'apply', { ref: 'Front' })
    assert.equal(get(history, id).left, 44)
    assert.equal(get(d, id).left, 3)
    assert.equal(get(d, id).opacity, 1)
    assert.equal(get(d, id).blendMode, 'normal')
    assert.ok(!get(d, type).hidden)
    d = reopen(d)
    comp(d, 'apply', { index: 1 })
    assert.equal(get(d, id).left, 85)
    assert.equal(get(d, id).opacity, 1)
    assert.ok(get(d, type).hidden)
    d = reopen(d)
    comp(d, 'restore')
    assert.equal(get(d, id).left, 44)
    assert.equal(get(d, id).top, 14)
    assert.equal(get(d, id).blendMode, 'screen')
    assert.ok(Math.abs(get(d, id).opacity - 0.48) < 0.005)
    assert.ok(get(d, type).hidden)
    assert.equal(reopen(d).layerComps.lastApplied, undefined)
  }
})
test('Sparse Photoshop metadata inherits each field separately, including zero values', () => {
  const states = resolveLayerStates(
    [
      { compList: [21] },
      { compList: [42, 51], enabled: false, opacity: 0.8 },
      { compList: [63], opacity: 0 },
      { compList: [0], enabled: true },
    ],
    (s) => s.compList,
  )
  assert.equal(states[21].enabled, true)
  assert.equal(states[42].enabled, false)
  assert.equal(states[51].opacity, 0.8)
  assert.equal(states[63].enabled, false)
  assert.equal(states[0].opacity, 0)
})
test('Selective recapture and duplicate/reorder/clear preserve surrounding layer and composite data', () => {
  let d = createDocument(86, 66, '#cf9034')
  const id = rect(d),
    other = rect(d, '#fdd452')
  d = reopen(d)
  const old = merged(saveDocument(d))
  comp(d, 'add', { name: 'Original' })
  comp(d, 'duplicate', { index: 0 })
  comp(d, 'options', { index: 1, name: 'B', comment: 'Notes' })
  comp(d, 'reorder', { index: 1, to: 0 })
  const b = saveDocument(d)
  assert.deepEqual(merged(b), old)
  d = verifySaved(d, b)
  edit(d, { op: 'set', id, opacity: 0.35, visible: false })
  edit(d, { op: 'set', id: other, visible: false })
  edit(d, { op: 'move', id, x: 34, y: 8 })
  comp(d, 'update', { ref: 'B', ids: [id], record: ['visibility'] })
  d = reopen(d)
  comp(d, 'apply', { index: 0 })
  assert.equal(get(d, id).opacity, 1)
  assert.equal(get(d, id).left, 3)
  assert.equal(get(d, id).hidden, true)
  assert.ok(!get(d, other).hidden)
  const copy = edit(d, { op: 'duplicate', id })
  const dup = saveDocument(d)
  assert.equal(view(settings(dup, copy).at('LyrI').payload).getInt32(0), copy)
  const list = descriptorRows(settings(dup, copy).at('layerSettings'))
  assert.equal(list.length, 3)
  d = verifySaved(d, dup)
  comp(d, 'remove', { ref: 'Original' })
  d = reopen(d)
  assert.equal(d.layerComps.list.length, 1)
  comp(d, 'clear')
  const clear = saveDocument(d)
  assert.equal(verifySaved(d, clear).layerComps, undefined)
  assert.ok(!shmd(clear, id).some((e) => e.key === 'cmls'))
})
test('A style can be applied and removed by comps, including after reversing their order', () => {
  let d = createDocument(70, 50, '#dd423f')
  const id = rect(d)
  comp(d, 'add', { name: 'Plain' })
  edit(d, { op: 'effect', id, kind: 'solidFill', color: '#ffffff' })
  edit(d, { op: 'effect', id, kind: 'stroke', color: '#ffee33', size: 1 })
  comp(d, 'add', { name: 'Outlined' })
  d = reopen(d)
  comp(d, 'reorder', { index: 0, to: 1 })
  d = reopen(d)
  for (let round = 0; round < 3; round++) {
    comp(d, 'apply', { ref: 'Plain' })
    d = reopen(d)
    assert.equal(get(d, id).effects, undefined)
    assert.deepEqual(ink(d, 9), [17, 51, 85, 255])
    comp(d, 'apply', { ref: 'Outlined' })
    d = reopen(d)
    assert.ok(get(d, id).effects.stroke.length)
    assert.deepEqual(ink(d, 9), [255, 255, 255, 255])
  }
})
test('Groups, type and vectors translate exactly once, including repeated quantized saves and resizes', () => {
  let d = createDocument(200, 200, '#d45522')
  const id = edit(d, { op: 'shape', kind: 'ellipse', x: 12, y: 13, width: 48, height: 35, color: '#002255' })
  const type = edit(d, { op: 'text', text: 'Label', x: 7, y: 14, size: 11 })
  const group = edit(d, { op: 'group', ids: [id, type], name: 'Labels' })
  d = reopen(d)
  const paths = get(d, id).vectorMask.paths
  const start = get(d, type).text.transform
  comp(d, 'add', { name: 'A' })
  edit(d, { op: 'transform', ids: [group], matrix: [1, 0, 0, 1, 9, -4] })
  comp(d, 'add', { name: 'B' })
  for (let i = 0; i < 4; i++) {
    comp(d, 'apply', { ref: 'A' })
    d = reopen(d)
    assert.deepEqual(get(d, id).vectorMask.paths, paths)
    assert.deepEqual(get(d, type).text.transform, start)
    comp(d, 'apply', { ref: 'B' })
    d = reopen(d)
    assert.equal(get(d, type).text.transform[4], start[4] + 9)
  }
  edit(d, { op: 'imageSize', width: 400, height: 400 })
  d = reopen(d)
  comp(d, 'apply', { ref: 'A' })
  assert.equal(get(d, type).text.transform[4], start[4] * 2)
  assert.equal(get(d, type).text.transform[5], start[5] * 2)
})
function child() {
  const d = createDocument(56, 52, '#cc4422', { psb: true })
  const id = edit(d, { op: 'rect', x: 0, y: 0, width: 56, height: 52, color: '#1122ff' })
  comp(d, 'add', { name: '蓝色' })
  edit(d, { op: 'set', id, visible: false })
  comp(d, 'add', { name: '红色' })
  return d
}
test('Smart Object instances keep independent comp choices across parent switching, reload and child saves', async () => {
  let d = createDocument(132, 60, '#ffffff')
  const inner = child(),
    data = saveDocument(inner)
  const id = edit(d, {
    op: 'placeSmart',
    filename: 'Choice.psb',
    x: 0,
    y: 4,
    canvas: renderDocument(inner),
    data,
  })
  const other = edit(d, { op: 'duplicate', id })
  edit(d, { op: 'move', id: other, x: 70, y: 4 })
  d = reopen(d)
  assert.equal(inspectDocument(d).layers[0].smart.comps.list[0].name, '蓝色')
  edit(d, { op: 'smartComp', id, ref: '蓝色' })
  comp(d, 'add', { name: 'First', smart: true })
  edit(d, { op: 'smartComp', id, compId: -1 })
  edit(d, { op: 'smartComp', id: other, index: 0 })
  comp(d, 'add', { name: 'Second', smart: true })
  const blue = [17, 34, 255, 255],
    red = [204, 68, 34, 255]
  for (const index of [0, 1, 0]) {
    d = reopen(d)
    comp(d, 'apply', { index })
    d = reopen(d)
    assert.deepEqual(ink(d, 4), index ? red : blue)
    assert.deepEqual(ink(d, 76), index ? blue : red)
    assert.deepEqual(extractAsset(d, get(d, id)).data, data)
  }
  assert.deepEqual(pixel(await sourceCanvas(d, get(d, id))), blue)
  assert.deepEqual(pixel(await sourceCanvas(d, get(d, other))), red)
  edit(d, { op: 'smartTransform', id, x: 4, y: 3, width: 32, height: 30 })
  assert.deepEqual(ink(d, 14), blue)
  const f = extractAsset(d, get(d, id))
  edit(inner, { op: 'set', id: 2, name: 'Blue layer' })
  edit(d, updateContents(id, inner, f))
  d = reopen(d)
  assert.deepEqual(ink(d, 14), blue)
  assert.deepEqual(ink(d, 76), red)
  comp(inner, 'remove', { index: 0 })
  edit(d, updateContents(id, inner, extractAsset(d, get(d, id))))
  d = reopen(d)
  assert.equal(get(d, id).placedLayer.comp, -1)
  assert.deepEqual(ink(d, 14), red)
})
test('Contact sheets and previews are isolated. Bad selectors, record masks and partial edits fail atomically', () => {
  const d = child(),
    old = saveDocument(d)
  assert.deepEqual(pixel(renderComp(d, { ref: '蓝色' })), [17, 34, 255, 255])
  assert.ok(compSheet(d).width > 1000)
  assert.deepEqual(saveDocument(d), old)
  for (const o of [{ index: 2 }, { index: 0, ref: '蓝色' }, { compId: 54 }])
    assert.throws(() => comp(d, 'apply', o))
  assert.throws(() => comp(d, 'update', { index: 0, ids: [2000] }))
  assert.throws(() => comp(d, 'update', { index: 0, record: ['unknown'] }))
  assert.deepEqual(saveDocument(d), old)
  comp(d, 'options', { index: 1, name: '蓝色' })
  assert.throws(() => comp(d, 'apply', { ref: '蓝色' }))
  const next = openDocument(old)
  const audit = structureDifferences(d, next)
  assert.ok(audit.issues.some((x) => x.field === 'name'))
})
