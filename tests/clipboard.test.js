import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument,
  applyOperation as edit,
  saveDocument,
  openDocument,
  renderDocument,
  locate,
  snapshot,
  flatten,
} from '../core/document.js'
import { copyClip, clipImage } from '../core/clipboard.js'
import { verifySaved } from '../core/audit.js'
import { nativeData, normalizedOutput, attachData } from '../core/precision.js'
import { plateSamples } from '../core/channels.js'
import { maskSamples } from '../core/filter-resources.js'
import { maxSample } from '../core/channel-bytes.js'
import { userMask } from '../core/user-mask.js'
import { scanPSD } from '../core/preserve.js'
const saved = (d) => verifySaved(d, saveDocument(d))
const pixel = (c, x, y) => Array.from(c.getContext('2d').getImageData(x, y, 1, 1).data)
const newDoc = () => createDocument(60, 42, '#9b3c55')
const rect = { op: 'rect', width: 11, height: 9, x: 7, y: 8, color: '#e8178b' }
const select = { op: 'select', kind: 'rectangle', width: 10, height: 6, x: 8, y: 9 }
test('Internal clips are immutable, session scoped and do not dirty the source', () => {
  const a = saved(newDoc()),
    bytes = saveDocument(a)
  const s = {}
  edit(a, { op: 'copy', id: a.layers[0].id }, s)
  assert.equal(a.dirty, false)
  assert.equal(saveDocument(a), bytes)
  const d = newDoc()
  assert.throws(() => edit(d, { op: 'paste' }), /拷贝/)
  assert.throws(() => edit(d, { op: 'paste' }, {}), /拷贝/)
  edit(a, { op: 'fill', id: a.layers[0].id, color: '#666666' })
  edit(d, { op: 'paste', name: '旧内容' }, s)
  assert.deepEqual(pixel(renderDocument(saved(d)), 0, 0), [155, 60, 85, 255])
  assert.equal(d.layers[1].name, '旧内容')
  edit(d, { op: 'copy', id: d.layers[1].id })
  edit(d, { op: 'paste', x: 16, y: -2 })
  assert.equal(saved(d).layers.at(-1).left, 16)
})
test('Copy merged samples the visible image and places it at the original or selection center', () => {
  const d = newDoc()
  const id = edit(d, rect)
  edit(d, select)
  edit(d, { op: 'copy', merged: true })
  edit(d, { op: 'set', id, visible: false })
  edit(d, { op: 'select', kind: 'none' })
  const pasted = edit(d, { op: 'paste', mode: 'inPlace' })
  const a = locate(d, pasted).l
  assert.deepEqual([a.left, a.top, a.canvas.width, a.canvas.height], [8, 9, 10, 6])
  edit(d, { ...select, x: 23, y: 22, width: 20, height: 10 })
  const b = locate(d, edit(d, { op: 'paste' })).l
  assert.deepEqual([b.left, b.top], [28, 24])
  assert.deepEqual(pixel(renderDocument(saved(d)), 30, 27), [232, 23, 139, 255])
  assert.ok(!d.selection && d.previousSelection)
})
test('Paste into and outside create complementary editable masks, including fractional coverage', () => {
  for (const mode of ['inside', 'outside']) {
    const d = newDoc()
    const id = edit(d, rect)
    edit(d, { op: 'copy', id, asPixels: true, selection: { x: 7, y: 8, width: 11, height: 9 } })
    const sel = (d.selection = {
      x: 42,
      y: 34,
      width: 3,
      height: 1,
      mask: Uint8ClampedArray.of(255, 128, 17),
    })
    const a = edit(d, { op: 'paste', mode, keepSelection: true })
    assert.equal(d.selection, sel)
    const restored = saved(d)
    const m = userMask(locate(restored, a).l)
    assert.equal(m.defaultColor, mode === 'outside' ? 255 : 0)
    assert.deepEqual([m.left, m.top, m.right, m.bottom], [42, 34, 45, 35])
    assert.equal(pixel(m.canvas, 1, 0)[0], mode === 'outside' ? 127 : 128)
    const preview = renderDocument(restored)
    assert.equal(pixel(preview, 42, 34)[0], mode === 'outside' ? 155 : 232)
    assert.equal(pixel(preview, 40, 33)[0], mode === 'outside' ? 232 : 155)
  }
})
test('Cut of the last layer keeps a blank layer and a pasteable, editable original. Failed cuts leave both intact', () => {
  const d = saved(newDoc()),
    id = d.layers[0].id
  const result = edit(d, { op: 'cut', id })
  assert.equal(d.layers.length, 1)
  assert.notEqual(id, result)
  assert.equal(pixel(renderDocument(d), 1, 1)[3], 0)
  const l = d.layers[0]
  l.locked = true
  const before = snapshot(d)
  assert.throws(() => edit(d, { op: 'cut', id: l.id }), /锁定/)
  assert.deepEqual(snapshot(d), before)
  const pasted = edit(d, { op: 'paste', mode: 'inPlace' })
  assert.equal(locate(saved(d), pasted).l.name, '背景')
})
test('Cross-document groups keep live type and vectors, parent masks, dimensions and adjacent clipping', () => {
  const a = newDoc(),
    layer = edit(a, { op: 'shape', kind: 'rectangle', x: 9, y: 8, width: 20, height: 22, color: '#0077ee' })
  const title = edit(a, {
    op: 'text',
    name: 'title',
    text: 'Art',
    font: 'ArialMT',
    size: 12,
    x: 11,
    y: 21,
    color: '#ffffff',
  })
  edit(a, { op: 'set', id: title, clipping: true })
  const group = edit(a, { op: 'group', ids: [layer, title], name: 'Block' })
  edit(a, select)
  edit(a, { op: 'maskFromSelection', id: group })
  const src = saved(a)
  const original = saveDocument(src)
  for (const stored of [false, true]) {
    const base = createDocument(190, 100, '#999999')
    const d = stored ? saved(base) : base
    const s = {}
    edit(src, { op: 'copy', ids: [group, title] }, s)
    edit(d, { op: 'paste', x: 43, y: 21 }, s)
    const root = d.layers.at(-1)
    assert.equal(root.children.length, 2)
    const delta = root.children[0].left - locate(src, layer).l.left
    assert.equal(root.mask.left, 8 + delta)
    assert.equal(root.children[1].text.transform[4], 11 + delta)
    const check = saved(d)
    assert.equal(check.layers[1].children[1].text.text, 'Art')
    assert.equal(check.layers[1].children[1].clipping, true)
    assert.ok(check.layers[1].children[0].vectorMask)
    edit(d, { op: 'editText', id: root.children[1].id, text: 'New' })
    const clone = edit(d, { op: 'duplicate', id: root.id })
    const later = saved(d)
    assert.equal(locate(later, clone).l.children[1].text.text, 'New')
    assert.equal(new Set(flatten(later.layers).map((l) => l.id)).size, 7)
    assert.equal(saveDocument(src), original)
  }
})
test('A second paste does not inadvertently bind destination smart object instances to the source', () => {
  const a = newDoc(),
    base = createDocument(19, 13, '#335577')
  const id = edit(a, {
    op: 'placeSmart',
    filename: 'Item.psd',
    x: 8,
    y: 8,
    data: saveDocument(base),
    canvas: renderDocument(base),
  })
  edit(a, { op: 'smartFilter', id, kind: 'invert' })
  const b = edit(a, { op: 'duplicate', id })
  const src = saved(a)
  const s = {},
    d = saved(newDoc())
  edit(src, { op: 'copy', ids: [id, b] }, s)
  edit(d, { op: 'paste', mode: 'inPlace' }, s)
  edit(d, { op: 'paste', x: 28, y: 22 }, s)
  const dest = saved(d)
  const ids = dest.layers.slice(1).map((l) => l.placedLayer.id)
  assert.equal(ids[0], ids[1])
  assert.notEqual(ids[1], ids[2])
  assert.equal(ids[2], ids[3])
  assert.notEqual(ids[0], src.assets[0].id)
  assert.equal(dest.assets.length, 2)
  for (const a of dest.assets) assert.deepEqual(a.data, src.assets[0].data)
  assert.equal(new Set(dest.layers.slice(1).map((l) => l.placedLayer.placed)).size, 4)
  for (const l of dest.layers.slice(1)) assert.equal(l.placedLayer.filter.list.length, 1)
})
for (const depth of [8, 16, 32])
  test('Channel, filter mask and pixel mask scalar transfers at ' + depth + ' bits', () => {
    const d = createDocument(11, 9, '#112233', { depth })
    const id = d.layers[0].id
    edit(d, { op: 'maskFromSelection', id })
    edit(d, { op: 'channel', action: 'add', name: 'Alpha' })
    edit(d, {
      op: 'gradient',
      id,
      target: 'channel',
      index: 0,
      line: [0, 0, 10, 3],
      color: '#ffffff',
      end: '#000000',
    })
    const old = plateSamples(d, 0)
    const base = createDocument(11, 9, '#cccccc')
    const smart = edit(d, {
      op: 'placeSmart',
      filename: 'Object.psd',
      data: saveDocument(base),
      canvas: renderDocument(base),
    })
    edit(d, { op: 'smartFilter', id: smart, kind: 'invert' })
    edit(d, { op: 'cut', id, target: 'channel', index: 0 })
    assert.equal(plateSamples(d, 0)[12], 0)
    edit(d, { op: 'paste', id, target: 'mask' })
    edit(d, { op: 'copy', id, target: 'mask' })
    edit(d, { op: 'paste', id: smart, target: 'filterMask' })
    edit(d, { op: 'copy', id: smart, target: 'filterMask' })
    edit(d, { op: 'paste', id, target: 'channel', index: 0 })
    const restored = saved(d)
    const mask = userMask(locate(restored, id).l).canvas
    const samples = nativeData(mask)?.data || mask.getContext('2d').getImageData(0, 0, 11, 9).data
    const max = maxSample(depth)
    for (const after of [
      maskSamples(locate(restored, smart).l.filterPixels),
      plateSamples(restored, 0),
      old.map((v, i) => samples[4 * i]),
    ]) {
      for (const [i, v] of after.entries())
        assert.ok(Math.abs(v - old[i]) / max < 0.00004, `${i} ${v} vs ${old[i]}`)
    }
  })
for (const depth of [16, 32])
  test('Cut preserves HDR colors and fractional alpha at ' + depth + ' bits', () => {
    const d = createDocument(4, 2, '#ff9900', { depth })
    const id = d.layers[0].id,
      p = normalizedOutput(4, 2, depth)
    const rgb = depth === 32 ? [3.120919, -0.62349, 0.127623] : [58746, 372, 15001]
    const a = depth === 32 ? 0.726186 : 35189
    for (let i = 0; i < 8; i++) p.data.set([...rgb, a], 4 * i)
    attachData(d.layers[0].canvas, p)
    d.selection = { x: 1, y: 0, width: 2, height: 1, mask: Uint8ClampedArray.of(124, 255) }
    edit(d, { op: 'cut', id })
    const newId = edit(d, { op: 'paste', mode: 'inPlace' })
    const restored = saved(d)
    const old = nativeData(locate(restored, id).l.canvas).data,
      next = nativeData(locate(restored, newId).l.canvas).data
    assert.deepEqual(old.slice(4, 7), p.data.slice(0, 3))
    assert.deepEqual(next.slice(0, 3), p.data.slice(0, 3))
    assert.equal(old[11], 0)
    assert.ok(Math.abs(old[7] + next[3] - a) < (depth === 32 ? 0.00001 : 2))
  })
test('Clipboard preview does not alter hidden state or serialize a private clip', () => {
  const d = newDoc()
  const id = edit(d, rect)
  edit(d, { op: 'set', id, visible: false })
  const bytes = saveDocument(d),
    clip = copyClip(d, { id })
  assert.equal(pixel(clipImage(clip).canvas, 0, 0)[0], 232)
  assert.equal(d.layers.at(-1).hidden, true)
  assert.deepEqual(saveDocument(d), bytes)
  assert.equal(scanPSD(bytes).records.length, 2)
  assert.equal(openDocument(bytes).layers.at(-1).hidden, true)
})
