import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument,
  openDocument,
  saveDocument,
  applyOperation,
  locate,
  surface,
  renderDocument,
} from '../core/document.js'
import { decodeTextData, encodeTextData, withTextPaint } from '../core/text-paint.js'
import { paintType } from '../core/type-coverage.js'
import { compareCanvases } from '../core/difference.js'
import { scanPSD } from '../core/preserve.js'
import { verifySaved } from '../core/audit.js'
import engine from 'ag-psd/dist/text.js'

const style = { font: { name: 'ArialMT' }, fontSize: 24, fillColor: { r: 20, g: 40, b: 80 } }
const sheet = (e, i = 0) => e.EngineDict.StyleRun.RunArray[i].StyleSheet.StyleSheetData
const gray = { Type: 0, Values: [1, 0.75] }
const lab = { Type: 3, Values: [1, 58, -42, 4] }
const ink = { Type: 2, Values: [1, 0.2, 0.3, 0.4, 0.1] }

test('type lightness, out-of-gamut Lab and CMYK swatches survive restyling and a second read', () => {
  for (const swatch of [gray, lab, ink]) {
    const data = encodeTextData({ text: 'AB', style })
    sheet(data).FillColor = swatch
    sheet(data).StrokeColor = lab
    const original = structuredClone(data)
    const layer = decodeTextData(data)
    assert.deepEqual(original, data)
    const c = layer.style.fillColor
    if (swatch === gray) assert.equal(c.r, 0.75 * 255)
    assert.ok([c.r, c.g, c.b].every((v) => Number.isFinite(v) && v >= 0 && v <= 255))
    layer.text = 'Hello'
    layer.style.fontSize = 36
    const next = encodeTextData(layer)
    assert.deepEqual(sheet(next).FillColor, swatch)
    assert.deepEqual(sheet(next).StrokeColor, lab)
    const reopened = decodeTextData(next)
    assert.deepEqual(reopened.style.fillColor, c)
    reopened.style.fillColor = { r: 21, g: 35, b: 90 }
    assert.equal(sheet(encodeTextData(reopened)).FillColor.Type, 1)
  }
})

test('distinct ink recipes survive even when their RGB previews are identical', () => {
  const input = encodeTextData({
    text: 'XY',
    style,
    styleRuns: [1, 1].map((length) => ({ length, style: {} })),
  })
  const paints = [
    { Type: 0, Values: [1, 0] },
    { Type: 1, Values: [1, 0, 0, 0] },
  ]
  paints.forEach((p, i) => (sheet(input, i).FillColor = p))
  const decoded = decodeTextData(input)
  const out = encodeTextData(decoded)
  assert.deepEqual(
    paints.map((_, i) => sheet(out, i).FillColor),
    paints,
  )
  const { decodeEngineData, encodeEngineData } = engine
  assert.throws(() =>
    withTextPaint(() =>
      withTextPaint(() => {
        throw Error('test')
      }),
    ),
  )
  assert.equal(engine.decodeEngineData, decodeEngineData)
  assert.equal(engine.encodeEngineData, encodeEngineData)
})

test('unknown text paint locks its type layer only and retains the exact original record', () => {
  const d = createDocument(192, 88)
  const id = applyOperation(d, { op: 'text', text: 'Keep', x: 1, y: 38, size: 28, color: '#112233' })
  const source = Buffer.from(saveDocument(d))
  const offset = source.indexOf('/Type 1', source.indexOf('/FillColor'))
  assert.ok(offset > 0)
  source[offset + 6] = 53
  const doc = openDocument(source)
  const l = locate(doc, id).l
  assert.ok(doc.compatibility.editable && l.textProtected && l.canvas)
  assert.throws(() => applyOperation(doc, { op: 'editText', id, text: 'new' }), /保护/)
  applyOperation(doc, { op: 'set', id: doc.layers[0].id, name: '已编辑' })
  const next = saveDocument(doc)
  assert.equal(verifySaved(doc, next).layers[0].name, '已编辑')
  const block = (bytes) => {
    const record = scanPSD(bytes).records.find((r) => r.id === id)
    const { start, end } = record.blocks.find((b) => b.key === 'TySh')
    return Buffer.from(bytes.subarray(start, end))
  }
  assert.deepEqual(block(next), block(source))
})

function swatches(antiAlias, colors) {
  const canvas = surface(842, 302)
  const words = colors.map((ink) => ({ style: { ink, em: 26 } }))
  paintType(canvas, words, { antiAlias }, (ctx, tile, neutral) => {
    ctx.font = '26px Arial'
    for (const [x, y] of [
      [8, 40],
      [738, 264],
    ]) {
      colors.forEach((ink, i) => {
        ctx.fillStyle = neutral ? '#808080' : ink
        ctx.fillText('MX', x + i * 42, y)
      })
    }
  })
  const g = canvas.getContext('2d')
  const a = g.getImageData(4, 10, 94, 38).data
  const b = g.getImageData(734, 234, 94, 38).data
  assert.deepEqual(Buffer.compare(Buffer.from(a), Buffer.from(b)), 0, antiAlias + ' crossed a tile seam')
  return a
}

test('all five type modes have seamless tiles, stable coverage and multiple distinct colors', () => {
  const alpha = (data) => data.filter((_, i) => i % 4 === 3)
  for (const method of ['none', 'sharp', 'crisp', 'smooth', 'strong']) {
    const light = alpha(swatches(method, ['#ffffff']))
    const dark = alpha(swatches(method, ['#000000']))
    assert.deepEqual(light, dark)
    assert.ok(light.some(Boolean))
    assert.equal(
      light.every((x) => x === 0 || x === 255),
      method === 'none',
    )
    const mixed = swatches(method, ['#00ff00', '#ff0000'])
    for (const c of [0, 1]) assert.ok(mixed.some((v, i) => i % 4 === c && v > 240 && mixed[i + 3 - c] > 224))
  }
})

test('fresh RGB text uses the same shared engine and edge blending before save and on reopen', () => {
  for (const depth of [8, 16, 32]) {
    const doc = createDocument(210, 142, '#272426', { depth })
    applyOperation(doc, {
      op: 'text',
      text: 'FIELD',
      x: 12,
      y: 57,
      size: 35,
      font: 'ArialMT',
      color: '#eeeeee',
    })
    const before = renderDocument(doc)
    const saved = verifySaved(doc, saveDocument(doc))
    assert.equal(saved.textDocument.modern, true)
    assert.equal(saved.textDocument.frames.length, 1)
    if (depth === 8) {
      assert.equal(saved.textGamma, 1.45)
      assert.ok(
        compareCanvases(before, renderDocument({ ...saved, textGamma: 0, recompose: true })).affected > 0,
      )
    }
    assert.equal(compareCanvases(before, renderDocument(saved)).max, 0)
    assert.equal(compareCanvases(before, renderDocument({ ...saved, recompose: true })).max, 0)
  }
})

test('adding the first title creates a shared engine, existing standalone type stays local on edit', () => {
  const initial = createDocument(210, 142, '#272426')
  const base = openDocument(saveDocument(initial))
  const op = { op: 'text', text: 'FIELD', x: 12, y: 57, size: 35, font: 'ArialMT', color: '#eeeeee' }
  applyOperation(base, op)
  const next = verifySaved(base, saveDocument(base))
  assert.equal(next.textDocument.modern, true)
  assert.equal(next.textGamma, 1.45)
  initial.localTextOnly = true
  const id = applyOperation(initial, op)
  const local = openDocument(saveDocument(initial))
  assert.equal(local.txtCache, false)
  assert.equal(local.localTextOnly, true)
  applyOperation(local, { op: 'editText', id, text: 'SUMMIT' })
  const edited = verifySaved(local, saveDocument(local))
  assert.equal(edited.txtCache, false)
  assert.equal(locate(edited, id).l.text.text, 'SUMMIT')
})
