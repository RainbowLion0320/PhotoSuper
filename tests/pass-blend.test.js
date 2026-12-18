import test from 'node:test'
import assert from 'node:assert/strict'
import { clippedGroup, grouped, opacityLayer, ties } from './blend-samples.js'
import { renderDocument, saveDocument, applyOperation, flatten, openDocument, surface } from '../core/document.js'
import { writePsd } from 'ag-psd'
import { createHash } from 'node:crypto'
import { verifySaved } from '../core/audit.js'
import { renderRegion, compositeOver } from '../core/compositor.js'
import { dissolved } from '../core/blend.js'

const rgb = (c, x, y) => Array.from(c.getContext('2d').getImageData(x, y, 1, 1).data).slice(0, 3)
test('a masked pass-through folder preserves both partial alpha contributions', () => {
  function paint(sample) {
    const c = surface(256, 256), ctx = c.getContext('2d'), image = ctx.createImageData(256, 256)
    for (let i = 0; i < 65536; i++) image.data.set(sample(i & 255, i >> 8), i * 4)
    ctx.putImageData(image, 0, 0)
    return c
  }
  // SHA-256 of Photoshop 27.4's native merged R, G, B planes.
  for (const [opacity, reference] of [
    [147, '8e39b0da431660a9daf53eb692ff472156a540d83a0f82fa0622f2996cd006e3'],
    [255, '594fed3090a96a1931438865e1d1d89c41c13d4e8e4372923cd773391a688e70'],
  ]) {
    const children = [
      { name: 'Full', canvas: paint(() => [0, 255, 0, 255]) },
      { name: 'Isolate', blendMode: 'normal', children: [
        { name: 'Base', canvas: paint((x, y) => [0, 0, 255, y]) },
        { name: 'Masked', blendMode: 'pass through', opacity: opacity / 255,
          mask: { canvas: paint((x) => [x, x, x, 255]), defaultColor: 0, left: 0, top: 0 },
          children: [{ name: 'Top', canvas: paint(() => [255, 0, 0, 128]) }] },
      ] },
    ]
    const d = openDocument(new Uint8Array(writePsd({ width: 256, height: 256, children })))
    d.recompose = true
    const data = renderDocument(d).getContext('2d').getImageData(0, 0, 256, 256).data
    const result = createHash('sha256')
    for (let k = 0; k < 3; k++)
      result.update(Uint8Array.from({ length: 65536 }, (_, i) => data[4 * i + k]))
    assert.equal(result.digest('hex'), reference)
  }
})
test('a partial green edge over blue stays darker than the red layer above it', () => {
  const out = new Float32Array(4)
  const layer = { id: 2, blendMode: 'lighter color', opacity: 128 / 255 }
  for (const pixel of [
    [0, 0, 1, 1],
    [0, 1, 0, 122 / 255],
    [1, 0, 0, 1],
  ]) {
    compositeOver(out, pixel, layer, { w: 1, h: 1, depth: 8 })
  }
  close(
    Array.from(out, (x) => Math.round(x * 255)),
    [158, 37, 60],
  )
})
function close(actual, reference) {
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(actual[k] - reference[k]) <= 1, actual + ' vs ' + reference)
}
test('pass-through Fill blends see the accumulated silhouette and the exposed parent', () => {
  for (const [first, second, center, quarter] of [
    ['normal', 'screen', [119, 109, 136], [179, 49, 76]],
    ['normal', 'multiply', [82, 37, 27], [159, 21, 27]],
    ['multiply', 'screen', [119, 37, 136], [179, 21, 76]],
    ['multiply', 'multiply', [82, 12, 27], [159, 9, 27]],
    ['normal', 'hard mix', [64, 64, 0], [143, 48, 0]],
    ['normal', 'normal', [64, 64, 127], [143, 48, 64]],
  ]) {
    const doc = grouped(first, second)
    const edited = verifySaved(doc, saveDocument(doc))
    edited.recompose = true
    const c = renderDocument(edited)
    close(rgb(c, 128, 128), center)
    close(rgb(c, 64, 64), quarter)
    const tile = renderRegion(edited, { x: 33, y: 38, width: 112, height: 113 })
    assert.deepEqual(rgb(tile, 95, 90), rgb(c, 128, 128))
  }
})
test('byte lighter and darker color compare rounded luminance and preserve ties', () => {
  const lower = renderDocument(ties('darker color')),
    upper = renderDocument(ties('lighter color'))
  assert.deepEqual(rgb(lower, 38, 0), [38, 0, 10])
  assert.deepEqual(rgb(upper, 38, 0), [13, 13, 13])
  assert.deepEqual(rgb(upper, 78, 45), [78, 45, 5])
  assert.deepEqual(rgb(lower, 78, 45), [50, 50, 50])
  assert.deepEqual(rgb(upper, 1, 0), [1, 1, 1])
  assert.deepEqual(rgb(lower, 1, 0), [1, 1, 1])
})
test('burn, dodge and difference retain Opacity on creation and edit, preserving explicit shape options', () => {
  for (const mode of ['color burn', 'color dodge', 'difference'])
    for (const existing of [false, true])
      for (const setting of [undefined, false, true]) {
        const d = opacityLayer(mode, existing, setting)
        const saved = verifySaved(d, saveDocument(d))
        const l = flatten(saved.layers).find((l) => l.blendMode === mode)
        assert.equal(l.transparencyShapesLayer, setting ?? true)
        assert.equal(Math.round(l.opacity * 255), 88)
        assert.equal(l.fillOpacity ?? 1, 1)
        applyOperation(saved, { op: 'set', id: l.id, opacity: 117 / 255 })
        const layer = flatten(verifySaved(saved, saveDocument(saved)).layers).find((u) => u.id === l.id)
        assert.equal(layer.transparencyShapesLayer, setting ?? true)
      }
})
test('vector dissolve retains fractional path coverage after the threshold decision', () => {
  const w = 80,
    b = { x: 117, y: 37, w, h: 1, depth: 8 },
    src = new Float32Array(4 * w),
    dest = new Float32Array(4 * w)
  for (let i = 0; i < w; i++) src[i * 4 + 3] = 0.375
  compositeOver(
    dest,
    src,
    { blendMode: 'dissolve', opacity: 0.5, vectorFill: {}, vectorMask: { paths: [{}] } },
    b,
  )
  assert.ok(dest.includes(0.375))
  for (let i = 0; i < w; i++) assert.equal(dest[i * 4 + 3], dissolved(b.x + i, b.y, 0.5, 1, 8) * 0.375)
})

test('Photoshop isolates a pass-through folder beneath a clip, even if the clip is hidden', () => {
  for (const [recipe, left, right] of [
    [{}, [169, 49, 136], [160, 159, 107]],
    [{ hidden: true }, [169, 49, 136], [85, 150, 148]],
    [{ clipOpacity: 0 }, [169, 49, 136], [85, 150, 148]],
    [{ opacity: 135 }, [209, 26, 72], [204, 84, 57]],
    [{ opacity: 135, first: 'multiply', mask: true }, [209, 11, 72], [204, 51, 57]],
    [{ mask: true, blendMode: 'screen' }, [169, 49, 136], [160, 173, 156]],
  ]) {
    const doc = clippedGroup(recipe)
    const rendered = renderDocument(doc)
    close(rgb(rendered, 64, 128), left)
    close(rgb(rendered, 165, 142), right)
    if (recipe.mask) close(rgb(rendered, 4, 128), [255, 0, 0])
    const saved = verifySaved(doc, saveDocument(doc))
    close(rgb(saved.composite, 64, 128), left)
    close(rgb(saved.composite, 165, 142), right)
  }
})
