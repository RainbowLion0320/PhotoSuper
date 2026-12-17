import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import { createDocument, applyOperation as edit, openDocument, saveDocument, renderDocument } from '../core/document.js'
import { usedFonts, fontLookup, migrationReport } from '../core/migration.js'
import { roundtrip } from '../core/roundtrip.js'
import { bindPreviewFont, fontCSS } from '../core/text-style.js'

test('font inventory separates full faces from family matches and never persists preview aliases', () => {
  const d = createDocument(128, 64)
  for (const font of ['ArialMT', 'MissingSerif-Black', 'Arial-BoldMT'])
    edit(d, { op: 'text', font, x: 0, y: 38, size: 20, text: 'Text', color: '#808080' })
  const names = usedFonts(d)
  const map = fontLookup(names, ['Arial'], new Map([['ArialMT', 'Arial']]), true)
  const doc = openDocument(saveDocument(d))
  const before = saveDocument(doc)
  assert.equal(fontLookup(names).get('MissingSerif-Black').status, 'unchecked')
  bindPreviewFont('ArialMT', 'ResolvedFace42')
  try {
    assert.match(fontCSS('ArialMT'), /ResolvedFace42/)
    const r = migrationReport(doc, map)
    assert.equal(r.stats.missingFonts, 1)
    assert.equal(r.stats.fonts, 3)
    assert.equal(r.fonts.find((f) => f.name === 'ArialMT').status, 'exact')
    assert.equal(r.fonts.find((f) => f.name === 'Arial-BoldMT').status, 'family')
    assert.equal(r.layers.find((l) => l.fonts.includes('MissingSerif-Black')).notes[0].code, 'missingFont')
    assert.equal(JSON.stringify(r).includes('ResolvedFace42'), false)
    assert.equal(saveDocument(doc), before)
  } finally { bindPreviewFont('ArialMT', null) }
})
test('migration distinguishes normal text frames from actual paths and warps after saving', () => {
  const d = createDocument(240, 210)
  const options = [{}, { boxWidth: 180, boxHeight: 38 },
    { path: { points: [0, 0, 40, -10, 90, 4, 180, 0] } }, { warp: 'arc', bend: 25 }]
  const ids = options.map((opts, i) =>
    edit(d, { op: 'text', font: 'ArialMT', text: 'Type', size: 20, x: 10, y: 36 + i * 45, ...opts }))
  const matches = new Map([['ArialMT', { status: 'exact', family: 'Arial' }]])
  for (const doc of [d, openDocument(saveDocument(d))]) {
    const report = migrationReport(doc, matches)
    const notes = ids.map((id) => report.layers.find((l) => l.id === id).notes.map((n) => n.code))
    assert.deepEqual(notes, [[], [], ['typesetting'], ['typesetting']])
    assert.equal(report.stats.review, 2)
    assert.equal(report.layers.filter((l) => l.type === 'text' && l.level === 'ready').length, 2)
  }
})
test('migration inspects locked descendants, groups shared sources and does not follow link paths', () => {
  const doc = createDocument(80, 60)
  const title = edit(doc, { op: 'text', text: 'Proof', font: 'ArialMT', size: 12, x: 4, y: 8 })
  const id = edit(doc, { op: 'group', ids: [title], name: 'Protected' })
  const source = createDocument(9, 12, '#502319', { psb: true })
  const material = { canvas: renderDocument(source), data: saveDocument(source), filename: 'Logo.psb' }
  const asset = edit(doc, { op: 'placeSmart', ...material })
  edit(doc, { op: 'duplicate', id: asset })
  edit(doc, { op: 'placeSmart', ...material, linked: true, linkPath: '../not-a-real-path/logo.psb' })
  const group = doc.layers.find((l) => l.id === id)
  group.locked = true
  group.hidden = true
  const r = migrationReport(doc)
  assert.deepEqual(r.layers.find((l) => l.id === title).parents, [id])
  assert.equal(r.layers.find((l) => l.id === title).visible, false)
  assert.equal(r.fonts[0].editable, 0)
  assert.equal(r.stats.protected, 2)
  assert.equal(r.stats.linked, 1)
  assert.equal(r.stats.embedded, 1)
  assert.equal(r.assets.find((s) => s.kind === 'embedded').ids.length, 2)
  assert.equal(JSON.stringify(r).includes('not-a-real-path'), false)
  doc.assets = []
  const missing = migrationReport(doc)
  assert.equal(missing.stats.unavailable, 1)
  assert.equal(missing.stats.linked, 1)
})
test('trial save validates the requested PSD version without replacing the working document', () => {
  const d = createDocument(32, 24, '#5034d3', { depth: 16 })
  const doc = openDocument(saveDocument(d))
  const source = doc.original
  assert.equal(roundtrip(doc).originalBytes, true)
  edit(doc, { op: 'shape', kind: 'rectangle', x: 1, y: 2, width: 7, height: 8, color: '#335680' })
  const check = roundtrip(doc, true)
  assert.equal(check.format, 'PSB')
  assert.equal(check.structure.count, 0)
  assert.equal(check.metrics.affected, 0)
  assert.equal(doc.original, source)
  assert.ok(doc.dirty)
  assert.ok(!doc.psb)
})
