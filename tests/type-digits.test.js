import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument,
  openDocument,
  saveDocument,
  applyOperation as edit,
  locate,
  surface,
  snapshot,
} from '../core/document.js'
import { straightData } from '../core/precision.js'
import { byteToPhotoshop } from '../core/precision-word.js'
import { fontCSS } from '../core/text-style.js'
import { figureSlots, figureRegions } from '../core/type-digits.js'
import { translateCoverage, shiftedFigure } from '../core/type-subpixel.js'
import { verifySaved } from '../core/audit.js'

function sheet(depth, text, size = 46) {
  const d = createDocument(1200, 130, '#003344', { depth })
  const id = edit(d, {
    op: 'text',
    text,
    x: 15.25,
    y: 95,
    size,
    color: '#f5af60',
    font: 'ArialMT',
    antiAlias: 'smooth',
  })
  return { d, id }
}
function addHints(l) {
  const ctx = surface(1, 1).getContext('2d')
  const { style: s, text } = l.text
  ctx.font = fontCSS(s.font.name, s.fontSize, s)
  if ('fontKerning' in ctx) ctx.fontKerning = 'normal'
  const width = (str) => ctx.measureText(str).width
  const lengths = [...text].map((v, i) => width(text.slice(0, i + 1)) - width(v))
  lengths.push(width(text))
  l.text.composedLines = [{ baseline: 0, lengths }]
  return l.text.composedLines[0]
}

test('a smooth solid text layer stores straight RGB across low-alpha edges and tile boundaries', () => {
  for (const depth of [8, 16]) {
    const { d, id } = sheet(depth, '0123456789 0123456789 0123456789', 54)
    const saved = verifySaved(d, saveDocument(d))
    const max = depth === 8 ? 255 : 65535
    const color = [245, 175, 96].map((c) => (depth === 8 ? c : byteToPhotoshop[c]))
    for (const doc of [d, saved]) {
      const canvas = locate(doc, id).l.canvas
      assert.ok(canvas.width > 768)
      const { data } = straightData(canvas)
      const steps = new Set()
      for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3]
        if (!a) continue
        steps.add(a)
        assert.equal(a, Math.round((Math.round((a * 16) / max) * max) / 16))
        for (let k = 0; k < 3; k++) assert.equal(data[i + k], color[k])
      }
      assert.ok(steps.size >= 12)
    }
  }
})

test('a quarter-pixel shift conserves coverage on every row and never overflows', () => {
  const row = [0, 0, 16, 16, 0, 0]
  const grid = Uint8Array.from([...row, ...row, ...row])
  for (const n of [-2, -1, 1, 2]) {
    const actual = translateCoverage(grid, 6, 3, n)
    const edge = n * 4
    assert.deepEqual(
      Array.from(actual.subarray(6, 12)),
      n > 0 ? [0, 0, 16 - edge, 16, edge, 0] : [0, -edge, 16, 16 + edge, 0, 0],
    )
  }
  let seed = 37
  const bytes = Uint8Array.from({ length: 63 * 150 }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return i % 63 === 0 || i % 63 === 62 ? 0 : seed % 17
  })
  const sum = (v) => v.reduce((a, b) => a + b, 0)
  for (const delta of [-2, -1, 1, 2]) {
    const shifted = translateCoverage(bytes, 63, 150, delta)
    assert.ok(shifted.every((k) => k <= 16))
    for (let i = 0; i < bytes.length; i += 63)
      assert.equal(sum(shifted.subarray(i, i + 63)), sum(bytes.subarray(i, i + 63)))
  }
})

test('a translated digit rejects unsupported coverage, mixed ink and clipping before writing', () => {
  const raw = Uint8ClampedArray.of(0, 0, 0, 0, 13, 22, 99, 255, 13, 22, 99, 255, 0, 0, 0, 0)
  const f = { raw, width: 4, top: 0, left: 0, bottom: 1 }
  const shift = (end = 4) => shiftedFigure(f, 0, 1, 1, 3, 0, end, 0, 1)
  assert.ok(shift())
  assert.equal(shift(3), undefined)
  raw[4] = 12
  assert.equal(shift(), undefined)
  raw[4] = 13
  raw[7] = 117
  assert.equal(shift(), undefined)
})

test('digit edits respect measured pair kerning and reject stale hints, changed labels and decorations', () => {
  const s = 'Price 1,100.11',
    v = 'Price 100.11'
  const { d, id } = sheet(16, s, 32)
  const l = locate(d, id).l
  const h = addHints(l),
    t = l.text
  const slots = figureSlots(t, s, v, h)
  assert.ok(slots)
  assert.equal(slots.xs.length, s.length + 1)
  assert.equal(slots.ys.length, v.length + 1)
  assert.equal(slots.parts.start, 6)
  assert.equal(figureSlots(t, s, 'Cost 100.11', h), undefined)
  assert.equal(figureSlots({ ...t, shapeType: 'box' }, s, v, h), undefined)
  assert.equal(figureSlots({ ...t, style: { ...t.style, tracking: 12 } }, s, v, h), undefined)
  assert.equal(figureSlots({ ...t, antiAlias: 'sharp' }, s, v, h), undefined)
  const changed = h.lengths.slice()
  changed[7] += 0.3
  assert.equal(figureSlots(t, s, v, { lengths: changed }), undefined)
  const noCuts = figureRegions(s, v, slots, () => undefined)
  assert.deepEqual(noCuts, [])
})

test('a PSD edit and a bulk replacement produce the same price, without mutating a history snapshot', () => {
  const src = 'Price $38.83',
    target = 'Price $83.38'
  for (const depth of [8, 16]) {
    const { d, id } = sheet(depth, src)
    const h = addHints(locate(d, id).l)
    const original = snapshot(d),
      batch = snapshot(d)
    const source = locate(original, id).l
    const raw = straightData(source.canvas).data.slice()
    assert.ok(figureSlots(source.text, src, target, h))
    edit(d, { op: 'editText', id, text: target })
    edit(batch, { op: 'replaceText', ids: [id], find: '38.83', replacement: '83.38' })
    const first = locate(d, id).l,
      second = locate(batch, id).l
    assert.equal(first.text.text, target)
    assert.deepEqual(straightData(first.canvas).data, straightData(second.canvas).data)
    const check = openDocument(saveDocument(d))
    assert.equal(locate(check, id).l.text.text, target)
    edit(d, { op: 'editText', id, text: src })
    assert.equal(locate(d, id).l.text.text, src)
    assert.deepEqual(straightData(source.canvas).data, raw)
    assert.equal(source.text.text, src)
  }
})

test('typing the original value again restores the authored layer but never undoes a later move or style change', () => {
  const { d, id } = sheet(16, '1,100.11', 32)
  const source = saveDocument(d)
  const doc = openDocument(source)
  const layer = locate(doc, id).l
  addHints(layer)
  const x = layer.text.transform[4]
  edit(doc, { op: 'editText', id, text: '100.11' })
  const moved = snapshot(doc),
    styled = snapshot(doc)
  edit(doc, { op: 'editText', id, text: '99.88' })
  edit(doc, { op: 'editText', id, text: '1,100.11' })
  assert.equal(locate(doc, id).l.canvas, layer.canvas)
  assert.equal(Buffer.compare(source, saveDocument(doc)), 0)
  const prior = locate(moved, id).l
  edit(moved, { op: 'move', id, x: prior.left + 24, y: prior.top })
  edit(moved, { op: 'editText', id, text: '1,100.11' })
  assert.equal(locate(moved, id).l.text.transform[4], x + 24)
  assert.notEqual(locate(moved, id).l.canvas, layer.canvas)
  edit(styled, { op: 'editText', id, color: '#101010' })
  edit(styled, { op: 'editText', id, text: '1,100.11' })
  assert.equal(locate(styled, id).l.text.style.fillColor.r, 16)
  assert.notEqual(locate(styled, id).l.canvas, layer.canvas)
})
