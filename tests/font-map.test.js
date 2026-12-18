import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument,
  applyOperation,
  openDocument,
  saveDocument,
  locate,
  snapshot,
} from '../core/document.js'
import { fontMapping, fontRanges, typeChanges } from '../core/type-search.js'
import { bindPreviewFont, fontCSS, typeOptions } from '../core/text-style.js'
import { fontCatalog, suggestFace } from '../core/font-faces.js'
import { verifySaved } from '../core/audit.js'
import { characterUsage, checkCoverage } from '../core/font-coverage.js'
import { migrationReport } from '../core/migration.js'

test('coverage sends distinct scalars per font and reports counts only on affected layers', async () => {
  const d = createDocument(640, 350)
  const first = title(d, 'A汉字\nA汉🎁\uFE0F', { spans: [{ start: 2, end: 3, font: 'Georgia' }] })
  const second = title(d, 'A')
  const data = characterUsage(d.layers)
  const result = await checkCoverage(data, async (name, text) => {
    if (name === 'Georgia') {
      assert.equal(text, '字')
      return ''
    }
    assert.equal(text, 'A汉🎁')
    return '汉🎁'
  })
  const row = result.get('ArialMT')
  assert.equal(row.checked, 3)
  assert.equal(row.missing, 2)
  assert.deepEqual([...row.byLayer], [[first, 2]])
  const entry = { status: 'exact', family: 'Arial', missingGlyphs: 2, checkedGlyphs: 3 }
  Object.defineProperty(entry, 'glyphsByLayer', { value: row.byLayer })
  const audit = migrationReport(d, new Map([['ArialMT', entry]]))
  const affected = (id) => audit.layers.find((l) => l.id === id).notes.some((n) => n.code === 'missingGlyphs')
  assert.equal(affected(first), true)
  assert.equal(affected(second), false)
  assert.ok(!JSON.stringify(audit.fonts).includes('汉'))
})

test('a glyph repair preserves entire graphemes and unrelated characters, styles, paragraphs and surrogate pairs', () => {
  const text = 'Ah汉字  A\u0301\nB🎁\uFE0F Z'
  const d = createDocument(600, 240)
  const id = title(d, text, {
    spans: [
      { start: 3, end: 4, color: '#d55302' },
      { start: 9, end: 10, font: 'Georgia' },
    ],
  })
  const patch = {
    op: 'mapFonts',
    mapping: [
      { from: 'ArialMT', to: 'MicrosoftYaHei', glyphs: '汉字\u0301🎁' },
      { from: 'Georgia', to: 'Arial-BoldMT' },
    ],
  }
  const source = openDocument(saveDocument(d))
  const m = typeChanges(source.layers, patch)
  assert.equal(m[0].count, 4)
  applyOperation(source, patch)
  const reread = verifySaved(source, saveDocument(source))
  const t = info(reread, id)
  assert.equal(t.text, text)
  assert.equal(typeOptions(t, 3).color, '#d55302')
  assert.deepEqual(
    fontRanges(t).map((r) => [t.text.slice(r.start, r.end), r.font]),
    [
      ['Ah', 'ArialMT'],
      ['汉字', 'MicrosoftYaHei'],
      ['  ', 'ArialMT'],
      ['A\u0301', 'MicrosoftYaHei'],
      ['\n', 'ArialMT'],
      ['B', 'Arial-BoldMT'],
      ['🎁\uFE0F', 'MicrosoftYaHei'],
      [' Z', 'ArialMT'],
    ],
  )
  for (const glyphs of ['', '\ud800', '\n', 'a'.repeat(8193), []])
    assert.throws(() => fontMapping([{ from: 'A', to: 'B', glyphs }]), /范围/)
})

const op = {
  op: 'mapFonts',
  mapping: [
    { from: 'ArialMT', to: 'Georgia' },
    { from: 'Georgia', to: 'ArialMT' },
    { from: 'Arial-BoldMT', to: 'Arial-ItalicMT' },
  ],
}
const title = (doc, text, extra = {}) =>
  applyOperation(doc, {
    op: 'text',
    text,
    font: 'ArialMT',
    size: 22,
    x: 10,
    y: 52,
    color: '#bbccee',
    ...extra,
  })
const info = (d, id) => locate(d, id).l.text
const names = (doc, id) => fontRanges(info(doc, id)).map((r) => r.font)

test('font remapping swaps source names directly, preserves styles and applies a selected scope in PSD and PSB', () => {
  for (const psb of [false, true]) {
    const base = createDocument(300, 230, null, { psb })
    const a = title(base, 'Title ABC 123', {
      spans: [
        { start: 6, end: 9, font: 'Georgia', color: '#6633cc', tracking: 18 },
        { start: 10, end: 13, font: 'Arial-BoldMT', italic: true },
      ],
    })
    const b = title(base, 'Other', { y: 120, font: 'Georgia' })
    const original = openDocument(saveDocument(base))
    const edited = snapshot(original)
    applyOperation(edited, { ...op, ids: [a] })
    const saved = verifySaved(edited, saveDocument(edited))
    assert.deepEqual(names(original, a), ['ArialMT', 'Georgia', 'ArialMT', 'Arial-BoldMT'])
    assert.deepEqual(names(saved, a), ['Georgia', 'ArialMT', 'Georgia', 'Arial-ItalicMT'])
    assert.deepEqual(names(saved, b), ['Georgia'])
    assert.equal(typeOptions(info(saved, a), 7).color, '#6633cc')
    assert.equal(typeOptions(info(saved, a), 7).tracking, 18)
    assert.equal(typeOptions(info(saved, a), 10).italic, true)
    applyOperation(saved, {
      op: 'mapFonts',
      mapping: [
        { from: 'Georgia', to: 'ArialMT' },
        { from: 'ArialMT', to: 'Tahoma' },
      ],
    })
    assert.deepEqual(names(openDocument(saveDocument(saved)), a), [
      'ArialMT',
      'Tahoma',
      'ArialMT',
      'Arial-ItalicMT',
    ])
  }
})

test('one font rule can touch many mixed runs including inherited style, without modifying the source engine', () => {
  const text = {
    text: 'xy'.repeat(601),
    style: { font: { name: 'Georgia' } },
    styleRuns: Array.from({ length: 1202 }, (_, i) => ({
      length: 1,
      style: i % 2 ? { font: { name: 'ArialMT' } } : { tracking: i },
    })),
  }
  const rows = typeChanges([{ id: 5, text }], op)
  assert.equal(rows[0].count, 1202)
  assert.equal(fontRanges(rows[0].source).length, 1202)
  assert.equal(fontRanges(rows[0].source).at(-2).font, 'ArialMT')
  assert.equal(fontRanges(rows[0].source).at(-1).font, 'Georgia')
  assert.equal(rows[0].source.styleRuns[1100].style.tracking, 1100)
  assert.equal(text.style.font.name, 'Georgia')
})

test('locked matches block the entire command, invalid maps and unsupported scopes do not commit partial text', () => {
  const base = createDocument(320, 180)
  const first = title(base, 'A')
  const last = title(base, 'Z', { y: 105, font: 'Georgia' })
  const doc = openDocument(saveDocument(base))
  const before = saveDocument(doc)
  locate(doc, last).l.locked = true
  assert.throws(() => applyOperation(doc, op), /锁定/)
  assert.deepEqual(names(doc, first), ['ArialMT'])
  assert.deepEqual(saveDocument(doc), before)
  for (const ids of [[first, last, first], [999], []])
    assert.throws(() => applyOperation(doc, { ...op, ids }), /图层/)
  for (const mapping of [
    [],
    [op.mapping[0], op.mapping[0]],
    [{ from: '', to: 'Georgia' }],
    [{ from: 'A', to: ' A ' }],
    [{ from: 'A', to: 'in"valid' }],
    Array(513).fill({ from: 'A', to: 'B' }),
  ])
    assert.throws(() => fontMapping(mapping), /字体/)
})

test('font matching keeps metadata only, respects actual weights and skips unknown or unsafe names', () => {
  const f = fontCatalog([
    { name: 'MicrosoftYaHei-Bold', family: '微软雅黑', weight: 700, display: '微软雅黑 Bold', italic: false },
    { name: 'MicrosoftYaHei', family: '微软雅黑', weight: 400, display: '微软雅黑', path: 'C:/sample/path' },
    { name: 'MicrosoftYaHeiLight', family: '微软雅黑 Light', weight: 290 },
    { name: 'ArialMT', family: 'Arial', display: 'Arial' },
    { postscriptName: 'Arial-ItalicMT', family: 'Arial', style: 'Italic', fullName: 'Arial Italic' },
    { name: 'ArialMT', family: 'Bad' },
    { name: 'test" ) url("bad' },
    { name: 'A\0B' },
  ])
  assert.equal(f.size, 5)
  assert.ok(!('path' in f.get('MicrosoftYaHei')))
  assert.equal(f.get('ArialMT').family, 'Arial')
  assert.equal(suggestFace('PingFangSC-Semibold', f), 'MicrosoftYaHei-Bold')
  assert.equal(suggestFace('PingFangSC-Light', f), 'MicrosoftYaHeiLight')
  assert.equal(suggestFace('HiraginoSansGB-W6', f), 'MicrosoftYaHei-Bold')
  assert.equal(suggestFace('HelveticaNeue-Italic', f), 'Arial-ItalicMT')
  assert.equal(suggestFace('Unknown-Black', f), undefined)
  assert.equal(suggestFace('ArialMT', f), undefined)
  try {
    bindPreviewFont('Custom', 'Alias', { weight: 350, italic: true })
    assert.match(fontCSS('Custom', 22), /^italic 350 22px "Alias"/)
    assert.match(fontCSS('MyriadPro-Regular', 48), /"Myriad Pro", "MyriadPro-Regular", "Arial", sans-serif$/)
  } finally {
    bindPreviewFont('Custom', null)
  }
})
