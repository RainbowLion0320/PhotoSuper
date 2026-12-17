import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  applyOperation as edit,
  createDocument,
  saveDocument,
  locate,
  inspectDocument,
  snapshot,
} from '../core/document.js'
import { paragraphMetrics, positionedText } from '../core/type-layout.js'
import { typeOptions } from '../core/text-style.js'
import { verifySaved } from '../core/audit.js'
import { migrationReport } from '../core/migration.js'

const get = (d, id) => locate(d, id).l
const read = (d) => verifySaved(d, saveDocument(d))
const doc = () => createDocument(560, 420, '#f4f4f2')
const box = {
  op: 'text',
  x: 25,
  y: 12,
  text: 'Order no. 8\nOrder no. 9\nOrder no. 10',
  font: 'ArialMT',
  size: 38,
  shape: 'box',
  boxWidth: 304,
  boxHeight: 52,
}
test('overset is visible after reopen and a failed fit cannot change the original layer', () => {
  const d = doc(),
    id = edit(d, box)
  assert.equal(get(d, id).overset, true)
  const saved = read(d),
    before = saveDocument(saved)
  assert.equal(inspectDocument(saved).layers.find((l) => l.id === id).typography.overset, true)
  assert.ok(
    migrationReport(saved).layers.some((l) => l.id === id && l.notes.some((r) => r.code === 'overset')),
  )
  assert.throws(() => edit(saved, { op: 'editText', id, fitBox: 'error' }), /超出段落框/)
  assert.deepEqual(saveDocument(saved), before)
  const change = { op: 'editText', id, fitBox: 'height' }
  const draft = snapshot(saved)
  edit(draft, change)
  assert.deepEqual(get(saved, id).text.boxBounds, [0, 0, 304, 52])
  const next = read(draft),
    t = get(next, id).text
  assert.deepEqual(t.transform, [1, 0, 0, 1, 25, 12])
  assert.equal(t.style.fontSize, 38)
  assert.ok(t.boxBounds[3] > 100)
  assert.equal(t.boxBounds[3], Math.ceil(paragraphMetrics(t).height))
  assert.equal(paragraphMetrics(t).overflow, false)
  assert.equal(inspectDocument(next).layers.find((l) => l.id === id).typography.overset, false)
  const [w, h] = t.textPath.bezierCurve.controlPoints.reduce(
    ([w, h], n, i) => (i % 2 ? [w, Math.max(h, n)] : [Math.max(w, n), h]),
    [0, 0],
  )
  assert.deepEqual([w, h], t.boxBounds.slice(2))
  edit(next, { ...change, text: '42' })
  assert.ok(get(read(next), id).text.boxBounds[3] < 52)
})
test('shrink keeps the matrix, relative sizes, explicit leading and local style runs', () => {
  const d = doc(),
    id = edit(d, {
      ...box,
      boxHeight: 70,
      fitBox: 'shrink',
      leading: 45,
      matrix: [1.2, 0.2, -0.2, 1.2, 25, 12],
      spans: [
        { start: 0, end: 5, size: 57, color: '#e45232', underline: true, baseline: 4 },
        { start: 12, end: 18, size: 25.5, color: '#45aabb' },
      ],
    })
  const before = get(d, id).text,
    t = get(read(d), id).text
  assert.deepEqual(t.transform, before.transform)
  assert.deepEqual(t.boxBounds, [0, 0, 304, 70])
  const [a, b, c] = [0, 7, 14].map((i) => typeOptions(t, i))
  assert.ok(a.size < 57 && a.size > 5)
  assert.ok(Math.abs((a.size * 2) / 3 - b.size) < 0.001)
  assert.ok(Math.abs((a.size * 25.5) / 57 - c.size) < 0.001)
  assert.ok(Math.abs(a.leading - (45 * a.size) / 57) < 0.001)
  assert.ok(Math.abs(a.baseline - (4 * a.size) / 57) < 0.001)
  assert.ok(a.underline)
  assert.equal(c.color, '#45aabb')
  assert.equal(paragraphMetrics(t).overflow, false)
  assert.ok(paragraphMetrics(t).height <= 70.001)
  const info = edit(d, { op: 'editText', id, fitBox: 'shrink' })
  assert.equal(info, id)
  assert.equal(get(d, id).text.style.fontSize, before.style.fontSize)
})
test('paragraph alignment ignores wrapped spaces and spaceBefore only separates paragraphs', () => {
  const d = doc(),
    id = edit(d, {
      ...box,
      text: 'Room 1 Room 2\nRoom 3',
      size: 30,
      boxWidth: 143,
      align: 'right',
      leading: 44,
      spaceBefore: 9,
      spaceAfter: 8,
      fitBox: 'height',
    })
  const t = get(read(d), id).text
  const starts = positionedText(t).filter((w) => w.glyphs.map((g) => g.text).join('') === 'Room')
  assert.equal(starts.length, 3)
  const [a, b, c] = starts.map((s) => s.matrix)
  assert.ok(Math.abs(a[4] - b[4]) < 0.002 && Math.abs(b[4] - c[4]) < 0.002)
  assert.ok(Math.abs(a[5] - 12 - 0.716 * 30) < 0.01)
  assert.ok(Math.abs(c[5] - b[5] - 61) < 0.01)
  assert.ok(Math.abs(b[5] - a[5] - 44) < 0.01)
})
test('single-line and every-line modes persist in the local and document-level paragraph records', () => {
  const d = doc(),
    id = edit(d, {
      ...box,
      everyLine: false,
      hanging: true,
      fitBox: 'height',
      spans: [{ start: 13, end: 15, everyLine: true, hanging: false }],
    })
  const saved = read(d),
    t = get(saved, id).text
  const opts = [0, 14, 27].map((i) => typeOptions(t, i))
  const values = opts.map((o) => [o.everyLine, o.hanging])
  assert.deepEqual(values, [
    [false, true],
    [true, false],
    [false, true],
  ])
  const rows = saved.textDocument.objects[t.index][0][5][0]
  assert.deepEqual(
    rows.map((r) => [r[0][0][5][29], r[0][0][5][21]]),
    values,
  )
})
test('fit rejects unsafe targets, impossible widths, invalid choices and fixed gaps', () => {
  const d = doc()
  for (const item of [{ shape: 'point' }, { orientation: 'vertical' }, { warp: 'arc', bend: 12 }]) {
    assert.throws(() => edit(d, { ...box, ...item, fitBox: 'height' }), /横排/)
  }
  assert.throws(() => edit(d, { ...box, fitBox: 'crop' }), /文字框适配/)
  assert.throws(() => edit(d, { ...box, fitBox: 'shrink', spaceAfter: 100 }), /仍有溢出/)
  assert.throws(() => edit(d, { ...box, fitBox: 'height', boxWidth: 1, text: 'W' }), /文字宽度/)
  assert.equal(d.layers.length, 1)
})
