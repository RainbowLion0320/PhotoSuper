import assert from 'node:assert/strict'
import test from 'node:test'
import { card, privateLabels, largeAlphabet } from './pdf-search-fixture.js'
import { pdfBook, checkedPdf } from '../core/pdf-write.js'
import { applyOperation as edit, openDocument } from '../core/document.js'
import { readPdf } from '../core/pdf-import.js'
import { pdfObjects } from '../core/pdf-objects.js'
import { dec } from '../core/pdf-writer.js'

test('PDF numbers stay decimal for rotations, negative zero and integer multiples of ten', () => {
  assert.deepEqual([0, -1e-10, 1e-7, -2e-7, 10, 120.25].map(dec), [
    '0',
    '0',
    '0.0000001',
    '-0.0000002',
    '10',
    '120.25',
  ])
})

const text = (input, page = 1) => readPdf(input, async (reader) => reader.call('text', page))
test('search is explicit and reports layers omitted from flattened or layered PDF copies', async () => {
  const doc = privateLabels()
  const base = pdfBook([{ doc }])
  assert.equal(await text(base.bytes), '')
  assert.equal(base.pages[0].searchable, undefined)
  const output = pdfBook([{ doc }, { doc: card() }], { searchable: true })
  assert.deepEqual(
    output.pages.map((p) => p.searchable.layers),
    [1, 5],
  )
  assert.deepEqual(
    output.pages.map((p) => p.searchable.skipped),
    [7, 0],
  )
  const first = await text(output.bytes)
  assert.equal(first.trim(), 'PUBLIC / 可检索')
  assert.doesNotMatch(first, /HIDDEN|GROUP|COVERED|IDENTICAL|OPACITY|MASKED|OFF_PAGE/)
  const second = await text(output.bytes, 2)
  for (const part of ['Morning 2027', '海岸手册', 'Lumière', 'Café', '下一行中文', 'Rotate 36°', 'A😊B'])
    assert(second.includes(part), part)
  assert.throws(() => pdfBook([{ doc }], { searchable: 'yes' }), /searchable/)
})
test('search reuses shaped text after an edit and does not add private strings on overset or a hidden layer', async () => {
  const d = card()
  const hidden = edit(d, {
    op: 'text',
    text: 'overset\nhidden lines',
    x: 350,
    y: 151,
    size: 21,
    shape: 'box',
    boxWidth: 100,
    boxHeight: 24,
    color: '#245fff',
  })
  const o = checkedPdf(d, { searchable: true, marks: true, bleed: 4 })
  assert(!o.pages[0].pagePreserved)
  assert.equal(o.pages[0].searchable.skipped, 1)
  assert.doesNotMatch(await text(o.bytes), /overset|hidden lines/)
  const opened = openDocument(o.bytes)
  const l = opened.layers.find((v) => v.text?.text.startsWith('Morning'))
  assert(l && !l.textProtected)
  edit(opened, { op: 'editText', id: l.id, text: 'Harbor 2028' })
  edit(opened, { op: 'set', id: hidden, visible: false })
  const updated = checkedPdf(opened, { searchable: true })
  const s = await text(updated.bytes)
  assert.match(s, /Harbor 2028/)
  assert.doesNotMatch(s, /Morning|overset/)
  assert.equal(updated.pages[0].searchable.skipped, 1)
})
test('multiple code maps within one line keep CJK sequence, number of characters and extraction order', async () => {
  const { doc, characters } = largeAlphabet()
  const { bytes, pages } = pdfBook([{ doc }], { searchable: true })
  assert.equal(pages[0].searchable.characters, 540)
  assert.equal((await text(bytes)).replace(/\s/g, ''), characters)
  const pdf = pdfObjects(bytes),
    fonts = pdf.get(pdf.get(pdf.page(0).Resources).Font)
  assert.equal(Object.keys(fonts).length, 3)
  for (const f of Object.values(fonts)) assert(pdf.get(f).LastChar <= 255)
})
