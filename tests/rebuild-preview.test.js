import assert from 'node:assert/strict'
import test from 'node:test'
import { nativePlaceholders, placeholder } from './rebuild-preview.js'
import { trial } from '../app/canvas-actions.js'
import { validate } from '../cli/schema.js'
import { operationGuide } from '../cli/operation-guide.js'
import {
  applyOperation as edit, inspectDocument, openDocument, renderDocument, saveDocument, snapshot,
  createDocument,
} from '../core/document.js'
import { migrationReport } from '../core/migration.js'
import { roundtrip } from '../core/roundtrip.js'
import { compareDocument, verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { previewState } from '../core/preview-source.js'

const step = { op: 'rebuildComposite' }
function pixel(doc, x, y) {
  return [...renderDocument(doc).getContext('2d').getImageData(x, y, 1, 1).data]
}
function records(bytes) {
  const scan = scanPSD(bytes)
  return scan.records.map((r) => [bytes.slice(r.start, r.end), bytes.slice(r.dataStart, r.dataEnd)])
}

test('A placeholder offers a reversible preview, leaving the source untouched until applied', async () => {
  for (const psb of [false, true]) {
    for (const state of ['solid', 'transparent', 'mixed', 'missing']) {
      const bytes = placeholder(psb, state)
      const before = bytes.slice()
      const src = openDocument(bytes)
      const expected = state === 'missing' ? 'missing' : state === 'mixed' ? undefined : 'solid'
      assert.equal(inspectDocument(src).previewState, expected)
      assert.equal(migrationReport(src).previewState, expected)
      const report = compareDocument(src, { kind: 'rebuild', difference: false })
      assert.equal(report.metrics.changed > 0, state !== 'missing')
      assert.equal(report.difference, undefined)
      const { doc } = await trial(JSON.stringify([step]), src)
      assert.equal(doc.dirty, true)
      assert.equal(doc.recompose, true)
      assert.equal(previewState(doc), 'rebuilt')
      assert.equal(migrationReport(doc).originalBytes, false)
      const out = saveDocument(doc)
      const copy = verifySaved(doc, out)
      assert.deepEqual(records(out), records(before))
      assert.equal(copy.versionInfo.hasRealMergedData, true)
      assert.equal(copy.versionInfo.writerName, 'Preview test')
      assert.equal(previewState(copy), undefined)
      assert.deepEqual(pixel(copy, 240, 120), [255, 216, 135, 255])
      assert.deepEqual(pixel(copy, 0, 0), [19, 43, 61, 255])
      assert.equal(roundtrip(doc).metrics.changed, 0)
      assert.equal(src.dirty, false)
      assert.deepEqual(saveDocument(src), before)
      assert.deepEqual(bytes, before)
    }
  }
})

test('Rebuild native planes in PSD and PSB without replacing any layer channel', () => {
  let count = 0
  for (const { file, mode, depth, psb, bytes, expected } of nativePlaceholders()) {
    const d = openDocument(bytes)
    assert.equal(previewState(d), depth === 8 && ['RGB', 'Grayscale'].includes(mode) ? 'solid' : undefined)
    assert.equal(compareDocument(d, { kind: 'rebuild' }).metrics.changed, 47 * 25, file)
    edit(d, step)
    const repaired = saveDocument(d)
    const copy = verifySaved(d, repaired)
    assert.deepEqual(records(repaired), records(bytes), file)
    assert.equal(!!copy.psb, psb, file)
    assert.equal(copy.depth, depth, file)
    assert.equal(copy.mode, mode, file)
    assert.equal(compareDocument(openDocument(expected), { kind: 'compare', other: copy }).metrics.changed, 0, file)
    assert.equal(roundtrip(d).metrics.changed, 0, file)
    count++
  }
  assert.equal(count, 20)
})

test('Retain prior edits and permit independent changes after a manual repair', () => {
  const original = openDocument(placeholder())
  const d = snapshot(original)
  edit(d, { op: 'set', id: 2, name: 'Blue moon' })
  edit(d, { op: 'rect', x: 4, y: 8, width: 21, height: 11, color: '#113399', name: 'Mark' })
  edit(d, step)
  const copy = verifySaved(d, saveDocument(d, { psb: true }))
  assert.equal(copy.layers[1].name, 'Blue moon')
  assert.deepEqual(pixel(copy, 8, 10), [17, 51, 153, 255])
  assert.deepEqual(pixel(copy, 1, 2), [19, 43, 61, 255])
  edit(copy, { op: 'set', id: 2, visible: false })
  const next = verifySaved(copy, saveDocument(copy))
  assert.deepEqual(pixel(next, 240, 120), [19, 43, 61, 255])
  assert.equal(next.layers[1].hidden, true)
  assert.deepEqual(pixel(original, 240, 120), [255, 0, 255, 255])
})

test('Genuine flat artwork and a single differing corner do not trigger an automatic hint', () => {
  for (const state of ['single', 'mixed']) {
    const src = openDocument(placeholder(false, state))
    assert.equal(previewState(src), undefined)
    assert.equal(src.dirty, false)
  }
  const d = createDocument(38, 16, '#00c399')
  assert.equal(previewState(openDocument(saveDocument(d))), undefined)
})

test('Reject read-only, missing and fixed layers without dirtying a document', async () => {
  const src = openDocument(placeholder())
  for (const [change, message] of [
    [{ missingLayers: true }, /独立图层/], [{ flattened: true }, /独立图层/],
    [{ compatibility: { editable: false } }, /只读/], [{ fixedChannels: true }, /固定通道/],
  ]) {
    const d = { ...src, ...change }
    assert.throws(() => edit(d, step), message)
    assert.throws(() => compareDocument(d, { kind: 'rebuild' }), message)
    assert.equal(previewState(d), undefined)
    assert.equal(d.dirty, false)
  }
  assert.equal(operationGuide({ op: step.op }).title, '按图层重建预览')
  const invalid = [{ ...step, flatten: true }]
  assert.throws(() => validate('apply', { input: 'in.psd', ops: invalid, dryRun: true }))
  await assert.rejects(trial(JSON.stringify(invalid), src), /flatten/)
})
