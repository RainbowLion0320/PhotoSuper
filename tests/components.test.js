import test from 'node:test'
import assert from 'node:assert/strict'
import { inkCard, inkChanges, flatInks } from './ink-fixture.js'
import {
  applyOperation as act,
  createDocument,
  openDocument,
  saveDocument,
  snapshot,
  inspectDocument,
  renderDocument,
} from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { layerBytes } from '../core/pixel-preservation.js'
import { maxSample, readPlane } from '../core/channel-bytes.js'
import { componentCanvas, originalPlane, plateSamples, processHistogram } from '../core/channels.js'
import { processTransform } from '../core/tone.js'
import { processBlend } from '../core/blend.js'
import { componentInput } from '../core/component-edit.js'
import { nativeData, attachData } from '../core/precision.js'
const reopen = (d) => openDocument(saveDocument(d))
const plane = (d, id, n = 0) => {
  const s = scanPSD(d.original),
    r = s.records[n],
    w = r.right - r.left,
    h = r.bottom - r.top
  const channel = r.channels.find((c) => c.id === id)
  return readPlane(layerBytes(d.original, channel, w, h, s.depth, s.psb), s.depth, w, h)
}
const at = (d, i, x = 0, y = 0) => componentInput(d, d.layers[0], { index: i }).values[y * d.width + x]
const asBuffer = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)
for (const mode of ['CMYK', 'Lab'])
  for (const depth of [8, 16]) {
    const name = mode + ' ' + depth
    const channel = mode === 'CMYK' ? 3 : 1,
      n = mode === 'CMYK' ? 4 : 3
    test(name + ' reuses the merged plates when materializing a flat PSD background', () => {
      for (const translucent of [false, true]) {
        const raw = flatInks(mode, depth, translucent)
        const flat = openDocument(raw), src = scanPSD(raw)
        assert.equal(src.hasMergedAlpha, translucent)
        assert.equal(flat.flattened, true)
        const alpha = translucent && originalPlane(raw, src, n)
        const adjusted = snapshot(flat)
        act(adjusted, { op: 'adjustment', kind: 'invert' })
        const output = reopen(adjusted)
        const painted = snapshot(flat)
        act(painted, { op:'fill', id:1, color:'#63ed35', selection:{ x:15, y:13, width:1, height:1 } })
        const saved = reopen(painted)
        const max = maxSample(depth)
        for (let c = 0; c < n; c++) {
          const original = originalPlane(raw, src, c), after = plane(output, c), paint = plane(saved, c)
          const white = mode === 'Lab' && c ? (max+1)/2 : max
          for (let i = 0; i < original.length; i++) {
            const expected = alpha && alpha[i]
              ? Math.max(0, Math.min(max, Math.round(white + (original[i]-white)*max/alpha[i])))
              : original[i]
            assert.equal(after[i], expected)
            if (i !== 13*63+15) assert.equal(paint[i], expected)
          }
        }
        if (alpha) assert.deepEqual(asBuffer(plane(output, -1)), asBuffer(alpha))
        assert.deepEqual(saveDocument(flat), raw)
      }
    })
    test(name + ' writes one selected plate and keeps siblings, alpha, rotated black and spot exact', () => {
      const max = maxSample(depth)
      const d = reopen(inkCard(mode, depth, depth === 16, 136, 135))
      const changed = inkChanges(snapshot(d)),
        e = reopen(changed)
      assert.equal(at(e, channel, 24, 36), 87 * (max / 255))
      assert.equal(at(e, channel, 9, 19), max - at(d, channel, 9, 19))
      assert.equal(at(e, channel, 7, 12), at(d, channel, 7, 12))
      assert.equal(e.plates.length, 2)
      assert.deepEqual(asBuffer(plateSamples(e, 0)), asBuffer(plane(e, channel)))
      for (let i = -1; i < n; i++)
        if (i !== channel) assert.deepEqual(asBuffer(plane(e, i)), asBuffer(plane(d, i)))
      for (let i = 0; i < n; i++)
        assert.deepEqual(asBuffer(plane(e, i)), asBuffer(originalPlane(e.original, scanPSD(e.original), i)))
      for (let i = 0; i < 4; i++) act(changed, { op: 'rotateCanvas', angle: 90 })
      const rotated = reopen(changed)
      for (let i = -1; i < n; i++) assert.deepEqual(asBuffer(plane(e, i)), asBuffer(plane(rotated, i)))
      const bins = processHistogram(e, channel)
      assert.equal(
        bins.reduce((a, b) => a + b),
        e.width * e.height,
      )
      assert.ok(bins[87] >= 48 * 72)
      assert.equal(componentCanvas(e, channel).getContext('2d').getImageData(24, 36, 1, 1).data[0], 87)
    })
    test(name + ' scalar component transfers preserve transparency and survive subsequent RGB paint', () => {
      const d = reopen(inkCard(mode, depth, false, 32, 18, true))
      const before = snapshot(d)
      const src = plane(d, 0),
        alpha = plane(d, -1),
        old = plane(d, channel)
      act(d, { op: 'copy', id: 1, target: 'component', index: 0 })
      act(d, { op: 'paste', id: 1, target: 'component', index: channel, mode: 'inPlace' })
      const saved = reopen(d)
      const changed = plane(saved, channel)
      assert.deepEqual(asBuffer(plane(saved, -1)), asBuffer(alpha))
      for (let i = 0; i < changed.length; i++) assert.equal(changed[i], alpha[i] ? src[i] : old[i])
      assert.equal(at(before, channel), old[0])
      act(d, { op: 'fill', id: 1, color: '#abcdef', selection: { x: 6, y: 1, width: 1, height: 1 } })
      const painted = reopen(d)
      const after = plane(painted, channel)
      for (let i = 0; i < changed.length; i++) if (i !== 38) assert.equal(changed[i], after[i])
    })
  }
test('Process levels and curves can independently target K and C and reject a hidden RGB alias', () => {
  const d = reopen(inkCard('CMYK', 8, false, 48, 15))
  act(d, {
    op: 'adjustment',
    kind: 'levels',
    settings: { 'magenta.highlightOutput': 209, 'black.midtoneInput': 1.2 },
  })
  const curve = act(d, {
    op: 'adjustment',
    kind: 'curves',
    curves: {
      black: [
        [0, 0],
        [125, 166],
        [255, 255],
      ],
      cyan: [
        [0, 25],
        [255, 245],
      ],
    },
  })
  const e = reopen(d)
  assert.equal(e.layers[2].adjustment.channels[4][1].output, 166)
  assert.equal(inspectDocument(e).layers[1].settings['black.midtoneInput'], 1.2)
  act(e, {
    op: 'editAdjustment',
    kind: 'curves',
    id: curve,
    curves: {
      cmyk: [
        [0, 7],
        [255, 239],
      ],
    },
  })
  assert.equal(reopen(e).layers[2].adjustment.channels[4][1].output, 166)
  assert.throws(() => act(e, { op: 'adjustment', kind: 'levels', settings: { 'red.midtoneInput': 1.65 } }))
  assert.throws(() => act(e, { op: 'component', action: 'fill', id: curve, index: 3, value: 0 }))
  assert.throws(() => act(e, { op: 'component', action: 'fill', id: 1, index: 4, value: 0 }))
})
test('Threshold uses physical ink rounding and K. Component modes carry the right black plate', () => {
  const threshold = processTransform({ type: 'threshold', level: 60 }, { depth: 8 })
  const p = []
  threshold(p, 145 / 255, 80 / 255, 80 / 255, 152 / 255)
  assert.deepEqual(p, [1, 1, 1, 0])
  threshold(p, 145 / 255, 80 / 255, 80 / 255, 154 / 255)
  assert.deepEqual(p, [1, 1, 1, 1])
  for (const mode of [
    'hue',
    'color',
    'saturation',
    'luminosity',
    'darker color',
    'lighter color',
    'multiply',
  ]) {
    const out = processBlend(mode)([], 0.9, 0.9, 0.9, 0.5, 0.5, 0.5, 1, 0.1, 0.8)
    assert.equal(
      out[3],
      mode === 'multiply' ? 0.1 * 0.8 : ['lighter color', 'luminosity'].includes(mode) ? 0.8 : 0.1,
    )
  }
})
test('Painting a clipped blue component leaves R/G and linear HDR signed values intact', () => {
  for (const depth of [8, 16, 32]) {
    const d = createDocument(11, 7, '#006699', { depth })
    if (depth === 32)
      attachData(d.layers[0].canvas, {
        width: 11,
        height: 7,
        data: new Float32Array(Array.from({ length: 77 }, () => [-0.25, 2.7, 1, 1]).flat()),
      })
    const a = reopen(d)
    act(a, { op: 'select', kind: 'rectangle', x: 3, y: 1, width: 3, height: 2 })
    act(a, { op: 'component', id: 1, index: 2, action: 'fill', value: 64 })
    const b = reopen(a)
    assert.equal(plane(b, 2)[14], Math.fround((maxSample(depth) * 64) / 255))
    for (let i = 0; i < 2; i++) assert.deepEqual(plane(b, i), plane(a, i))
    if (depth === 32) assert.equal(nativeData(b.composite).data[0], -0.25)
    assert.equal(renderDocument(b).width, 11)
  }
})

test('CMYK mixer records carry a signed K input, can return to colour and never alter RGB interpretation', () => {
  const d = reopen(inkCard('CMYK', 16, true, 30, 32))
  const id = act(d, {
    op: 'adjustment',
    kind: 'channel mixer',
    settings: { 'yellow.black': -34, 'black.yellow': 75 },
  })
  const e = reopen(d)
  const source = inspectDocument(e).layers.find((l) => l.id === id).settings
  assert.equal(source['yellow.black'], -34)
  assert.equal(source['black.yellow'], 75)
  assert.equal(source['black.black'], 100)
  act(e, { op: 'editAdjustment', id, settings: { monochrome: true, 'gray.black': 66 } })
  const g = reopen(e)
  assert.equal(g.layers[1].adjustment.gray.black, 66)
  act(g, { op: 'editAdjustment', id, settings: { monochrome: false, 'black.cyan': -7 } })
  const h = reopen(g)
  assert.equal(h.layers[1].adjustment.black.cyan, -7)
  assert.equal(h.layers[1].adjustment.cyan.cyan, 100)
  const o = createDocument(6, 6, '#827538')
  act(o, { op: 'adjustment', kind: 'channel mixer', settings: { 'red.blue': -40 } })
  assert.equal(reopen(o).layers[1].adjustment.red.blue, -40)
  assert.throws(() => act(o, { op: 'adjustment', kind: 'channel mixer', settings: { 'black.cyan': 100 } }))
})
