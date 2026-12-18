import assert from 'node:assert/strict'
import test from 'node:test'
import { nativePlaceholders, placeholder } from './rebuild-preview.js'
import { absentText, recoveryCases, whitePreview, fitCases } from './preview-recovery.js'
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

test('Distinguish a white matte, white paper, nested clips and uncached type across PSD and PSB', async () => {
  for (const { bytes, state, file } of recoveryCases()) {
    const src = openDocument(bytes)
    const before = bytes.slice()
    assert.equal(previewState(src), state, file)
    assert.equal(inspectDocument(src).previewState, state)
    assert.equal(migrationReport(src).previewState, state)
    const restoreText = state === 'text'
    const next = { ...step, restoreText }
    const proof = compareDocument(src, { kind: 'rebuild', restoreText, difference: false })
    if (!file.includes('baseline')) assert.ok(proof.metrics.changed, file)
    const { doc } = await trial(JSON.stringify([next]), src)
    const saved = saveDocument(doc)
    const copy = verifySaved(doc, saved)
    assert.equal(previewState(copy), undefined, file)
    assert.equal(compareDocument(copy, { kind: 'layers' }).metrics.max, 0, file)
    if (restoreText) {
      const title = copy.layers[1]
      assert.ok(inspectDocument(src).layers.find((l) => l.type === 'text').missingTextPixels)
      assert.ok(migrationReport(src).layers.some((l) => l.notes.some((n) => n.code === 'missingTextPixels')))
      assert.equal(src.layers[1].canvas, undefined)
      assert.ok(title.canvas && !title.textProtected)
      assert.deepEqual(title.text.transform, src.layers[1].text.transform)
      const rawType = (data) => {
        const tag = scanPSD(data).records[1].blocks.find((block) => block.key === 'TySh')
        return data.slice(tag.start, tag.end)
      }
      assert.deepEqual(rawType(saved), rawType(bytes), file)
      edit(copy, { op: 'editText', id: title.id, text: 'Updated' })
      assert.equal(verifySaved(copy, saveDocument(copy)).layers[1].text.text, 'Updated')
    } else assert.deepEqual(records(saved), records(bytes), file)
    assert.equal(src.dirty, false)
    assert.deepEqual(saveDocument(src), before)
    assert.deepEqual(bytes, before)
  }
})

test('fit recovers clipped type, shrinks only oversize text, and keeps the existing affine layout editable', async () => {
  for (const { file, bytes } of fitCases()) {
    const doc = openDocument(bytes)
    const fits = file.includes('type-cache')
    const asIs = compareDocument(doc, { kind: 'rebuild', restoreText: true })
    assert.deepEqual(asIs.placement, { clipped: fits ? 0 : 1, moved: 0,
      ...(/tilted|bottom/.test(file) && { outside: 1 }) })
    const proof = compareDocument(doc, { kind: 'rebuild', restoreText: 'fit' })
    assert.deepEqual(proof.placement, { clipped: 0, moved: fits ? 0 : 1 })
    const { doc: fitted } = await trial(JSON.stringify([{ ...step, restoreText: 'fit' }]), doc)
    const copy = verifySaved(fitted, saveDocument(fitted))
    assert.deepEqual(saveDocument(doc), bytes)
    assert.equal(doc.layers[1].canvas, undefined)
    assert.equal(compareDocument(copy, { kind: 'layers' }).metrics.max, 0, file)
    const initial = doc.layers[1].text.transform
    const restored = copy.layers[1].text.transform
    if (fits) assert.deepEqual(restored, initial)
    if (file.includes('baseline') || file.includes('bottom')) {
      assert.deepEqual(restored.slice(0, 5), initial.slice(0, 5))
      assert.ok(restored[5] > 0 && restored[5] < doc.height)
    }
    if (file.includes('oversize')) assert.ok(restored[0] < 1)
    for (let k = 0; k < 4; k++)
      assert.ok(Math.abs(initial[k] * restored[0] - restored[k] * initial[0]) < 1e-9)
    assert.equal(doc.layers[1].text.style.fontSize, copy.layers[1].text.style.fontSize)
    edit(copy, { op: 'editText', id: copy.layers[1].id, text: 'Again' })
    assert.equal(verifySaved(copy, saveDocument(copy)).layers[1].text.text, 'Again')
  }
})

test('failed fitting cannot move protected, linked or unrelated layers', () => {
  const doc = openDocument(absentText(false, 0))
  const op = { ...step, restoreText: 'fit' }
  const title = doc.layers[1], paper = doc.layers[0]
  title.linkGroup = paper.linkGroup = 5
  title.linkGroupEnabled = paper.linkGroupEnabled = true
  const blocked = snapshot(doc)
  blocked.layers.push({ ...title, id: 188, protected: { position: true } })
  assert.throws(() => edit(blocked, op), /保护/)
  assert.ok(!blocked.layers[1].canvas && !blocked.dirty)
  assert.deepEqual(blocked.layers[1].text.transform, title.text.transform)
  edit(doc, op)
  assert.equal(doc.layers[0].top, 0)
  assert.deepEqual(doc.layers[0].fields, [])
  assert.ok(doc.layers[1].text.transform[5] > 0)
})

test('Text regeneration requires opt-in, respects protection, and cannot partially update a batch', () => {
  const bytes = absentText()
  const doc = openDocument(bytes)
  const unchanged = snapshot(doc)
  edit(unchanged, step)
  assert.deepEqual(records(saveDocument(unchanged)), records(bytes))
  const restore = { ...step, restoreText: true }
  for (const key of ['locked', 'textProtected', 'transparencyProtected']) {
    const locked = snapshot(doc)
    locked.layers[1][key] = true
    assert.throws(() => edit(locked, restore), /没有可重绘/)
    assert.equal(locked.dirty, false)
  }
  const text = doc.layers[1].text
  doc.layers.push({ ...doc.layers[1], id: 100, text: { ...text, transform: [1e6, 0, 0, 1e6, 0, 0] } })
  assert.throws(() => edit(doc, restore), /上限|数值|整数|变换/)
  assert.equal(doc.dirty, false)
  assert.equal(doc.layers[1].canvas, undefined)
  assert.deepEqual(doc.layers[1].fields, [])
  assert.throws(() => validate('apply', {
    input: 'source.psd', ops: [{ ...step, restoreText: 'yes' }], dryRun: true,
  }))
})

test('Normal antialiasing and a non-white tint do not trigger a white-matte warning', () => {
  for (const kind of ['clean', 'tint'])
    assert.equal(previewState(openDocument(whitePreview(kind))), undefined)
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
