import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument,
  applyOperation as op,
  saveDocument,
  locate,
  renderDocument,
  snapshot,
} from '../core/document.js'
import { verifySaved, structureDifferences } from '../core/audit.js'
import { userMask } from '../core/user-mask.js'
import { gradientLine } from '../core/gradient-tool.js'
import { selectionRim } from '../core/area-paint.js'
import { selectionWeight } from '../core/selection-mask.js'
import { gradientStyles, gradientFill } from '../core/shape-edit.js'
import { gradientTable } from '../core/fills.js'
import {
  gradients,
  normalizeGradient,
  resolveGradient,
  writeGRD,
  writeGGR,
  readGradientLibrary,
} from '../core/gradient-library.js'
import { nativeData } from '../core/precision.js'
import { plateSamples } from '../core/channels.js'
import { maskSamples } from '../core/filter-resources.js'
import { maxSample, concatBytes } from '../core/channel-bytes.js'
import { be16, be32, signature } from '../core/resources.js'
const reopen = (d) => verifySaved(d, saveDocument(d))
const pixel = (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data]
const at = (d, x, y) => pixel(renderDocument(d), x, y)
const gray = [128, 128, 128, 255]
const red = [204, 0, 0, 255]
const bucket = (d, id, p = {}) =>
  op(d, { op: 'bucket', id, color: '#cc0000', x: 3, y: 5, antialias: false, tolerance: 0, ...p })
test('Bucket limits connected areas to the selected component. Sampling all layers is independent of the target.', () => {
  const base = createDocument(24, 20, '#808080')
  const id = base.layers[0].id
  op(base, { op: 'fill', id, color: '#828181', selection: { x: 10, y: 0, width: 3, height: 20 } })
  for (const options of [{}, { contiguous: false }, { tolerance: 2 }]) {
    const d = snapshot(base)
    bucket(d, id, options)
    const t = reopen(d)
    assert.deepEqual(at(t, 1, 7), red)
    assert.deepEqual(at(t, 22, 9), Object.keys(options).length ? red : gray)
  }
  const other = op(base, { op: 'layer' })
  bucket(base, other, { merged: true })
  const saved = reopen(base)
  assert.deepEqual(at(saved, 20, 5), gray)
  assert.deepEqual(at(saved, 6, 6), red)
  op(saved, { op: 'bucket', id: other, x: 8, y: 6, blendMode: 'clear', antialias: false })
  assert.deepEqual(at(reopen(saved), 6, 6), gray)
})
test('Bucket respects holes and disconnected selection islands without leaking through unselected areas', () => {
  const d = createDocument(20, 16, '#808080')
  const id = d.layers[0].id
  for (const x of [1, 12])
    op(d, { op: 'select', kind: 'rectangle', x, y: 3, width: 6, height: 10, mode: 'add' })
  bucket(d, id)
  assert.deepEqual(at(d, 15, 6), gray)
  assert.deepEqual(at(d, 6, 6), red)
  assert.throws(() => bucket(d, id, { x: 9, y: 6 }), /选区外/)
  bucket(d, id, { contiguous: false, x: 13 })
  assert.deepEqual(at(d, 15, 6), red)
})
test('Selection strokes have distinct inner, outer and centered extents even at image edges', () => {
  const d = createDocument(36, 30)
  const id = d.layers[0].id
  const s = { x: 0, y: 6, width: 14, height: 18 }
  for (const [position, xs] of [
    ['inside', [0, 1, 2, 3, 10, 11, 12, 13]],
    ['outside', [14, 15, 16, 17]],
    ['center', [0, 1, 12, 13, 14, 15]],
  ]) {
    const t = snapshot(d)
    const mask = selectionRim(d, s, 4, position)
    op(t, { op: 'strokeSelection', id, position, width: 4, color: '#cc0000', selection: s })
    const saved = reopen(t)
    for (let x = 0; x < 22; x++) {
      const a = xs.includes(x) ? 255 : 0
      assert.equal(selectionWeight(mask, x, 16), a)
      assert.equal(at(saved, x, 16)[3], a)
    }
  }
})
test('Patterns follow document coordinates across disjoint fills and stay inside partial alpha', () => {
  const d = createDocument(50, 30)
  const id = d.layers[0].id
  const draw = (selection, p = {}) =>
    op(d, { op: 'fill', id, patternId: '@checker', color: '#cc0000', selection, ...p })
  draw({ x: 0, y: 0, width: 3, height: 30 })
  draw({ x: 16, y: 0, width: 3, height: 30 })
  assert.deepEqual(at(d, 0, 5), at(d, 16, 5))
  assert.deepEqual(at(d, 0, 12), red)
  draw({ x: 0, y: 0, width: 50, height: 30 }, { opacity: 0.5, preserveAlpha: true, blendMode: 'multiply' })
  assert.equal(at(d, 15, 5)[3], 0)
  draw({ x: 16, y: 18, width: 2, height: 1, mask: new Uint8Array([128, 0]) }, { blendMode: 'clear' })
  assert.equal(at(d, 16, 18)[3], 127)
  assert.equal(at(d, 17, 18)[3], 255)
})
for (const depth of [8, 16, 32]) {
  test(
    'Live fill geometry stays editable with separate color and opacity stops, masks, layer modes, and seed at ' +
      depth +
      ' bit',
    () => {
      const d = createDocument(112, 69, '#808080', { depth, psb: depth === 16 })
      const line = [92.5, 58.42, 11.6, 9.04]
      for (const style of gradientStyles) {
        const t = snapshot(d)
        op(t, { op: 'select', kind: 'ellipse', x: 6, y: 12, width: 63, height: 43 })
        const id = op(t, {
          op: 'gradientLayer',
          line,
          gradient: {
            style,
            aspectRatio: 0.78,
            method: 'linear',
            stops: [
              { color: '#121212' },
              { color: '#119900', offset: 0.52, midpoint: 0.24 },
              { color: '#ffaabb' },
            ],
            opacityStops: [
              { opacity: 0.4, offset: 0.2 },
              { opacity: 1, offset: 0.8 },
            ],
          },
          opacity: 0.41,
          blendMode: 'multiply',
        })
        const saved = reopen(t)
        const fill = locate(saved, id).l
        assert.ok(gradientLine(saved, fill).every((x, i) => Math.abs(x - line[i]) < 0.0001))
        assert.equal(fill.vectorFill.opacityStops.length, 2)
        assert.equal(fill.vectorFill.colorStops.length, 3)
        assert.equal(fill.vectorFill.aspectRatio, 0.78)
        assert.equal(fill.blendMode, 'multiply')
        assert.ok(userMask(fill))
        op(saved, { op: 'gradientLayer', id, gradient: { reverse: true }, line: [23, 20, 57, 48] })
        const a = locate(reopen(saved), id).l
        assert.equal(a.vectorFill.reverse, true)
        assert.deepEqual(fill.vectorFill.colorStops, a.vectorFill.colorStops)
        assert.deepEqual(pixel(userMask(a).canvas, 25, 20), [255, 255, 255, 255])
      }
      const id = op(d, { op: 'gradientLayer', gradientPreset: 11, line })
      const result = reopen(d)
      const f = locate(result, id).l.vectorFill
      assert.equal(f.type, 'noise')
      assert.equal(f.colorModel, 'hsb')
      assert.equal(f.randomSeed, 340)
      op(result, { op: 'gradientLayer', id, gradient: { noise: { randomSeed: 470 } } })
      assert.equal(locate(reopen(result), id).l.vectorFill.randomSeed, 470)
    },
  )
  test(
    'The same gradient, bucket and selection are routed to layer, channel and smart filter masks at ' +
      depth +
      ' bit',
    () => {
      const d = createDocument(60, 48, '#808080', { depth, psb: depth === 16 })
      const id = d.layers[0].id
      op(d, { op: 'mask', id, x: 4, y: 5, width: 12, height: 18 })
      const line = [0, 0, 60, 0]
      const ramp = { op: 'gradient', id, line, color: '#000000', end: '#ffffff' }
      op(d, { ...ramp, target: 'mask' })
      op(d, { op: 'channel', action: 'add', name: 'Plate', kind: 'spot' })
      op(d, { ...ramp, target: 'channel', index: 0 })
      const base = createDocument(23, 17, '#32b099')
      const smart = op(d, {
        op: 'placeSmart',
        filename: 'Base.psd',
        x: 0,
        y: 0,
        data: saveDocument(base),
        canvas: renderDocument(base),
      })
      op(d, { op: 'smartFilter', id: smart, kind: 'invert' })
      op(d, { ...ramp, id: smart, target: 'filterMask' })
      const saved = reopen(d)
      const target = userMask(locate(saved, id).l).canvas
      const plate = plateSamples(saved, 0)
      const filter = maskSamples(locate(saved, smart).l.filterPixels)
      const max = maxSample(depth)
      assert.deepEqual(pixel(locate(saved, id).l.canvas, 32, 16), gray)
      assert.equal(pixel(target, 0, 0)[0], 0)
      assert.equal(pixel(target, 30, 1)[0], 128)
      assert.ok(Math.abs(plate[30] / max - 0.5) < 0.003)
      assert.ok(Math.abs(filter[30] / max - 0.5) < 0.003)
      if (depth > 8) {
        const precise = nativeData(target).data
        for (let i = 0; i < plate.length; i++)
          assert.ok(
            Math.abs(precise[4 * i] - plate[i]) / max < 0.00004,
            'Native mask samples must be linear coverage',
          )
        const inv = snapshot(saved)
        op(inv, { op: 'invertMask', id })
        const inverted = nativeData(userMask(locate(reopen(inv), id).l).canvas).data
        assert.ok(Math.abs(inverted[30 * 4] / max - 0.5) < 0.00004)
      }
      for (const to of ['mask', 'channel', 'filterMask']) {
        bucket(saved, to === 'filterMask' ? smart : id, {
          target: to,
          index: 0,
          color: '#ffffff',
          x: 0,
          y: 8,
        })
      }
      const again = reopen(saved)
      assert.equal(pixel(userMask(locate(again, id).l).canvas, 0, 8)[0], 255)
      assert.equal(plateSamples(again, 0)[0], max)
      assert.equal(maskSamples(locate(again, smart).l.filterPixels)[0], max)
      assert.ok(Math.abs(plateSamples(again, 0)[8] / max - 8 / 60) < 0.003)
    },
  )
}
test('GRD dynamic stops, opacity positions, noise, name and legacy Pascal strings. GGR RGB, HSV and malformed libraries.', () => {
  const bytes = writeGRD(gradients)
  const { presets } = readGradientLibrary(bytes)
  assert.equal(presets.length, gradients.length)
  assert.equal(resolveGradient(presets[0], '#72e6ca').stops[0].color, '#72e6ca')
  assert.equal(presets[1].opacityStops[1].opacity, 0)
  assert.equal(presets.at(-1).noise.randomSeed, 340)
  assert.equal(presets[5].name, gradients[5].name)
  const point = (x) => concatBytes([be32(x), be32(50)])
  const sample = (x, n) => concatBytes([point(x), be16(0), be16(n), be16(0), be16(0), be16(0), be16(0)])
  const legacy = concatBytes([
    signature('8BGR'),
    be16(3),
    be16(1),
    Uint8Array.of(4),
    signature('Fire'),
    be16(2),
    sample(0, 0),
    sample(4096, 65535),
    be16(2),
    point(0),
    be16(255),
    point(4096),
    be16(0),
    new Uint8Array(6),
  ])
  const f = readGradientLibrary(legacy).presets[0]
  assert.equal(f.stops[1].color, '#ff0000')
  assert.equal(f.opacityStops[1].opacity, 0)
  const g = readGradientLibrary(writeGGR(f)).presets[0]
  assert.equal(g.stops[0].color, '#000000')
  assert.equal(g.stops.at(-1).color, '#ff0000')
  const hsv = new TextEncoder().encode('GIMP Gradient\nName: wheel\n1\n0 0.5 1 1 0 0 1 0 0 1 1 0 1 0 0')
  const wheel = readGradientLibrary(hsv).presets[0]
  assert.match(wheel.stops[128].color, /^#0.([fF]{2})0./)
  for (const buf of [bytes.subarray(0, 19), legacy.subarray(0, 40), new Uint8Array(15)])
    assert.throws(() => readGradientLibrary(buf))
})
test('Audit detects the wrong gradient origin, balanced stops do not hide geometry loss', () => {
  const d = createDocument(23, 21, '#888888')
  const id = op(d, { op: 'gradientLayer', gradientPreset: 2, line: [3, 4, 14, 15] })
  const out = reopen(d)
  const f = locate(out, id).l
  f.vectorFill = { ...f.vectorFill, offset: { x: 0, y: 0 } }
  assert.match(structureDifferences(d, out).issues[0].field, /offset/)
  assert.equal(normalizeGradient(gradients[3]).stops.length, 3)
  assert.equal(gradientTable(gradientFill(gradients[1]))[4096 * 4 + 3], 0)
})
