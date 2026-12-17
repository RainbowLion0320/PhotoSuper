import test from 'node:test'
import assert from 'node:assert/strict'
import { writePsd } from 'ag-psd'
import '../cli/engine.js'
import {
  applyOperation as edit,
  createDocument,
  saveDocument,
  openDocument,
  renderDocument,
  inspectDocument,
  locate,
  snapshot,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { resources, view } from '../core/resources.js'
import { layerLocks, labelNames, blendRange } from '../core/layer-options.js'
import { nativeData } from '../core/precision.js'

const get = (d, id) => locate(d, id).l
const reopen = (d) => verifySaved(d, saveDocument(d))
const box = (d, x, y = 5, w = 10, h = 9, color = '#2471b3') =>
  edit(d, { op: 'rect', x, y, width: w, height: h, color })
const ids = (d) => d.layers.map((l) => l.id)
const pixel = (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data]
const composite = (b) => b.slice(scanPSD(b).composite)
const bytes = (b, index) => {
  const r = scanPSD(b).records[index]
  return b.subarray(r.dataStart, r.dataEnd)
}
const record = (b, i, key) => scanPSD(b).records[i].blocks.find((t) => t.key === key)
function layout() {
  const d = createDocument(100, 60, '#7799bb', { psb: true, depth: 16 })
  for (const x of [5, 32, 45, 78]) box(d, x)
  return d
}
test('Color, link, local lock edits preserve adjacent fields, reserved bits, every plane and the merged bytes', () => {
  const source = layout()
  edit(source, { op: 'layerOptions', id: 2, label: 'blue', protect: { composite: true } })
  const b = saveDocument(source)
  const lock = record(b, 1, 'lspf'),
    label = record(b, 1, 'lclr')
  b[lock.data + 1] |= 8
  b[label.data + 6] = 71
  const d = openDocument(b)
  edit(d, {
    op: 'layerOptions',
    ids: [2, 4],
    label: 'green',
    link: 'link',
    protect: { position: true, transparency: true },
  })
  const out = saveDocument(d),
    r = verifySaved(d, out)
  assert.deepEqual(composite(out), composite(b))
  assert.equal(out[record(out, 1, 'lclr').data + 6], 71)
  assert.equal(out[record(out, 1, 'lspf').data + 1] & 8, 8)
  for (const i of [0, 1, 2, 3, 4]) assert.deepEqual(bytes(out, i), bytes(b, i))
  assert.equal(get(r, 2).layerColor, 'green')
  assert.equal(get(r, 2).linkGroup, get(r, 4).linkGroup)
  assert.ok(get(r, 2).protected.composite)
  for (const key of Object.keys(labelNames)) {
    edit(r, { op: 'layerOptions', id: 3, label: key })
    assert.equal(get(reopen(r), 3).layerColor, key)
  }
})
test('Multi-layer group, above, below, move into and out of groups, undo snapshot and ungroup retain order', () => {
  const d = reopen(layout()),
    prior = snapshot(d)
  const g = edit(d, { op: 'group', ids: [4, 2], name: '双层' })
  assert.deepEqual(ids(d), [1, 3, g, 5])
  assert.deepEqual(
    get(d, g).children.map((v) => v.id),
    [2, 4],
  )
  edit(d, { op: 'reorder', ids: [3], relativeTo: g, where: 'insideBottom' })
  edit(d, { op: 'reorder', ids: [5], relativeTo: 4, where: 'below' })
  assert.deepEqual(
    get(d, g).children.map((v) => v.id),
    [3, 2, 5, 4],
  )
  assert.deepEqual(ids(prior), [1, 2, 3, 4, 5])
  const t = reopen(d)
  assert.throws(() => edit(t, { op: 'reorder', ids: [g], relativeTo: 2, where: 'above' }), /子组/)
  assert.deepEqual(ids(t), [1, g])
  edit(t, { op: 'reorder', ids: [2, 5], relativeTo: g, where: 'above' })
  assert.deepEqual(ids(t), [1, g, 2, 5])
  edit(t, { op: 'ungroup', ids: [g] })
  assert.deepEqual(ids(reopen(t)), [1, 3, 4, 2, 5])
  edit(t, { op: 'reorder', ids: [3, 2], where: 'up' })
  assert.deepEqual(ids(t), [1, 4, 3, 5, 2])
  edit(t, { op: 'reorder', ids: [3, 2], where: 'down' })
  assert.deepEqual(ids(t), [1, 3, 4, 2, 5])
})
test('Linked translations survive grouping, disabled links and reordering, without double moves', () => {
  let d = layout()
  const group = edit(d, { op: 'group', ids: [3, 4] })
  edit(d, { op: 'layerOptions', ids: [2, 3, 5], link: 'link' })
  edit(d, { op: 'layerOptions', id: 3, link: 'disable' })
  d = reopen(d)
  assert.equal(get(d, 3).linkGroupEnabled, false)
  const list = resources(d.original, scanPSD(d.original))
  const groupData = list.find((r) => r.id === 1026).payload
  assert.equal(groupData.length, 14)
  assert.equal(view(groupData).getUint16(4), 0)
  edit(d, { op: 'transform', ids: [2, 5], matrix: [1, 0, 0, 1, 1, 3] })
  assert.deepEqual(
    [2, 3, 4, 5].map((i) => get(d, i).left),
    [6, 32, 45, 79],
  )
  edit(d, { op: 'layerOptions', id: 3, link: 'enable' })
  edit(d, { op: 'transform', id: 3, matrix: [1, 0, 0, 1, 1, 3] })
  edit(d, { op: 'reorder', ids: [group], where: 'front' })
  d = reopen(d)
  assert.deepEqual(
    [2, 3, 4, 5].map((i) => get(d, i).left),
    [7, 33, 45, 80],
  )
  assert.equal(get(d, 5).linkGroup, get(d, 3).linkGroup)
  edit(d, { op: 'deleteLayers', ids: [group, 2] })
  d = reopen(d)
  assert.equal(get(d, 5).linkGroup, 0)
  assert.deepEqual(ids(d), [1, 5])
})
test('Unlocking a parent respects explicit child locks, and alpha lock permits color but preserves coverage', () => {
  const d = createDocument(24, 16)
  const layer = d.layers[0],
    ctx = layer.canvas.getContext('2d')
  ctx.fillStyle = '#00ff0080'
  ctx.fillRect(3, 3, 9, 7)
  const group = edit(d, { op: 'group', ids: [1] })
  edit(d, { op: 'layerOptions', id: 1, protect: { transparency: true } })
  edit(d, { op: 'layerOptions', id: group, protect: { all: true } })
  assert.equal(get(d, 1).locked, true)
  assert.throws(() => edit(d, { op: 'fill', id: 1, color: '#ff0000' }), /锁定/)
  assert.throws(() => edit(d, { op: 'layer', above: 1 }), /锁定/)
  const u = reopen(d)
  edit(u, { op: 'layerOptions', id: group, protect: { all: false } })
  assert.equal(get(u, 1).locked, false)
  assert.ok(layerLocks(get(u, 1)).transparency)
  edit(u, { op: 'fill', id: 1, color: '#ff0000' })
  const result = get(reopen(u), 1).canvas
  assert.deepEqual(pixel(result, 0, 0), [0, 0, 0, 0])
  assert.deepEqual(pixel(result, 5, 6), [255, 0, 0, 128])
  assert.throws(() => edit(u, { op: 'clear', id: 1 }), /透明/)
  edit(u, { op: 'layerOptions', id: 1, protect: { transparency: false } })
  edit(u, { op: 'clear', id: 1 })
  assert.equal(pixel(get(u, 1).canvas, 5, 6)[3], 0)
})
test('Unlock a real background without changing its color planes and then move it above its neighbors', () => {
  const canvas = createDocument(20, 12, '#084713').layers[0].canvas
  let d = openDocument(
    writePsd({ width: 20, height: 12, canvas, children: [{ id: 12, canvas, name: 'Background' }] }),
  )
  assert.equal(get(d, 12).background, true)
  const top = box(d, 0)
  assert.throws(() => edit(d, { op: 'reorder', ids: [12], where: 'front' }), /背景/)
  edit(d, { op: 'layerOptions', id: 12, unlockBackground: true })
  edit(d, { op: 'reorder', ids: [12], where: 'front' })
  d = reopen(d)
  assert.deepEqual(ids(d), [top, 12])
  assert.equal(get(d, 12).background, false)
  assert.equal(scanPSD(d.original).records[1].channels.length, 4)
  assert.deepEqual(pixel(renderDocument(d), 13, 4), [8, 71, 19, 255])
})
test('Alignment and spacing use the selection or canvas and reject impossible moves atomically', () => {
  const d = layout()
  edit(d, { op: 'distribute', ids: [2, 3, 4, 5], edge: 'gapX', relative: 'canvas' })
  assert.deepEqual(
    [2, 3, 4, 5].map((i) => get(d, i).left),
    [0, 30, 60, 90],
  )
  edit(d, { op: 'select', kind: 'rectangle', x: 10, y: 15, width: 50, height: 40 })
  edit(d, { op: 'align', ids: [2, 4], edge: 'bottom' })
  assert.deepEqual(
    [2, 3, 4, 5].map((i) => get(d, i).top),
    [46, 5, 46, 5],
  )
  edit(d, { op: 'layerOptions', id: 5, protect: { position: true } })
  assert.throws(() => edit(d, { op: 'align', ids: [2, 3, 5], edge: 'centerX' }), /保护/)
  assert.deepEqual(
    [2, 3, 4, 5].map((i) => get(d, i).left),
    [0, 30, 60, 90],
  )
})
test('Split gray and RGB Blend If, per-channel restrictions, grouped flags and knockouts round trip', () => {
  for (const depth of [8, 16, 32]) {
    const base = createDocument(20, 10, '#808080', { depth, psb: depth === 16 })
    const id = box(base, 0, 0, 20, 10, '#ff0000')
    let d = reopen(base)
    const v = {
      op: 'blending',
      id,
      excludeChannels: [1],
      blendIf: [{ channel: 'gray', underlying: [64, 192, 255, 255] }],
    }
    edit(d, v)
    const a = pixel(renderDocument(d), 10, 5)
    // The same slider chooses 50% coverage at display level 128. Float
    // images blend linear intensity before applying the display curve.
    const mixHalf = (x) =>
      depth === 32 ? 255 * (((128 / 255) ** 2.2 + (x / 255) ** 2.2) / 2) ** (1 / 2.2) : (128 + x) / 2
    assert.ok(Math.abs(a[0] - mixHalf(255)) <= 1)
    assert.equal(a[1], 128)
    assert.ok(Math.abs(a[2] - mixHalf(0)) <= 1)
    const before = bytes(d.original, 1)
    edit(d, {
      op: 'blending',
      id,
      blendIf: [{ channel: 'blue', source: [0, 12, 220, 255] }],
      blendInteriorElements: true,
      blendClippedElements: false,
      layerMaskAsGlobalMask: true,
      vectorMaskAsGlobalMask: true,
      transparencyShapesLayer: false,
      knockout: 'deep',
    })
    d = reopen(d)
    assert.deepEqual(bytes(d.original, 1), before)
    const l = get(d, id)
    assert.equal(l.knockoutDepth, 2)
    assert.equal(l.blendInteriorElements, true)
    assert.equal(l.blendClippendElements, false)
    assert.equal(l.layerMaskAsGlobalMask, true)
    assert.equal(l.vectorMaskAsGlobalMask, true)
    assert.equal(l.transparencyShapesLayer, false)
    assert.deepEqual(blendRange(l, 0).underlying, [64, 192, 255, 255])
    assert.deepEqual(blendRange(l, 3).source, [0, 12, 220, 255])
    assert.deepEqual(inspectDocument(d).layers[0].excludeChannels, [1])
    edit(d, { op: 'blending', id, excludeChannels: [], knockout: 'none' })
    const reset = get(reopen(d), id)
    assert.equal(reset.knockoutDepth, 0)
    assert.equal(reset.channelBlendingRestrictions?.length || 0, 0)
    assert.throws(() => edit(d, { op: 'blending', id, blendIf: [{ channel: 1, source: [0, 70, 30, 100] }] }))
  }
})
test('A layer mask can suppress effects after they render, including the stroke outside the layer', () => {
  const d = createDocument(44, 44)
  const id = box(d, 8, 8, 26, 26)
  edit(d, { op: 'mask', id, x: 0, y: 0, width: 22, height: 44 })
  edit(d, { op: 'effect', id, kind: 'stroke' })
  edit(d, { op: 'blending', id, layerMaskAsGlobalMask: true })
  const c = renderDocument(reopen(d))
  assert.ok(pixel(c, 20, 20)[3] > 200)
  for (let x = 22; x < 44; x++) assert.equal(pixel(c, x, 21)[3], 0)
})
test('Stamp visible, merge visible, rasterize, flatten, and empty-group deletion have distinct effects', () => {
  let d = layout()
  edit(d, { op: 'set', id: 2, visible: false })
  const group = edit(d, { op: 'group', ids: [3, 4] })
  const stamp = edit(d, { op: 'mergeLayers', mode: 'stamp' })
  assert.deepEqual(ids(d), [1, 2, group, 5, stamp])
  assert.ok(nativeData(get(d, stamp).canvas))
  edit(d, { op: 'delete', id: stamp })
  const merged = edit(d, { op: 'mergeLayers', mode: 'visible' })
  d = reopen(d)
  assert.deepEqual(ids(d), [2, merged])
  assert.equal(get(d, 2).hidden, true)
  const t = edit(d, { op: 'text', text: 'Live', font: 'ArialMT', size: 14, x: 2, y: 30 })
  const r = edit(d, { op: 'mergeLayers', id: t })
  assert.equal(get(reopen(d), r).type, 'pixel')
  edit(d, { op: 'mergeLayers', mode: 'flatten' })
  assert.equal(reopen(d).layers.length, 1)
  const g = edit(d, { op: 'emptyGroup' })
  assert.deepEqual(get(reopen(d), g).children, [])
  edit(d, { op: 'ungroup', ids: [g] })
  assert.equal(reopen(d).layers.length, 1)
})
