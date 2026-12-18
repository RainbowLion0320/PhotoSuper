import test from 'node:test'
import assert from 'node:assert/strict'
import { textRamp } from './type-colors.js'
import {
  createDocument,
  applyOperation as edit,
  openDocument,
  saveDocument,
  renderDocument,
  inspectDocument,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { textMix, textColors, restoreTextPrimaries } from '../core/type-blend.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { attachData, straightData } from '../core/precision.js'

test('text stencil de-matting corrects only proven saturated ink, including after worker transfer', async () => {
  const d = textRamp({ kind: 'global', color: '#ff0000' })
  const layer = d.layers.at(-1)
  const im = layer.canvas.getContext('2d').getImageData(0, 0, 256, 256)
  const ideal = renderDocument(d).getContext('2d').getImageData(0, 0, 256, 256).data
  for (let i = 0; i < im.data.length; i += 4) {
    const a = im.data[i + 3]
    if (a) im.data[i] = Math.trunc(Math.fround(Math.fround(255 / a) * a))
  }
  attachData(layer.canvas, im)
  const bytes = saveDocument(d)
  const again = verifySaved(d, bytes)
  const raw = straightData(again.layers.at(-1).canvas)
  assert.equal(raw.data[238 * 4], 254)
  const { payload } = await packDocument(again)
  const worker = unpackDocument(structuredClone(payload))
  const actual = renderDocument({ ...worker, recompose: true }).getContext('2d').getImageData(0, 0, 256, 256).data
  assert.ok(Buffer.from(ideal).equals(Buffer.from(actual)))
  assert.deepEqual(saveDocument(again), bytes)
  const mixed = { data: raw.data.slice() }
  mixed.data[255 * 4] = 253
  const src = new Float32Array([254 / 255, 0, 0, 238 / 255])
  const copy = src.slice()
  restoreTextPrimaries(layer.text, mixed, copy)
  assert.deepEqual(copy, src)
})

test('a TySh without a shared text engine can still have modern edge blending', () => {
  const d = createDocument(440, 120, '#ffffff')
  d.localTextOnly = true
  d.textGamma = 1.45
  edit(d, { op: 'text', font: 'ArialMT', size: 50, x: 20, y: 68, text: 'Word and art', color: '#000000' })
  const bytes = saveDocument(d)
  const again = openDocument(bytes)
  assert.equal(again.localTextOnly, true)
  assert.equal(again.textGamma, 1.45)
  assert.deepEqual(saveDocument(again), bytes)
  const ctx = renderDocument({ ...again, recompose: true }).getContext('2d')
  assert.ok(Buffer.from(ctx.getImageData(0, 0, 440, 120).data).equals(
    Buffer.from(again.composite.getContext('2d').getImageData(0, 0, 440, 120).data),
  ))
})

test('an opaque Color Overlay recolors the glyph before blending its edge', () => {
  const d = textRamp({ kind: 'global', color: '#000000' })
  d.layers.at(-1).effects = {
    scale: 1, solidFill: [{ enabled: true, present: true, blendMode: 'normal', opacity: 1,
      color: { r: 255, g: 255, b: 255 } }],
  }
  const plain = textRamp({ kind: 'global', color: '#ffffff' })
  const pixels = (d) => Buffer.from(renderDocument(d).getContext('2d').getImageData(0, 0, 256, 256).data)
  assert.ok(pixels(d).equals(pixels(plain)))
})

test('live text edge coverage observes document transfer curves, warp and anti-alias mode', () => {
  for (const [settings, expect] of [
    [{}, 103],
    [{ kind: 'global' }, 103],
    [{ kind: 'local' }, 64],
    [{ kind: 'warp2' }, 64],
    [{ aa: 'platform' }, 64],
    [{ aa: 'platformLCD' }, 103],
    [{ profile: 'srgb' }, 103],
    [{ profile: 'display-p3' }, 103],
    [{ profile: 'rec709' }, 88],
    [{ profile: 'prophoto-rgb' }, 84],
    [{ profile: 'adobe-rgb' }, 102],
    [{ profile: 'linear-srgb' }, 34],
    [{ profile: 'dci-p3' }, 118],
    [{ gray: true, color: '#ffffff' }, 64],
  ]) {
    const d = textRamp(settings)
    const result = renderDocument(d).getContext('2d').getImageData(64, 0, 1, 1).data
    assert.ok(Math.abs(result[0] - expect) <= 1, JSON.stringify([settings, result[0], expect]))
  }
})

function make(gamma) {
  const d = createDocument(506, 203, '#ffffff')
  edit(d, {
    op: 'text',
    font: 'ArialMT',
    text: 'Color 122 Rebuild',
    size: 36,
    x: 22,
    y: 116,
    color: '#000000',
    path: { points: [0, 0, 133, -60, 266, 60, 462, 0] },
  })
  d.textGamma = gamma
  return d
}

test('legacy text settings inferred from the old preview also work on a different background with new text', () => {
  for (const gamma of [0, 1.1, 1.45]) {
    const original = saveDocument(make(gamma))
    const d = openDocument(original)
    assert.equal(inspectDocument(d).textGamma, gamma)
    assert.deepEqual(saveDocument(d), original)
    edit(d, { op: 'editText', id: d.layers[1].id, text: 'Dark backgrounds', color: '#ffffff' })
    edit(d, { op: 'fill', id: d.layers[0].id, color: '#161616' })
    const saved = saveDocument(d)
    const next = verifySaved(d, saved)
    assert.equal(next.textGamma, gamma)
    const layer = next.layers[1]
    assert.equal(layer.text.text, 'Dark backgrounds')
    const raster = layer.canvas
      .getContext('2d')
      .getImageData(0, 0, layer.canvas.width, layer.canvas.height).data
    const i = raster.findIndex((a, j) => j % 4 === 3 && a === 128)
    assert.ok(i > 0)
    const x = layer.left + (Math.floor(i / 4) % layer.canvas.width),
      y = layer.top + Math.floor(i / (layer.canvas.width * 4))
    const result = next.composite.getContext('2d').getImageData(x, y, 1, 1).data
    const linear = (v) => ((v / 255 + 0.055) / 1.055) ** 2.4
    const expected = gamma
      ? 255 * (1.055 * ((linear(22) ** (1 / gamma) * 127 + 128) / 255) ** (gamma / 2.4) - 0.055)
      : (22 * 127) / 255 + 128
    assert.ok(Math.abs(result[0] - expected) < 1.5, [gamma, result[0], expected].join(','))
  }
})

test('opaque or masked samples never fabricate a document text setting', () => {
  const d = make(0)
  edit(d, { op: 'mask', id: d.layers[1].id, x: 0, y: 0, width: 470, height: 150 })
  const next = openDocument(saveDocument(d))
  assert.equal(next.textGamma, undefined)
  const curves = textColors(next, next.layers[1])
  assert.ok(curves)
  assert.equal(textMix(curves, 0, 0.22, 1, 0), 0.22)
  assert.equal(textMix(curves, 1, 0.14, 0.14, 0.9), 0.14)
  assert.equal(textMix(curves, 2, 0.14, 0.61, 1), 0.61)
})

test('legacy and native warped layers keep separate blend decisions in a shared document', () => {
  const d = textRamp({ kind: 'global' })
  const layer = d.layers.at(-1)
  assert.ok(textColors(d, layer))
  assert.equal(textColors(d, { ...layer, legacyType: true }), undefined)
  assert.equal(textColors(d, { ...layer, text: { ...layer.text, index: -1 } }), undefined)
  const t = { ...layer.text, warp: { style: 'arc', value: 24 } }
  const native = { ...layer, text: t }
  assert.equal(textColors(d, native), undefined)
  t.boundingBox = { ...t.bounds, top: { value: t.top + 4, units: 'Points' } }
  assert.ok(textColors(d, native))
  t.top -= 4
  assert.equal(textColors(d, native), undefined)
})

test('editing one story refreshes separately evidenced warp edges and keeps unrelated merged pixels', () => {
  const d = createDocument(352, 236, '#102640')
  const plain = { op: 'text', x: 28, y: 76, size: 28, font: 'ArialMT', color: '#fff0d8', text: 'Text' }
  const keep = edit(d, { ...plain, text: 'Second', size: 22, y: 170, warp: 'arc', bend: 24 })
  const id = edit(d, {
    ...plain,
    path: { points: [0, 0, 44, -34, 87, -30, 126, 0, 126, 0, 173, 23, 216, 32, 264, 0] },
  })
  const layer = d.layers.find((l) => l.id === keep)
  layer.text.boundingBox = { ...layer.text.bounds, top: { units: 'Points', value: layer.text.top + 3 } }
  // Simulate a host merge made before the warp gets live bounds.
  layer.legacyType = true
  const bytes = saveDocument(d),
    q = openDocument(bytes)
  assert.deepEqual(saveDocument(q), bytes)
  assert.equal(q.textGamma, 1.45)
  assert.deepEqual(q.textBlendRefresh, [keep])
  const ctx = q.composite.getContext('2d')
  ctx.fillStyle = '#ddaa11'
  ctx.fillRect(319, 210, 2, 2)
  edit(q, { op: 'editText', id, text: 'Text S' })
  assert.ok(q.recompose.areas.every((a) => a.x + a.w < 319))
  const partial = renderDocument(q).getContext('2d')
  const rebuilt = renderDocument({ ...q, recompose: true }).getContext('2d')
  assert.deepEqual(partial.getImageData(0, 115, 220, 100).data, rebuilt.getImageData(0, 115, 220, 100).data)
  assert.deepEqual([...partial.getImageData(319, 210, 1, 1).data], [221, 170, 17, 255])
  assert.equal(verifySaved(q, saveDocument(q)).textBlendRefresh, undefined)
})
