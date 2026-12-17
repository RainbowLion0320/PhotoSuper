import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument,
  saveDocument,
  applyOperation as op,
  flatten,
  locate,
  snapshot,
  renderDocument,
} from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { verifySaved } from '../core/audit.js'
import { boardRegion, describeBoard, describeBoards, boardOf } from '../core/artboards.js'
import { boardLayers, guideIds } from '../core/artboard-guides.js'
import { boardDocument, renderBoard } from '../core/artboard-export.js'

const edit = (d, action, p = {}) => op(d, { op: 'artboard', action, ...p })
const at = (d, id) => locate(d, id).l
const reload = (d) => verifySaved(d, saveDocument(d))
const pixel = (c, x, y) => Array.from(c.getContext('2d').getImageData(x, y, 1, 1).data)
const size = (d) => [d.width, d.height]
const xy = (d, id) => [at(d, id).left, at(d, id).top]
const start = (d, bg = 'white') =>
  edit(d, 'fromLayers', {
    ids: d.layers.map((l) => l.id),
    name: 'Master',
    width: d.width,
    height: d.height,
    x: 0,
    y: 0,
    background: bg,
  })
const guide = (d, action, p) => op(d, { op: 'guide', action, ...p })
const rect = (d, above, x = 4, y = 3) =>
  op(d, { op: 'rect', x, y, width: 3, height: 2, color: '#d23344', above })
test('Artboard names and independent backgrounds survive high-depth PSD/PSB writes and reopens', () => {
  for (const [mode, depth] of [
    ['RGB', 8],
    ['RGB', 16],
    ['RGB', 32],
    ['Grayscale', 8],
    ['Lab', 16],
    ['CMYK', 8],
  ])
    for (const psb of [false, true]) {
      let d = reload(createDocument(32, 24, null, { mode, depth, psb }))
      const a = start(d, 'transparent')
      const b = edit(d, 'create', {
        width: 24,
        height: 32,
        name: '自定义画板 🎨',
        gap: 9,
        background: '#3f94c6',
      })
      d = reload(d)
      assert.deepEqual(size(d), [65, 32])
      assert.equal(at(d, b).name, '自定义画板 🎨')
      const tag = scanPSD(d.original).globalBlocks.find((t) => t.key === 'artd')
      assert.equal(tag.large, psb)
      assert.equal(describeBoards(d).count, 2)
      assert.equal(describeBoard(at(d, a)).background, 'transparent')
      assert.equal(describeBoard(at(d, b)).background, '#3f94c6')
      assert.deepEqual(
        pixel(renderBoard(d, b), 0, 0),
        mode === 'Grayscale' ? [128, 128, 128, 255] : [63, 148, 198, 255],
      )
      edit(d, 'settings', {
        background: 'black',
        autoNestEnabled: false,
        autoPositionEnabled: false,
        autoExpandEnabled: false,
        shrinkwrapOnSaveEnabled: true,
      })
      const c = edit(d, 'create', { width: 11, height: 21 })
      d = reload(d)
      assert.equal(describeBoard(at(d, c)).background, 'black')
      assert.equal(describeBoard(at(d, c)).x, 0)
      assert.equal(d.artboards.shrinkwrapOnSaveEnabled, true)
      assert.equal(d.artboards.autoNestEnabled, false)
      edit(d, 'release', { id: b })
      edit(d, 'release', { id: a })
      op(d, { op: 'delete', id: c })
      d = reload(d)
      assert.equal(d.artboards, undefined)
      assert.equal(scanPSD(d.original).globalKeys.includes('artd'), false)
    }
})
test('Guide layout on one board preserves global guides and rebases other boards through duplication and deletion', () => {
  let d = createDocument(100, 75)
  guide(d, 'add', { direction: 'vertical', location: 12 })
  const a = start(d)
  guide(d, 'layout', { boardId: a, columns: 2 })
  const b = edit(d, 'duplicate', { id: a, gap: 10 })
  d = reload(d)
  const values = () => d.guides.map((g) => g.location)
  assert.deepEqual(values(), [12, 0, 50, 100, 110, 160, 210])
  assert.deepEqual(guideIds(at(d, b)), [4, 5, 6])
  const old = snapshot(d)
  guide(d, 'layout', { boardId: a, rows: 1 })
  d = reload(d)
  assert.deepEqual(values(), [12, 110, 160, 210, 0, 75])
  assert.deepEqual(guideIds(at(d, b)), [1, 2, 3])
  assert.deepEqual(guideIds(at(d, a)), [4, 5])
  assert.deepEqual(guideIds(at(old, a)), [1, 2, 3])
  assert.throws(() => guide(d, 'remove', { boardId: b, index: 0 }))
  guide(d, 'remove', { index: 1 })
  assert.deepEqual(guideIds(at(d, b)), [1, 2])
  guide(d, 'clear', { boardId: a })
  assert.deepEqual(values(), [12, 160, 210])
  edit(d, 'update', { id: b, x: 140 })
  assert.deepEqual(values(), [12, 190, 240])
  guide(d, 'layout', { boardId: a, columns: 1 })
  op(d, { op: 'delete', id: b })
  d = reload(d)
  assert.deepEqual(values(), [12, 0, 100])
  assert.deepEqual(guideIds(at(d, a)), [1, 2])
  guide(d, 'clear')
  d = reload(d)
  assert.deepEqual(guideIds(at(d, a)), [])
})
test('Overlapping boards export isolated visible siblings without modifying document state or clipping out-of-bounds pixels', () => {
  const d = createDocument(20, 15)
  const a = start(d, '#c44430')
  rect(d, a)
  const b = edit(d, 'create', { x: 0, y: 0, width: 15, height: 15, background: '#334458' })
  rect(d, b, 12, 10)
  assert.deepEqual(pixel(renderDocument(d), 1, 2), [51, 68, 88, 255])
  assert.deepEqual(pixel(renderDocument(d), 17, 2), [196, 68, 48, 255])
  op(d, { op: 'set', id: b, visible: false })
  const saved = reload(d)
  for (const id of [a, b]) {
    const copy = reload(boardDocument(saved, id))
    assert.equal(copy.layers.length, 1)
    assert.equal(copy.layers[0].hidden, false)
    assert.equal(copy.layers[0].id, id)
    assert.deepEqual(pixel(renderDocument(copy), 1, 2), pixel(renderBoard(d, id), 1, 2))
  }
  assert.equal(at(saved, b).hidden, true)
  assert.equal(saved.layers.length, 2)
  assert.equal(saved.dirty, false)
})
test('Automatic nesting respects artboard locks and can be disabled on a single operation', () => {
  let d = createDocument(20, 12)
  const a = start(d),
    b = edit(d, 'create', { width: 20, height: 12, gap: 8 })
  const layer = rect(d, a)
  const move = (x, fields = {}) => op(d, { op: 'move', id: layer, x, y: 2, ...fields })
  move(34)
  assert.equal(boardOf(d, layer).id, b)
  d = reload(d)
  move(3, { autoNest: false })
  assert.equal(boardOf(d, layer).id, b)
  move(6)
  assert.equal(boardOf(d, layer).id, a)
  move(22)
  assert.equal(boardOf(d, layer), undefined)
  op(d, { op: 'layerOptions', id: layer, protect: { artboards: true } })
  move(32)
  assert.equal(boardOf(d, layer), undefined)
  op(d, { op: 'layerOptions', id: b, protect: { position: true } })
  const old = saveDocument(d)
  assert.throws(() => edit(d, 'update', { id: b, x: 19 }))
  assert.throws(() => edit(d, 'layout', { gap: 10 }))
  assert.throws(() => op(d, { op: 'group', ids: [a, b] }))
  assert.throws(() => op(d, { op: 'reorder', ids: [a], relativeTo: b, where: 'insideTop' }))
  assert.deepEqual(saveDocument(d), old)
})
test('Adaptive variants preserve the subject position, anchored elements and source canvas', () => {
  let d = createDocument(160, 80, '#65782f')
  const a = start(d)
  const title = op(d, { op: 'text', x: 8, y: 20, text: 'Title', size: 12, above: a })
  const bottom = rect(d, a, 144, 74)
  const model = snapshot(d)
  const id = edit(d, 'variants', {
    id: a,
    gap: 10,
    focus: [0.25, 0.5],
    sizes: [
      { name: 'Tall', width: 80, height: 120 },
      { name: 'Square', width: 60, height: 60 },
    ],
  })
  assert.equal(boardLayers(d).length, 3)
  assert.equal(at(d, id).name, 'Square')
  assert.equal(boardLayers(model).length, 1)
  d = reload(d)
  const tall = d.layers.find((l) => l.name === 'Tall'),
    [background, type, badge] = tall.children
  assert.equal(boardRegion(tall).x, 170)
  assert.equal(background.left, 130)
  assert.equal(background.canvas.width, 240)
  assert.equal(type.text.text, 'Title')
  assert.equal(type.text.transform[0], 0.5)
  assert.deepEqual([badge.left, badge.top], [242, 117])
  assert.deepEqual(xy(d, bottom), [144, 74])
  assert.equal(at(d, title).text.transform[0], 1)
  assert.deepEqual(size(d), [320, 120])
  assert.equal(flatten(d.layers).length, 12)
  assert.throws(() => edit(d, 'variants', { id: a, sizes: [{ width: 16384, height: 16384 }] }))
  assert.equal(boardLayers(d).length, 3)
})
test('Position, fit, swap and content transformations leave the original layer editable', () => {
  let d = createDocument(60, 40)
  const a = start(d)
  const layer = rect(d, a, 6, 4)
  d = reload(d)
  edit(d, 'update', { id: a, x: -10, y: -10 })
  assert.deepEqual(size(d), [70, 50])
  assert.deepEqual(xy(d, layer), [6, 4])
  assert.equal(d.artboards.origin.horizontal, 10)
  edit(d, 'fit')
  d = reload(d)
  assert.deepEqual(size(d), [60, 40])
  edit(d, 'update', { id: a, x: 2, y: 6, width: 20, height: 30, moveContents: false })
  assert.deepEqual(xy(d, layer), [6, 4])
  edit(d, 'update', { id: a, width: 40, height: 60, contentFit: 'stretch' })
  assert.deepEqual(xy(d, layer), [10, 2])
  assert.deepEqual(size(at(d, layer).canvas), [6, 4])
  d = reload(d)
  const saved = boardDocument(d, a)
  assert.deepEqual(size(saved), [40, 60])
  assert.deepEqual(xy(saved, layer), [8, -4])
  assert.deepEqual(size(at(reload(saved), layer).canvas), [6, 4])
})
