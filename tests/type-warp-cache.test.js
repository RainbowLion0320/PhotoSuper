import test from 'node:test'
import assert from 'node:assert/strict'
import { oldWarp } from './type-warp-cache.js'
import { applyOperation as edit, openDocument, saveDocument, renderDocument } from '../core/document.js'
import { compareCanvases } from '../core/difference.js'
import { textColors } from '../core/type-blend.js'
import { rememberComposition } from '../core/type-metrics.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'

function textRecords(bytes) {
  const scan = scanPSD(bytes)
  const local = scan.records.flatMap((r) => r.blocks).find((b) => b.key === 'TySh')
  const global = scan.globalBlocks.find((b) => b.key === 'Txt2')
  return [local, global].map((block) => bytes.subarray(block.start, block.end))
}

function difference(d) {
  return compareCanvases(d.composite, renderDocument({ ...d, recompose: true })).max
}

test('old arc type derives its missing layout from all cached runs, independently of the preview', () => {
  for (const options of [{}, { dx: 1 }, { box: true }]) {
    const input = oldWarp(options)
    const d = openDocument(input)
    const layer = d.layers[1]
    assert.equal(d.textGamma, undefined)
    assert.equal(d.textBlendRefresh, undefined)
    assert.equal(difference(d), 0)
    assert.ok(textColors(d, layer))
    assert.deepEqual(saveDocument(d), input)
    d.composite = null
    assert.ok(textColors(d, layer))
    assert.equal(textColors({ ...d, depth: 32 }, layer), undefined)
    assert.equal(textColors(d, { ...layer, legacyType: true }), undefined)
  }
})

test('absent, incomplete, or displaced glyph rectangles never activate old warp blending', () => {
  for (const options of [{ missing: true }, { broken: true }, { dx: 1.5 }]) {
    const d = openDocument(oldWarp(options))
    assert.equal(textColors(d, d.layers[1]), undefined)
    assert.ok(difference(d) > 10)
    assert.deepEqual(d.textBlendRefresh, [d.layers[1].id])
  }
  const doc = openDocument(oldWarp())
  const t = { ...doc.layers[1].text }
  delete t.composedWarpBounds
  const obj = doc.textDocument.objects[0]
  for (const change of [
    { orientation: 'vertical' }, { shapeType: 'box' },
    { textPath: { data: { type: 2 } } }, { text: t.text + '\nMissing line' },
  ]) {
    const other = { ...t, ...change }
    rememberComposition(other, obj)
    assert.equal(other.composedWarpBounds, undefined)
  }
  const frame = obj[1][2][0]
  let item = frame
  while (item[6]?.length) item = item[6][0]
  assert.equal(item[99], '/G')
  for (const bad of [[3, 2, 1, 4], [0, -1, 2, NaN], [1, 2, 3], null]) {
    item[8] = bad
    rememberComposition(t, obj)
    assert.equal(t.composedWarpBounds, undefined)
  }
})

test('warp coverage survives a background repaint, and new text drops the cached layout on PSB export', () => {
  const input = oldWarp()
  const doc = openDocument(input)
  edit(doc, { op: 'fill', id: doc.layers[0].id, color: '#b9ebd7' })
  const repainted = saveDocument(doc)
  assert.deepEqual(textRecords(repainted), textRecords(input))
  const next = verifySaved(doc, repainted)
  assert.equal(difference(next), 0)
  assert.ok(textColors(next, next.layers[1]))
  edit(next, { op: 'editText', id: next.layers[1].id, text: 'Second pass' })
  assert.equal(next.layers[1].text.composedWarpBounds, undefined)
  const updated = openDocument(saveDocument(next, { psb: true }))
  assert.equal(updated.layers[1].text.text, 'Second pass')
  assert.equal(updated.layers[1].text.warp.style, 'arc')
  assert.equal(updated.layers[1].text.composedWarpBounds, undefined)
  assert.equal(difference(updated), 0)
})
