import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  applyOperation as edit,
  createDocument,
  saveDocument,
  locate,
  inspectDocument,
} from '../core/document.js'
import { offsetMap, typeOptions } from '../core/text-style.js'
import { positionedText } from '../core/type-layout.js'
import { verifySaved } from '../core/audit.js'
import { legacyStory } from './legacy-story.js'
import { engineBytes } from '../core/engine-source.js'

function story(d, id) {
  const t = locate(d, id).l.text
  return d.textDocument.objects[t.index][0]
}
function pairs(d, id) {
  const m = story(d, id)
  let pos = 0,
    rows = []
  for (const item of m[8]?.[0] || []) {
    if (item[0]?.[0] != null) rows.push([pos, item[0][0]])
    pos += item[1]
  }
  if (m[8]) assert.equal(pos, m[0].length)
  return rows
}
const read = (d) => verifySaved(d, saveDocument(d))
function make(text, options = {}) {
  const d = createDocument(550, 236, '#345463')
  const id = edit(d, { op: 'text', text, x: 32, y: 72, size: 48, font: 'ArialMT', ...options })
  return { d, id }
}
test('pair values are on the right character in TySh but on the left index in the shared story', () => {
  const { d, id } = make('HAMBURG', {
    spans: [
      { start: 2, end: 3, kerning: 130 },
      { start: 5, end: 6, kerning: -80 },
    ],
  })
  const saved = read(d),
    t = locate(saved, id).l.text
  assert.equal(typeOptions(t, 2).kerning, 130)
  assert.equal(typeOptions(t, 2).kernMode, 'manual')
  assert.deepEqual(pairs(saved, id), [
    [1, 130],
    [4, -80],
  ])
  edit(saved, { op: 'editText', id, text: '12 HAMBURG' })
  const next = read(saved)
  assert.deepEqual(pairs(next, id), [
    [4, 130],
    [7, -80],
  ])
  edit(next, { op: 'editText', id, text: 'HAMBURGER' })
  assert.deepEqual(pairs(read(next), id), [
    [1, 130],
    [4, -80],
  ])
})
test('inserting and deleting a prefix preserves pair placement, even through intervening saves', () => {
  const { d, id } = make('Order 19', {
    spans: [
      { start: 1, end: 2, kerning: 30 },
      { start: 2, end: 3, kerning: -45 },
      { start: 7, end: 8, kerning: 0 },
    ],
  })
  const a = read(d)
  edit(a, { op: 'editText', id, text: 'New Order 19' })
  const b = read(a)
  assert.deepEqual(pairs(b, id), [
    [4, 30],
    [5, -45],
    [10, 0],
  ])
  edit(b, { op: 'editText', id, text: 'Order 19' })
  edit(b, { op: 'editText', id, spans: [{ start: 1, end: 2, kernMode: 'metrics' }] })
  const c = read(b)
  assert.deepEqual(pairs(c, id), [
    [1, -45],
    [6, 0],
  ])
  edit(c, { op: 'editText', id, kernMode: 'metrics' })
  assert.deepEqual(pairs(read(c), id), [])
  assert.throws(() => edit(c, { op: 'editText', id, kernMode: 'optical', kerning: 42 }), /手动/)
})
test('manual values do not split a grapheme or cross a paragraph mark', () => {
  const { d, id } = make('A🙂e\u0301\n中B', { kerning: 75 })
  const saved = read(d)
  assert.deepEqual(pairs(saved, id), [
    [0, 75],
    [2, 75],
    [6, 75],
  ])
  const t = locate(saved, id).l.text
  const chars = positionedText(t).flatMap((s) => s.glyphs.map((g) => g.text))
  assert.deepEqual(chars, ['A', '🙂', 'e\u0301', '中', 'B'])
})
test('positions use the preceding scaled em, including a change of size on the second glyph', () => {
  const data = (value) => {
    const { d, id } = make('ABC12', {
      hScale: 1.25,
      spans: [{ start: 1, end: 3, size: 60, kerning: value, color: '#ee7654' }],
    })
    return positionedText(locate(d, id).l.text).map((w) => w.matrix[4])
  }
  const a = data(1),
    b = data(101)
  assert.equal(a.length, 4)
  for (const [i, delta] of [0, 6, 13.5, 13.5].entries()) assert.ok(Math.abs(b[i] - a[i] - delta) < 1e-5)
})
test('optical, metrics, antialias and custom values survive font changes and a second reopen', () => {
  const { d, id } = make('AVATAR', {
    kernMode: 'optical',
    antiAlias: 'strong',
    spans: [
      { start: 2, end: 4, kernMode: 'metrics' },
      { start: 4, end: 5, kerning: 40 },
    ],
  })
  const saved = read(d)
  assert.equal(story(saved, id)[10][0], 2)
  const glyphModes = story(saved,id)[6][0].flatMap(row => Array(row[1]).fill(row[0][0][6][11]))
  assert.deepEqual(glyphModes.slice(0,-1), [2,2,0,0,1,2])
  assert.deepEqual(pairs(saved, id), [[3, 40]])
  const t = locate(saved, id).l.text
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5].map((i) => typeOptions(t, i).kernMode),
    ['optical', 'optical', 'metrics', 'metrics', 'manual', 'optical'],
  )
  edit(saved, { op: 'editText', id, font: 'TimesNewRomanPSMT', antiAlias: 'crisp' })
  const next = read(saved)
  assert.equal(story(next, id)[10][0], 1)
  assert.equal(inspectDocument(next).layers.find((l) => l.id === id).typography.kernMode, 'optical')
  assert.deepEqual(pairs(next, id), [[3, 40]])
  edit(next, { op: 'editText', id, kernMode: 'metrics' })
  const final = read(next)
  assert.ok(story(final, id)[6][0].every((r) => r[0][0][6][11] === 1))
})

test('inner spans survive simultaneous edits of the prefix, price and suffix, including a combining accent', () => {
  const middle = '春🌷日客房'
  const initial = '早间 ' + middle + ' 199 元 · Café'
  const tail = 'Tea e\u0301'
  const text = 'WEEKEND ' + middle + ' 1288 元 · ' + tail
  const i = initial.indexOf(middle),
    j = text.indexOf(middle)
  const { d, id } = make(initial, {
    size: 17,
    spans: [
      { start: i, end: i + middle.length, size: 33, color: '#ecab36', underline: true },
      { start: i + 3, end: i + 4, kerning: -63 },
      { start: initial.indexOf('元'), end: initial.indexOf('元') + 1, color: '#00ffee' },
    ],
  })
  const old = read(d)
  edit(old, { op: 'editText', id, text })
  const saved = read(old),
    t = locate(saved, id).l.text
  for (let k = j; k < j + middle.length; k++) {
    assert.equal(typeOptions(t, k).size, 33)
    assert.equal(typeOptions(t, k).color, '#ecab36')
  }
  assert.equal(typeOptions(t, text.indexOf('元')).color, '#00ffee')
  assert.deepEqual(pairs(saved, id), [[j + 2, -63]])
  assert.equal(typeOptions(t, text.length - 1).size, 17)
  assert.equal(typeOptions(t, text.length - 2).size, 17)
})

test('offset maps are monotonic, include the end marker, and never split an inserted grapheme', () => {
  const cases = [
    ['ABCD', 'A🤝🏼XCD'],
    ['ABCD', 'A👩‍💻XCD'],
    ['ABCD', 'Aa\u0301XCD'],
    ['Studio 29.05', 'Studio 295.05'],
    ['Spring stay', 'Autumn nights'],
    ['先到后得', '春日先到后得活动'],
    ['A', ''],
    ['', '春日'],
    ['A\rB\r', 'X A\rB\r'],
    ['one' + 'ab'.repeat(30000) + 'end', 'before' + 'ab'.repeat(30000) + 'after'],
  ]
  for (const [a, b] of cases) {
    const result = offsetMap(a, b)
    assert.equal(result.length, b.length + 1)
    assert.equal(result.at(-1), a.length)
    assert.ok(result.every((v, i) => v >= 0 && v <= a.length && (!i || v >= result[i - 1])))
    if (a === 'ABCD') assert.ok(result.slice(1, b.indexOf('X')).every((v) => v === 1))
  }
})

test('old named Txt2 keeps its family through edits, including new stories and adjacent pairs', () => {
  const { d, id } = make('AVATAR', {
    spans: [
      { start: 1, end: 3, kerning: 120 },
      { start: 4, end: 5, kerning: -40 },
    ],
  })
  d.textDocument = legacyStory()
  const other = edit(d, { op: 'text', text: 'keep', x: 3, y: 45, size: 24, kernMode: 'optical' })
  const a = read(d)
  const model = (doc, id) => doc.textDocument.objects[locate(doc, id).l.text.index].Model
  const get = (doc) =>
    model(doc, id).KernRun.RunArray.flatMap(({ Length, RunData }) =>
      Array(Length).fill(RunData.ManualKern ?? null),
    )
  assert.equal(a.textDocument.modern, false)
  assert.equal(model(a, id).ParagraphRun.RunArray[0].RunData.ParagraphSheet.Parent, 0)
  assert.deepEqual(get(a), [120, 120, null, -40, null, null, null])
  const raw = engineBytes(model(a, other))
  assert.ok(raw.length)
  edit(a, { op: 'editText', id, text: 'X AVATAR', antiAlias: 'crisp' })
  const extra = edit(a, { op: 'text', text: 'more\ntext', x: 12, y: 80, size: 31, font: 'Georgia' })
  const b = read(a)
  assert.deepEqual(engineBytes(model(b, other)), raw)
  assert.equal(typeOptions(locate(b, other).l.text, 0).kernMode, 'optical')
  assert.deepEqual(
    model(b, extra).ParagraphRun.RunArray.map((r) => r.RunData.ParagraphSheet.Parent),
    [0, 0],
  )
  assert.deepEqual(get(b), [null, null, 120, 120, null, -40, null, null, null])
  assert.equal(model(b, id).StorySheet.AntiAlias, 1)
  edit(b, { op: 'editText', id, kernMode: 'metrics' })
  const c = read(b)
  assert.deepEqual(get(c), Array(9).fill(null))
})
test('no leftover pair when a line break or end of text replaces the right character', () => {
  const { d, id } = make('Hamburg', { spans: [{ start: 3, end: 4, kerning: -50 }] })
  for (const text of ['Ham\nburg', 'Ham']) {
    const a = read(d)
    edit(a, { op: 'editText', id, text })
    assert.deepEqual(pairs(read(a), id), [])
  }
})
