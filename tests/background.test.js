import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import { saveDocument, openDocument, createDocument, applyOperation as act } from '../core/document.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { checkedCopy } from '../app/save-copy.js'

async function background(d) {
  const { payload, transfer } = await packDocument(d)
  const clone = unpackDocument(structuredClone(payload, { transfer }))
  const a = checkedCopy(d),
    b = checkedCopy(clone)
  assert.equal(Buffer.compare(a.bytes, b.bytes), 0, 'structured clone should preserve every PSD byte')
  return clone
}
test('recovery reconstructs aliases, merged cache, embedded patterns, native text slices and PSB transparencies', async () => {
  const d = createDocument(83, 62, '#091830', { psb: true })
  act(d, {
    op: 'text',
    text: 'Type',
    name: 'Sample',
    color: '#affafa',
    size: 15,
    x: 3,
    y: 11,
    path: { points: [0, 0, 21, -4, 42, -2, 70, 0] },
  })
  const mid = openDocument(saveDocument(d))
  const id = mid.layers[0].id
  act(mid, {
    op: 'pattern',
    action: 'define',
    name: 'sample',
    selection: { x: 0, y: 0, width: 12, height: 9 },
  })
  act(mid, {
    op: 'patternLayer',
    patternId: '@last',
    opacity: 0.5,
    selection: { x: 3, y: 4, width: 31, height: 12 },
  })
  act(mid, { op: 'set', id, name: 'Background' })
  const copy = await background(mid)
  assert.ok(copy.importedPatterns instanceof Map)
  assert.notEqual(copy.layers[0].canvas, mid.layers[0].canvas)
  assert.equal(copy.patterns[0].name, 'sample')
  const re = openDocument(saveDocument(copy))
  act(re, { op: 'editText', id: re.layers[1].id, text: 'Read' })
  const next = await background(re)
  assert.equal(next.layers[2].mask.canvas, next.layers[2].maskSource.canvas)
  assert.ok(next.textDocument)
})
test('background copy preserves edited native components, untouched plates and high depth', async () => {
  for (const [mode, depth] of [
    ['CMYK', 8],
    ['Lab', 16],
    ['RGB', 32],
    ['Grayscale', 16],
  ]) {
    const d = createDocument(47, 43, '#174d7b', { mode, depth })
    act(d, { op: 'rect', x: 3, y: 6, width: 20, height: 22, color: '#c87d14' })
    const mid = openDocument(saveDocument(d))
    act(mid, {
      op: 'component',
      action: 'fill',
      id: mid.layers[0].id,
      index: mode === 'CMYK' ? 3 : 0,
      value: 97,
      selection: { x: 1, y: 2, width: 12, height: 13 },
    })
    await background(mid)
  }
})
test('copy budget and successful transfer retain editor canvases', async () => {
  const d = createDocument(200, 110, '#888888')
  await assert.rejects(() => packDocument(d, () => {}, 123), /图像较大/)
  const copy = await background(d)
  assert.equal(copy.layers[0].canvas.width, d.layers[0].canvas.width)
})
