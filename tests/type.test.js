import test from 'node:test'
import assert from 'node:assert/strict'
import { initializeCanvas } from 'ag-psd'
import { createCanvas } from '@napi-rs/canvas'
import {
  applyOperation as act,
  createDocument,
  saveDocument,
  openDocument,
  locate,
  snapshot,
} from '../core/document.js'
import { typeOptions, paragraphAt, warpStyles } from '../core/text-style.js'
import { scanPSD } from '../core/preserve.js'
import { parseEngine, writeEngine } from '../core/engine-source.js'
import { readDescriptor } from '../core/descriptor-bytes.js'
import { verifySaved } from '../core/audit.js'
import { pagePathPoints, anchorPath } from '../core/type-path.js'
initializeCanvas(createCanvas)
const get = (d, id) => locate(d, id).l
const read = (d) => verifySaved(d, saveDocument(d))
const style = (d, id, i) => typeOptions(get(d, id).text, i)
const path = { points: [0, 0, 60, -42, 110, -18, 156, 0, 156, 0, 200, 30, 250, 10, 290, 0] }
const add = (d, text = 'test', o = {}) =>
  act(d, { op: 'text', size: 18, font: 'ArialMT', color: '#32437a', text, ...o })
function raw(d, id) {
  const bytes = saveDocument(d),
    scan = scanPSD(bytes),
    r = scan.records.find((r) => r.id === id)
  const ty = r.blocks.find((b) => b.key === 'TySh')
  const desc = readDescriptor(bytes.subarray(ty.data, ty.end), 52)
  const tag = scan.globalBlocks.find((b) => b.key === 'Txt2')
  return {
    engine: desc.at('EngineData').payload,
    ty: bytes.subarray(ty.data, ty.end),
    pixels: bytes.subarray(r.dataStart, r.dataEnd),
    txt: tag && bytes.subarray(tag.data, tag.end),
  }
}

test('type supports native mixed formatting, utf16 selections, transformations and separate paragraph settings', () => {
  const d = createDocument(400, 300)
  const matrix = [0.8, 0.2, -0.2, 0.8, 20, 35]
  const id = add(d, '甲🎨乙\nEdit me\n', {
    shape: 'box',
    boxWidth: 220,
    boxHeight: 183,
    matrix,
    tracking: 16,
    spans: [
      { start: 1, end: 3, size: 22, bold: true, italic: true, underline: true, color: '#ff805b' },
      {
        start: 5,
        end: 9,
        font: 'Georgia',
        align: 'right',
        spaceBefore: 8,
        firstLineIndent: 4,
        strike: true,
        baseline: 2,
        hScale: 0.8,
        vScale: 1.2,
        strokeWidth: 1,
        strokeColor: '#c0f1ff',
      },
    ],
  })
  const saved = read(d),
    t = get(saved, id).text
  assert.deepEqual(t.transform, matrix)
  assert.deepEqual(t.boxBounds, [0, 0, 220, 183])
  assert.equal(t.text, '甲🎨乙\nEdit me\n')
  assert.equal(style(saved, id, 0).size, 18)
  assert.equal(style(saved, id, 1).size, 22)
  assert.equal(style(saved, id, 1).bold, true)
  assert.equal(style(saved, id, 1).underline, true)
  assert.equal(style(saved, id, 1).color, '#ff805b')
  assert.equal(style(saved, id, 3).italic, false)
  assert.equal(style(saved, id, 5).font, 'Georgia')
  assert.equal(style(saved, id, 5).strike, true)
  assert.equal(style(saved, id, 5).baseline, 2)
  assert.equal(style(saved, id, 5).hScale, 0.8)
  assert.equal(style(saved, id, 5).strokeWidth, 1)
  assert.equal(style(saved, id, 5).strokeColor, '#c0f1ff')
  assert.equal(paragraphAt(t, 0).justification, 'left')
  assert.equal(paragraphAt(t, 10).justification, 'right')
  assert.equal(paragraphAt(t, 10).spaceBefore, 8)
  assert.throws(
    () => act(saved, { op: 'editText', id, spans: [{ start: 2, end: 3, color: '#123456' }] }),
    /截断/,
  )
  assert.throws(() => act(saved, { op: 'editText', id, matrix: [0, 0, 5] }), /矩阵/)
  assert.deepEqual(saveDocument(saved), saved.original)
  act(saved, { op: 'editText', id, text: '甲🎨乙\nNew line with more text\n' })
  assert.equal(style(read(saved), id, 1).color, '#ff805b')
})

test('native point, box, warped and path type survive changes in the order and number of editors', () => {
  const d = createDocument(360, 240)
  const first = add(d, '重复')
  const second = add(d, '重复', { path })
  const third = add(d, '重复', { orientation: 'vertical', shape: 'box', boxWidth: 106, boxHeight: 160 })
  const a = read(d)
  assert.ok(a.textDocument)
  const original = raw(a, second)
  act(a, { op: 'delete', id: first })
  act(a, { op: 'raise', id: second })
  const id = add(a, '插入', { path: { ...path, reverse: true } })
  const b = read(a)
  assert.deepEqual(raw(b, second).engine, original.engine)
  assert.deepEqual(raw(b, second).pixels, original.pixels)
  assert.deepEqual(get(b, second).text.textPath.bezierCurve.controlPoints, path.points)
  assert.equal(get(b, id).text.textPath.data.pathData.reversed, true)
  assert.equal(get(b, third).text.orientation, 'vertical')
  assert.equal(style(b, third, 0).shape, 'box')
  act(b, { op: 'editText', id: second, shape: 'box', boxWidth: 76, boxHeight: 50 })
  act(b, { op: 'editText', id, shape: 'point' })
  const c = read(b)
  assert.equal(style(c, second, 0).shape, 'box')
  assert.equal(style(c, id, 0).shape, 'point')
  assert.equal(get(c, id).text.textOnPath, undefined)
  for (const i of [second, third, id]) act(c, { op: 'delete', id: i })
  assert.equal(read(c).txtCache, false)
})

test('moving existing path type preserves cached glyph pixels, engine dictionary and global text data', () => {
  const doc = createDocument(320, 170)
  const id = add(doc, 'test', { path })
  const d = read(doc)
  const before = raw(d, id)
  const a = get(d, id)
  const start = a.text.transform.slice(-2)
  act(d, { op: 'move', id, x: a.left + 17, y: a.top + 13 })
  const b = read(d),
    after = raw(b, id)
  assert.deepEqual(before.txt, after.txt)
  assert.deepEqual(before.engine, after.engine)
  assert.deepEqual(before.pixels, after.pixels)
  const moved = get(b, id).text
  assert.deepEqual(moved.transform.slice(-2), [start[0] + 17, start[1] + 13])
  for (const [i, v] of pagePathPoints(moved).entries())
    assert.ok(Math.abs(v - (path.points[i] + (i % 2 ? 31 : 27))) < 0.0001)
})

test('replacement maps repeated literals without flattening intervening runs, supports scope, fonts, locks and atomic rollback', () => {
  const doc = createDocument(440, 190)
  const a = add(doc, 'Q. title Q. Q.', {
    spans: [
      { start: 3, end: 8, italic: true, font: 'Georgia' },
      { start: 9, end: 11, color: '#efb27b' },
    ],
  })
  const b = add(doc, 'q. · Q.', { path })
  const d = read(doc),
    prior = snapshot(d)
  act(d, { op: 'replaceText', find: 'Q.', replacement: '2026', ids: [a] })
  act(d, { op: 'replaceFont', find: 'ArialMT', replacement: 'CourierNewPSMT' })
  const out = read(d)
  assert.equal(get(out, a).text.text, '2026 title 2026 2026')
  assert.equal(get(out, b).text.text, 'q. · Q.')
  assert.equal(style(out, a, 0).font, 'CourierNewPSMT')
  assert.equal(style(out, a, 5).font, 'Georgia')
  assert.equal(style(out, a, 5).italic, true)
  assert.equal(style(out, a, 11).color, '#efb27b')
  assert.equal(style(out, a, 14).color, '#efb27b')
  assert.equal(style(out, a, 16).color, '#32437a')
  assert.equal(get(prior, a).text.text, 'Q. title Q. Q.')
  assert.equal(style(prior, a, 5).font, 'Georgia')
  act(out, { op: 'replaceText', find: 'Q.', replacement: '$1', matchCase: true })
  assert.equal(get(out, b).text.text, 'q. · $1')
  get(prior, b).locked = true
  assert.throws(() => act(prior, { op: 'replaceText', find: 'Q.', replacement: 'abc' }), /锁定/)
  assert.equal(get(prior, a).text.text, 'Q. title Q. Q.')
  assert.throws(
    () => act(prior, { op: 'replaceText', find: 'itl', replacement: 'x', wholeWord: true }),
    /没有匹配/,
  )
  assert.throws(() => act(prior, { op: 'replaceText', find: 'Q. title Q. Q.', replacement: '' }), /为空/)
})

test('editor validates multi-segment ranges, tracks overset, vertical text and each warp descriptor', () => {
  const doc = createDocument(340, 260)
  const id = add(doc, 'several words that must wrap', { shape: 'box', boxWidth: 80, boxHeight: 32 })
  assert.ok(get(doc, id).overset)
  assert.throws(() => act(doc, { op: 'editText', id, path: { points: [1, 2] } }), /贝塞尔/)
  assert.throws(() => act(doc, { op: 'editText', id, path: { ...path, start: 1, end: 1 } }), /位置/)
  act(doc, { op: 'editText', id, orientation: 'vertical', shape: 'point', text: '风景 A' })
  for (const warp of warpStyles) {
    act(doc, { op: 'editText', id, warp, bend: 12, perspective: 3, perspectiveOther: -7 })
    const b = read(doc),
      t = get(b, id).text
    assert.equal(t.orientation, 'vertical')
    assert.equal(t.warp.style, warp)
    assert.equal(t.warp.value, 12)
    assert.equal(t.warp.perspectiveOther, -7)
    assert.equal(t.warp.perspective, 3)
  }
})

test('engine serializer preserves original unmodified branches and invalid syntax does not enter writable mode', () => {
  const doc = createDocument(320, 170)
  const id = add(doc, '括号 ) \\ 123\n🎨', { path })
  const bytes = raw(doc, id).txt
  const original = parseEngine(bytes)
  const copy = writeEngine(original, true)
  assert.deepEqual(parseEngine(copy), original)
  assert.throws(() => parseEngine(new Uint8Array([60, 60, 47, 49])))
  assert.equal(get(openDocument(saveDocument(doc)), id).text.text, '括号 ) \\ 123\n🎨')
})

test('cubic extrema anchor the frame without moving translated, sheared or reversed page paths', () => {
  const points = [-15, 0, 75, -20, 145, -20, 265, 0]
  const matrix = [1.1, -0.18, 0.23, 0.88, 43, 127]
  const frame = { type: 2, textRange: [0.05, 0.94], pathData: { reversed: true } }
  const initial = { transform: matrix, textPath: { data: frame, bezierCurve: { controlPoints: points } } }
  const anchored = anchorPath(initial)
  assert.deepEqual(anchored.textPath.data.frameMatrix, [1, 0, 0, 1, 15, 15])
  assert.equal(anchorPath(anchored), anchored)
  assert.equal(frame.frameMatrix, undefined)
  const page = pagePathPoints(initial)
  const checkPage = (t) => {
    assert.deepEqual(t.textPath.bezierCurve.controlPoints, points)
    for (const [i, v] of pagePathPoints(t).entries()) assert.ok(Math.abs(v - page[i]) < 0.00001)
  }
  checkPage(anchored)
  const doc = createDocument(400, 170)
  const id = act(doc, {
    op: 'text',
    font: 'ArialMT',
    size: 21,
    text: 'Start',
    matrix,
    path: { points, reverse: true, start: 0.05, end: 0.94 },
  })
  let cur = doc
  for (let i = 0; i < 4; i++) {
    const next = read(cur)
    const layer = get(next, id)
    checkPage(layer.text)
    assert.equal(layer.text.textPath.data.pathData.reversed, true)
    assert.deepEqual(layer.text.textPath.data.textRange, frame.textRange)
    act(next, { op: 'editText', id, text: 'Stage ' + i })
    cur = next
  }
})
