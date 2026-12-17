import test from 'node:test'
import assert from 'node:assert/strict'
import { initializeCanvas, writePsd } from 'ag-psd'
import { createCanvas } from '@napi-rs/canvas'
import {
  applyOperation as apply,
  createDocument,
  flatten,
  getTextOptions,
  inspectDocument,
  locate,
  openDocument,
  renderDocument,
  saveDocument,
  snapshot,
  withGroupState,
} from '../core/document.js'
import { scanPSD } from '../core/preserve.js'

initializeCanvas(createCanvas)

const roundTrip = (d) => openDocument(saveDocument(d))
const get = (d, id) => locate(d, id).l
const pixel = (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data]
const at = (d, x, y) => pixel(renderDocument(d), x, y)
test('group view state accompanies edits without mutating the open tree or a clean PSD/PSB', () => {
  for (const psb of [true, false]) {
    const d = createDocument(40, 36, '#ffffff', { psb })
    const tile = apply(d, { op: 'rect', x: 1, y: 2, width: 10, height: 9, color: '#895847' })
    const inner = apply(d, { op: 'group', ids: [tile] })
    const outer = apply(d, { op: 'group', ids: [inner] })
    const bytes = saveDocument(withGroupState(d, new Set([outer])))
    const clean = openDocument(bytes)
    assert.equal(get(clean, outer).opened, false)
    assert.equal(get(clean, inner).opened, true)
    const closed = new Set([inner])
    assert.deepEqual(saveDocument(withGroupState(clean, closed)), bytes)
    apply(clean, { op: 'set', id: outer, blendMode: 'multiply', name: 'Open' })
    const result = roundTrip(withGroupState(clean, closed))
    assert.equal(get(clean, outer).opened, false)
    assert.equal(get(clean, inner).opened, true)
    assert.equal(get(result, outer).opened, true)
    assert.equal(get(result, inner).opened, false)
    assert.equal(get(result, outer).blendMode, 'multiply')
    assert.equal(get(result, outer).name, 'Open')
    assert.deepEqual(at(result, 6, 6), at(clean, 6, 6))
  }
})

function solid(color, w = 8, h = 8) {
  const c = createCanvas(w, h)
  const g = c.getContext('2d')
  g.fillStyle = color
  g.fillRect(0, 0, w, h)
  return c
}

test('nested poster survives two PSD saves with masks, editable type, hidden layers and group blend keys', () => {
  const d = createDocument(160, 96, '#ffffff')
  const tile = apply(d, { op: 'rect', name: '色块', color: '#124fca', x: 2, y: 2, width: 84, height: 56 })
  apply(d, { op: 'mask', id: tile, x: 8, y: 8, width: 20, height: 20 })
  const title = apply(d, {
    op: 'text',
    name: '标题',
    text: '测试 Test\n2026',
    color: '#0837aa',
    font: 'ArialMT',
    x: 14,
    y: 72,
    size: 14,
  })
  const alt = apply(d, { op: 'ellipse', name: '备选', color: '#ff0000', x: 2, y: 2, width: 56, height: 56 })
  apply(d, { op: 'set', id: alt, visible: false, opacity: 0.5, blendMode: 'screen' })
  const inner = apply(d, { op: 'group', ids: [alt, title], name: '文字及备选' })
  const outer = apply(d, { op: 'group', ids: [tile, inner], name: '海报 🎨' })
  const raw = saveDocument(d)
  assert.deepEqual(
    scanPSD(raw).records.map((r) => r.divider),
    [0, 3, 0, 3, 0, 0, 1, 1],
  )
  const loaded = openDocument(raw)
  assert.deepEqual(saveDocument(loaded), raw)
  const [poster, background] = inspectDocument(loaded).layers
  assert.equal(poster.name, '海报 🎨')
  assert.equal(poster.blendMode, 'pass through')
  assert.equal(background.id, 1)
  assert.deepEqual(
    poster.children.map((l) => l.id),
    [inner, tile],
  )
  assert.equal(poster.children[1].hasMask, true)
  const [hidden, caption] = poster.children[0].children
  assert.equal(hidden.visible, false)
  assert.equal(hidden.opacity, 128 / 255)
  assert.equal(hidden.blendMode, 'screen')
  assert.equal(caption.textEditable, true)
  assert.equal(caption.text, '测试 Test\n2026')
  assert.deepEqual(at(loaded, 12, 12), [18, 79, 202, 255])
  assert.deepEqual(at(loaded, 7, 12), [255, 255, 255, 255])

  const l = get(loaded, title)
  apply(loaded, { op: 'move', id: title, x: l.left + 4, y: l.top - 3 })
  apply(loaded, { op: 'editText', id: title, text: 'NEW 新标题', size: 17 })
  apply(loaded, { op: 'move', id: tile, x: 12, y: 12 })
  apply(loaded, { op: 'set', id: outer, name: '新版', blendMode: 'multiply' })
  const edited = roundTrip(loaded)
  assert.equal(get(edited, outer).name, '新版')
  assert.equal(get(edited, outer).blendMode, 'multiply')
  assert.equal(get(edited, alt).hidden, true)
  assert.deepEqual(getTextOptions(get(edited, title)), {
    x: 18,
    y: 69,
    font: 'ArialMT',
    color: '#0837aa',
    text: 'NEW 新标题',
    size: 17,
  })
  assert.equal(get(edited, tile).mask.left, 18)
  assert.equal(get(edited, tile).mask.top, 18)
  assert.deepEqual(at(edited, 12, 12), [255, 255, 255, 255])
  assert.deepEqual(at(edited, 25, 25), [18, 79, 202, 255])
  assert.deepEqual(
    flatten(edited.layers).map((l) => l.id),
    [1, outer, tile, inner, title, alt],
  )
})

test('snapshots and duplicates isolate pixels, masks, text transforms and subsequent undo branches', () => {
  const d = createDocument(64, 64, '#112233')
  apply(d, { op: 'mask', id: 1, x: 0, y: 0, width: 40, height: 18 })
  const type = apply(d, { op: 'text', text: 'draft', size: 14, x: 2, y: 42 })
  const active = roundTrip(d)
  const saved = snapshot(active)
  const oldBytes = saveDocument(saved).slice()
  const copy = apply(active, { op: 'duplicate', id: 1 })
  const duplicateType = apply(active, { op: 'duplicate', id: type })
  apply(active, { op: 'invertMask', id: copy })
  apply(active, { op: 'filter', id: copy, filter: 'invert' })
  apply(active, { op: 'move', id: copy, x: 5, y: -3 })
  apply(active, { op: 'editText', id: duplicateType, text: 'final', x: 11 })
  assert.deepEqual(pixel(get(active, copy).canvas, 2, 2), [238, 221, 204, 255])
  assert.equal(pixel(get(active, copy).mask.canvas, 2, 2)[0], 0)
  assert.equal(get(active, copy).mask.left, 5)
  assert.equal(get(active, copy).mask.defaultColor, 255)
  assert.equal(get(active, duplicateType).text.transform[4], 11)
  const reopened = roundTrip(active)
  for (const doc of [active, reopened, saved]) {
    assert.deepEqual(pixel(get(doc, 1).canvas, 2, 2), [17, 34, 51, 255])
    assert.equal(pixel(get(doc, 1).mask.canvas, 2, 2)[0], 255)
    assert.equal(get(doc, 1).mask.left, 0)
    assert.equal(get(doc, type).text.transform[4], 2)
    assert.equal(get(doc, type).text.text, 'draft')
  }
  assert.equal(saved.layers.length, 2)
  assert.equal(saved.dirty, false)
  assert.deepEqual(saveDocument(saved), oldBytes)
  const branch = snapshot(saved)
  apply(branch, { op: 'removeMask', id: 1 })
  apply(branch, { op: 'clear', id: 1 })
  assert.equal(get(roundTrip(branch), 1).mask, undefined)
  assert.equal(pixel(get(branch, 1).canvas, 0, 0)[3], 0)
  assert.ok(get(saved, 1).mask)
  assert.equal(pixel(get(saved, 1).canvas, 0, 0)[3], 255)
  assert.equal(get(reopened, duplicateType).text.text, 'final')
  assert.equal(get(reopened, copy).mask.defaultColor, 255)
})

test('pixel tools clip strokes, fills, gradients and erasing to the selection while retaining off-canvas pixels', () => {
  const d = createDocument(24, 20)
  const id = apply(d, { op: 'image', canvas: solid('#00ff00', 4, 4), x: -2, y: -1 })
  const selection = { x: 6, y: 5, width: 8, height: 8 }
  apply(d, { op: 'fill', id, color: '#ff0000', selection })
  assert.deepEqual(at(d, 6, 5), [255, 0, 0, 255])
  assert.equal(at(d, 5, 5)[3], 0)
  apply(d, {
    op: 'stroke',
    id,
    points: [
      [0, 8],
      [20, 8],
    ],
    size: 4,
    color: '#0000ff',
    selection,
  })
  assert.deepEqual(at(d, 7, 8), [0, 0, 255, 255])
  assert.equal(at(d, 5, 8)[3], 0)
  apply(d, { op: 'stroke', id, points: [[7, 8]], size: 5, erase: true, selection })
  assert.equal(at(d, 7, 8)[3], 0)
  apply(d, { op: 'gradient', id, line: [6, 5, 14, 5], color: '#000000', end: '#ffffff', selection })
  assert.ok(at(d, 6, 5)[0] < at(d, 13, 5)[0])
  assert.equal(at(d, 14, 5)[3], 0)
  apply(d, { op: 'clear', id, selection: { x: 7, y: 5, width: 2, height: 1 } })
  const saved = roundTrip(d)
  assert.equal(at(saved, 7, 5)[3], 0)
  assert.equal(at(saved, 9, 5)[3], 255)
  assert.equal(get(saved, id).left, -2)
  assert.equal(get(saved, id).top, -1)
  assert.deepEqual(pixel(get(saved, id).canvas, 0, 0), [0, 255, 0, 255])
  apply(saved, { op: 'resizeLayer', id, x: 4, y: 5, width: 12, height: 10 })
  const resized = get(roundTrip(saved), id)
  assert.deepEqual([resized.left, resized.top, resized.canvas.width, resized.canvas.height], [4, 5, 12, 10])
})

test('editing only above imported content respects embedded composite up to the first stack crossing', () => {
  // Simulate an external effect baked into the merged preview only.
  const raw = writePsd(
    {
      width: 8,
      height: 8,
      canvas: solid('#cc4400'),
      children: [{ id: 40, name: 'original', canvas: solid('#000000') }],
    },
    { noBackground: true },
  )
  const d = openDocument(raw)
  apply(d, { op: 'set', id: 40, name: 'renamed' })
  const id = apply(d, { op: 'rect', x: 0, y: 0, width: 3, height: 3, color: '#aa00ee' })
  assert.deepEqual(at(d, 1, 1), [170, 0, 238, 255])
  assert.deepEqual(at(roundTrip(d), 7, 7), [204, 68, 0, 255])
  apply(d, { op: 'lower', id })
  assert.deepEqual(at(d, 1, 1), [0, 0, 0, 255])
  apply(d, { op: 'raise', id })
  assert.deepEqual(at(d, 1, 1), [170, 0, 238, 255])
  apply(d, { op: 'delete', id: 40 })
  const out = roundTrip(d)
  assert.deepEqual(
    out.layers.map((l) => l.id),
    [id],
  )
  assert.equal(at(out, 7, 7)[3], 0)
  assert.deepEqual(at(out, 1, 1), [170, 0, 238, 255])
})

test('failed commands discard partial state changes and PSB stays byte-identical until an edit', () => {
  const d = roundTrip(createDocument(12, 12, '#abcdef'))
  const before = inspectDocument(d),
    nextId = d.nextId,
    initial = saveDocument(d).slice()
  for (const operation of [
    { op: 'set', id: 1, name: 'changed before invalid opacity', opacity: -1 },
    { op: 'set', id: 1, visible: 'wrong' },
    { op: 'delete', id: 1 },
    { op: 'lower', id: 1 },
    { op: 'raise', id: 1 },
    { op: 'layer', name: ' ' },
    { op: 'fill', id: 1, color: 'bogus' },
    { op: 'filter', id: 1, filter: 'not-a-filter' },
    { op: 'editText', id: 1, text: 'unexpected' },
    {
      op: 'stroke',
      id: 1,
      points: [
        [1, 1],
        [2, NaN],
      ],
      size: 4,
    },
    { op: 'move', id: 1, x: Infinity, y: 0 },
    { op: 'group', ids: [1, 1] },
  ]) {
    assert.throws(() => apply(d, operation))
    assert.deepEqual(inspectDocument(d), before)
    assert.equal(d.nextId, nextId)
    assert.deepEqual(saveDocument(d), initial)
  }
  const file = new Uint8Array(
    writePsd(
      {
        width: 8,
        height: 8,
        canvas: solid('#111111'),
        children: [{ id: 1, name: 'sample', canvas: solid('#111111') }],
      },
      { psb: true },
    ),
  )
  const doc = openDocument(file)
  assert.equal(doc.compatibility.editable, true)
  assert.throws(() => apply(doc, { op: 'delete', id: 1 }), /至少保留/)
  assert.deepEqual(saveDocument(doc), file)
  apply(doc, { op: 'set', id: 1, name: 'PSB 版本' })
  const reopened = roundTrip(doc)
  assert.equal(reopened.psb, true)
  assert.equal(get(reopened, 1).name, 'PSB 版本')
})

test('Photoshop background stays at the bottom, copies retain fill opacity and high IDs cannot wrap', () => {
  const raw = writePsd({
    width: 8,
    height: 8,
    canvas: solid('#ffffff'),
    children: [
      { id: 0xffffffff, name: 'Background', canvas: solid('#ffffff'), fillOpacity: 0.5, layerColor: 'red' },
      { id: 1, name: 'Overlay', canvas: solid('#001122') },
    ],
  })
  const d = openDocument(raw)
  assert.throws(() => apply(d, { op: 'lower', id: 1 }), /背景/)
  assert.throws(() => apply(d, { op: 'raise', id: 0xffffffff }), /背景/)
  assert.throws(() => apply(d, { op: 'group', ids: [1, 0xffffffff] }), /背景/)
  const id = apply(d, { op: 'duplicate', id: 0xffffffff })
  assert.ok(id > 1 && id < 0xffffffff)
  apply(d, { op: 'raise', id })
  const saved = roundTrip(d)
  assert.deepEqual(
    saved.layers.map((l) => l.id),
    [0xffffffff, 1, id],
  )
  assert.equal(get(saved, id).fillOpacity, 128 / 255)
  assert.equal(get(saved, id).layerColor, 'red')
  assert.equal(get(saved, id).background, false)
})

test('position locks, locked ancestors and masks prevent unsafe transforms without mutating the original', () => {
  const raw = writePsd(
    {
      width: 8,
      height: 8,
      canvas: solid('#ff00aa'),
      children: [
        {
          id: 9,
          name: 'group',
          protected: { all: true },
          children: [
            { id: 12, name: 'subgroup', children: [{ id: 99, name: 'child', canvas: solid('#ff00aa') }] },
          ],
        },
        { id: 5, name: 'position', canvas: solid('#559955'), protected: { position: true } },
        {
          id: 6,
          name: 'mask',
          canvas: solid('#aa5511'),
          mask: { canvas: solid('#ffffff'), left: 0, top: 0 },
        },
      ],
    },
    { noBackground: true },
  )
  const d = openDocument(raw)
  assert.equal(get(d, 99).locked, true)
  assert.equal(get(d, 5).locked, false)
  assert.throws(() => apply(d, { op: 'fill', id: 99, color: '#1122ff' }), /锁定/)
  assert.throws(() => apply(d, { op: 'delete', id: 99 }), /锁定/)
  assert.throws(() => apply(d, { op: 'group', ids: [99] }), /锁定/)
  for (const id of [5, 6]) {
    assert.throws(() => apply(d, { op: 'resizeLayer', id, x: 1, y: -2, width: 5, height: 5 }), /保护|蒙版/)
  }
  assert.deepEqual(saveDocument(d), new Uint8Array(raw))
})

test('rich text retains faux bold across content editing and exact TySh bytes across a visibility change', () => {
  const original = new Uint8Array(
    writePsd(
      {
        width: 8,
        height: 8,
        canvas: solid('#123456'),
        children: [
          {
            id: 13,
            name: 'text',
            canvas: solid('#123456'),
            text: {
              text: 'rich',
              transform: [1, 0, 0, 1, 0, 6],
              shapeType: 'point',
              pointBase: [0, 0],
              style: {
                font: { name: 'ArialMT' },
                fontSize: 6,
                fauxBold: true,
                fillColor: { r: 0, g: 0, b: 0 },
              },
            },
          },
        ],
      },
      { noBackground: true, invalidateTextLayers: true },
    ),
  )
  const descriptor = (b) => {
    const block = scanPSD(b).records[0].blocks.find((t) => t.key === 'TySh')
    return b.slice(block.start, block.end)
  }
  const d = openDocument(original)
  assert.equal(inspectDocument(d).layers[0].textEditable, true)
  const modified = snapshot(d)
  apply(modified, { op: 'editText', id: 13, text: 'changed' })
  apply(modified, { op: 'move', id: 13, x: 1, y: 2 })
  const updated = get(roundTrip(modified), 13)
  assert.equal(updated.text.style.fauxBold, true)
  assert.equal(updated.text.text, 'changed')
  assert.equal(updated.left, 1)
  assert.equal(updated.top, 2)
  assert.throws(() => apply(d, { op: 'fill', id: 13, color: '#ffffff' }), /像素/)
  apply(d, { op: 'set', id: 13, visible: false, name: 'kept' })
  const out = saveDocument(d)
  assert.deepEqual(descriptor(out), descriptor(original))
  assert.equal(get(openDocument(out), 13).text.style.fauxBold, true)
})

test('invalid embedded previews use the layer stack and become available after a visual save', () => {
  const raw = writePsd(
    {
      width: 8,
      height: 8,
      canvas: solid('#000000'),
      imageResources: {
        versionInfo: { hasRealMergedData: false, writerName: 'A', readerName: 'B', fileVersion: 1 },
      },
      children: [{ id: 2, name: 'real pixels', canvas: solid('#f0f0f0') }],
    },
    { noBackground: true },
  )
  const d = openDocument(raw)
  assert.ok(d.compatibility.warnings.some((w) => w.includes('合成图')))
  assert.deepEqual(at(d, 4, 4), [240, 240, 240, 255])
  apply(d, { op: 'rect', x: 0, y: 0, width: 2, height: 2, color: '#451020' })
  const out = roundTrip(d)
  assert.deepEqual(at(out, 0, 0), [69, 16, 32, 255])
  assert.deepEqual(at(out, 4, 4), [240, 240, 240, 255])
  assert.equal(
    out.compatibility.warnings.some((w) => w.includes('合成图')),
    false,
  )
})

test('painting on a layer mask can hide and reveal pixels outside its old bounds without changing the source', () => {
  const d = createDocument(40, 32, '#ffffff')
  const id = apply(d, { op: 'rect', x: 0, y: 0, width: 40, height: 32, color: '#1c3db7' })
  apply(d, { op: 'mask', id, x: 0, y: 0, width: 20, height: 32 })
  const reopened = roundTrip(d)
  const before = snapshot(reopened)
  apply(reopened, {
    op: 'maskStroke',
    id,
    points: [
      [10, 4],
      [10, 28],
    ],
    size: 8,
    value: 0,
  })
  apply(reopened, {
    op: 'maskStroke',
    id,
    points: [
      [30, 4],
      [30, 28],
    ],
    size: 8,
    value: 255,
  })
  assert.deepEqual(at(before, 10, 16), [28, 61, 183, 255])
  assert.deepEqual(at(before, 30, 16), [255, 255, 255, 255])
  const edited = roundTrip(reopened)
  assert.deepEqual(at(edited, 10, 16), [255, 255, 255, 255])
  assert.deepEqual(at(edited, 30, 16), [28, 61, 183, 255])
  assert.deepEqual(pixel(get(edited, id).canvas, 10, 16), [28, 61, 183, 255])
  apply(edited, { op: 'removeMask', id })
  assert.deepEqual(at(edited, 10, 16), [28, 61, 183, 255])
})
