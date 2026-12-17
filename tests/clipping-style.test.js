import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import { applyOperation as edit, createDocument, renderDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { styleBlur } from '../core/style-distance.js'

function make({
  bg,
  grouped,
  interior,
  shape = true,
  fx = 1,
  fill = 1,
  opacity = 1,
  mode = 'normal',
  clip = 1,
  clipMode = 'normal',
  shadow = false,
}) {
  const d = createDocument(24, 24, bg)
  const id = edit(d, { op: 'rect', x: 2, y: 2, width: 20, height: 20, color: '#204080' })
  edit(d, { op: 'set', id, blendMode: mode, fillOpacity: fill, opacity })
  edit(d, {
    op: 'blending',
    id,
    blendClippedElements: grouped,
    blendInteriorElements: interior,
    transparencyShapesLayer: shape,
  })
  if (shadow)
    edit(d, {
      op: 'effect',
      id,
      kind: 'dropShadow',
      distance: 1,
      size: 1,
      opacity: 0.6,
      color: '#060514',
      angle: 45,
    })
  if (fx) edit(d, { op: 'effect', id, kind: 'solidFill', color: '#c03030', opacity: fx })
  const top = edit(d, { op: 'rect', x: 7, y: 1, width: 16, height: 17, color: '#20a060' })
  edit(d, { op: 'set', id: top, clipping: true, opacity: clip, blendMode: clipMode })
  return { d, id, top }
}
function pixel(d, x = 10, y = 10) {
  const ctx = renderDocument({ ...d, recompose: true }).getContext('2d')
  return [...ctx.getImageData(x, y, 1, 1).data]
}
const again = (d) => verifySaved(d, saveDocument(d))
const equal = (actual, expected, limit = 1) =>
  assert.ok(
    actual.every((x, i) => Math.abs(x - expected[i]) <= limit),
    actual + ' vs ' + expected,
  )

test('mix the clip into the source or place it over the base before ungrouped interior effects', () => {
  for (const grouped of [false, true])
    for (const interior of [false, true]) {
      const { d } = make({ grouped, interior })
      const expected = !grouped && interior ? [32, 160, 96, 255] : [192, 48, 48, 255]
      equal(pixel(d), expected)
      equal(pixel(again(d)), expected)
    }
  for (const [grouped, value] of [
    [true, [111, 76, 101, 255]],
    [false, [119, 110, 107, 255]],
  ]) {
    const { d } = make({
      bg: '#8090e0',
      grouped,
      interior: false,
      fx: 0.5,
      mode: 'multiply',
      clipMode: 'screen',
    })
    equal(pixel(again(d)), value)
  }
})
test('an independent clip retains the real backdrop alpha including with only a drop shadow', () => {
  const { d } = make({
    grouped: false,
    interior: false,
    fx: 0,
    mode: 'multiply',
    fill: 0.4,
    opacity: 0.7,
    clip: 0.52,
  })
  equal(pixel(again(d)), [32, 133, 106, 128], 2)
  const { d: e } = make({
    grouped: false,
    interior: false,
    fx: 0,
    shadow: true,
    mode: 'multiply',
    clip: 0.7,
    fill: 0.53,
  })
  equal(pixel(again(e)), [31, 142, 102, 219], 2)
  equal(pixel(e, 1, 3), [6, 6, 21, 86], 2)
})
test('turning off Transparency Shapes Layer allows outer coverage but preserves the user mask', () => {
  for (const interior of [false, true]) {
    const { d, id } = make({ grouped: false, interior, shape: false, fx: 0.5, clip: 0.75 })
    equal(pixel(d, 0, 0), interior ? [0, 0, 0, 0] : [191, 48, 48, 128])
    equal(pixel(d, 22, 4), interior ? [32, 160, 96, 191] : [123, 96, 69, 223], 2)
    edit(d, { op: 'mask', id, x: 1, y: 0, width: 19, height: 24 })
    equal(pixel(d, 22, 4), [0, 0, 0, 0])
    edit(d, { op: 'maskOptions', id, density: 0.6 })
    equal(pixel(again(d), 22, 4), interior ? [34, 161, 97, 76] : [123, 97, 69, 89], 2)
  }
})
test('symmetric style blur preserves even kernels and treats either edge alike', () => {
  for (let size of [1, 2, 3, 4, 7, 12]) {
    const w = 9,
      h = 5,
      a = Float32Array.from({ length: w * h }, (_, i) => ((i * 13) % 31) / 31)
    const b = styleBlur(a.slice(), w, h, size)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        let q = 0
        for (let j = 0; j < h; j++)
          for (let i = 0; i < w; i++) {
            q +=
              (a[j * w + i] * Math.max(0, size - Math.abs(x - i)) * Math.max(0, size - Math.abs(y - j))) /
              size ** 4
          }
        assert(Math.abs(q - b[y * w + x]) < 1e-6)
      }
  }
})

test('inner shadows, bevels and inside strokes remain above independent clips with grouped interiors', () => {
  const options = { grouped: false, interior: true, bg: '#8090e0', fx: 0 }
  for (const [kind, expected] of [
    ['innerShadow', [193, 211, 108, 255]],
    ['innerGlow', [32, 160, 96, 255]],
    ['stroke', [223, 208, 140, 255]],
    ['bevel', [140, 206, 173, 255]],
  ]) {
    const { d, id } = make({ ...options, mode: 'multiply' })
    const o = { op: 'effect', id, kind, size: 4 }
    if (kind !== 'bevel') Object.assign(o, { color: '#ffe670', opacity: 0.75, blendMode: 'normal' })
    if (kind === 'innerShadow') Object.assign(o, { distance: 3, angle: 90 })
    if (kind === 'stroke') Object.assign(o, { position: 'inside', size: 3, overprint: false })
    edit(d, o)
    const x = kind === 'innerShadow' ? 21 : 7
    equal(pixel(again(d), x, 2), expected, 2)
  }
})
