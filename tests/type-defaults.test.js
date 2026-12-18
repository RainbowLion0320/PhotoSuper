import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultCases, sparseType } from './type-defaults.js'
import { applyOperation, inspectDocument, openDocument, saveDocument, surface } from '../core/document.js'
import { compareDocument, verifySaved } from '../core/audit.js'
import { fontCSS, styleAt } from '../core/text-style.js'
import { fitMissingType } from '../core/preview-source.js'
import { migrationReport } from '../core/migration.js'
import { compareCanvases } from '../core/difference.js'
import { scanPSD } from '../core/preserve.js'

function typeBlock(bytes) {
  const { start, end } = scanPSD(bytes).records[1].blocks.find((t) => t.key === 'TySh')
  return bytes.slice(start, end)
}

test('one row of font hinting does not change the baseline of a recovered point title', () => {
  const doc = openDocument(sparseType({ top: 0, title: 'lowercase' }))
  const text = doc.layers[1].text
  const canvas = surface(80, 25)
  const g = canvas.getContext('2d')
  g.font = fontCSS('ArialMT', 1024)
  const ascent = Math.round(g.measureText(text.text).actualBoundingBoxAscent * 12 / 1024)
  const layer = { left: 18, top: -16, canvas, text }
  const pad = Math.floor(doc.height / 20)
  for (const extra of [0, 1]) {
    g.fillRect(1, 16 - ascent - extra, 55, ascent + extra)
    assert.deepEqual(fitMissingType(doc, layer), [1, 0, 0, 1, 0, ascent + pad])
  }
})
test('an absent size is a 12 point Photoshop edit, not a new 48 pixel caption', () => {
  let reference,
    count = 0
  for (const { ppi, mode, src, data, doc, returned } of defaultCases()) {
    count++
    const title = doc.layers[1]
    assert.ok(Math.abs(styleAt(title.text).fontSize - ppi / 6) < 0.00001)
    assert.equal(!!title.text.implicitFont, mode === 'noface')
    assert.deepEqual(saveDocument(openDocument(src)), src)
    if (mode !== 'edited') assert.deepEqual(typeBlock(data), typeBlock(src))
    assert.equal(!!returned.layers[1].text.implicitSize, ['noface', 'inferred'].includes(mode))
    assert.equal(compareDocument(returned, { kind: 'layers' }).metrics.max, 0)
    if (mode === 'inferred') reference = returned.composite
    if (mode === 'control') assert.equal(compareCanvases(reference, returned.composite).max, 0)
  }
  assert.equal(count, 28)
})

test('mixed explicit and implicit sizes survive text edits and are distinguishable in migration', () => {
  const doc = openDocument(
    sparseType({
      ppi: 144,
      runs: [
        { length: 2, style: { fontSize: 32 } },
        { length: 2, style: {} },
      ],
    }),
  )
  const title = doc.layers[1]
  assert.equal(styleAt(title.text, 0).fontSize, 32)
  assert.equal(styleAt(title.text, 3).fontSize, 24)
  assert.equal(inspectDocument(doc).layers.find((l) => l.id === title.id).typography.implicitSize, true)
  assert.ok(
    migrationReport(doc)
      .layers.find((l) => l.id === title.id)
      .notes.some((r) => r.code === 'implicitSize'),
  )
  applyOperation(doc, { op: 'editText', id: title.id, text: 'EGGS' })
  const t = verifySaved(doc, saveDocument(doc)).layers[1].text
  assert.equal(styleAt(t, 0).fontSize, 32)
  assert.equal(styleAt(t, 3).fontSize, 24)
  assert.equal(t.implicitSize, undefined)
  applyOperation(doc, { op: 'editText', id: title.id, size: 19 })
  assert.equal(doc.layers[1].text.implicitSize, undefined)
})

test('a completely off-page headline is reported and can move in at native scale', () => {
  for (const psb of [false, true]) {
    const bytes = sparseType({ psb, ppi: null, font: null, top: -20, title: 'Title' })
    const doc = openDocument(bytes),
      title = doc.layers[1]
    assert.equal(title.text.style.fontSize, 12)
    assert.equal(title.text.implicitFont, true)
    assert.ok(
      migrationReport(doc)
        .layers.find((l) => l.id === title.id)
        .notes.some((r) => r.code === 'implicitFont'),
    )
    const proof = compareDocument(doc, { kind: 'rebuild', restoreText: true })
    assert.deepEqual(proof.placement, { clipped: 1, outside: 1, moved: 0 })
    assert.deepEqual(saveDocument(doc), bytes)
    applyOperation(doc, { op: 'rebuildComposite', restoreText: 'fit' })
    const result = verifySaved(doc, saveDocument(doc))
    const t = result.layers[1].text
    assert.deepEqual(t.transform.slice(0, 5), [1, 0, 0, 1, 18])
    assert.ok(t.transform[5] > 0)
    assert.equal(t.implicitSize, true)
    assert.equal(t.implicitFont, true)
    assert.equal(compareDocument(result, { kind: 'layers' }).metrics.max, 0)
    applyOperation(result, { op: 'editText', id: result.layers[1].id, font: 'ArialMT', size: 24 })
    assert.equal(result.layers[1].text.implicitFont, undefined)
    assert.equal(result.layers[1].text.implicitSize, undefined)
  }
})
