import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument,
  applyOperation as act,
  saveDocument,
  locate,
  inspectDocument,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { renderTile } from '../core/compositor.js'
import { readDescriptor } from '../core/descriptor-bytes.js'
import { view } from '../core/resources.js'
import { contourFunction, contourPresets } from '../core/style-contour.js'
import { operations } from '../cli/schema.js'

const round = (d) => verifySaved(d, saveDocument(d))
const tile = (d, x = 0, w = d.width) => renderTile(d, { x, y: 0, w, h: d.height })
function fixture() {
  const d = createDocument(96, 96, '#36568a')
  const id = act(d, { op: 'rect', x: 19, y: 20, width: 51, height: 55, color: '#f38a65' })
  act(d, {
    op: 'pattern',
    action: 'define',
    name: 'surface',
    selection: { x: 10, y: 10, width: 20, height: 20 },
  })
  const contour = contourPresets['锥形'],
    patternId = d.patterns[0].id
  const gradient = {
    name: '青红',
    stops: [{ color: '#112233' }, { color: '#00ccaa', offset: 0.35, opacity: 0.765 }, { color: '#ba0088' }],
  }
  const edits = [
    {
      kind: 'bevel',
      bevelStyle: 'pillow emboss',
      technique: 'chisel soft',
      soften: 1.5,
      strength: 1.8,
      highlightBlendMode: 'soft light',
      shadowBlendMode: 'color burn',
      highlightColor: '#ff0000',
      shadowColor: '#003333',
      highlightOpacity: 0.33451,
      shadowOpacity: 0.84312,
      altitude: 45,
      contour,
      shapeContour: contourPresets['双环'],
      antialiased: true,
      textureDepth: -2.5,
      textureInvert: true,
      patternId,
      scale: 2.134,
      align: false,
      phaseX: 8.75,
      phaseY: 2.25,
      range: 0.7,
    },
    {
      kind: 'stroke',
      gradient,
      position: 'outside',
      size: 15,
      style: 'shapeburst',
      method: 'linear',
      dither: true,
      align: false,
      scale: 1.2,
      overprint: true,
    },
    {
      kind: 'stroke',
      index: 1,
      patternId,
      scale: 0.85,
      angle: 45.25,
      align: false,
      phaseX: 1.25,
      phaseY: 2.125,
    },
    {
      kind: 'innerGlow',
      source: 'center',
      technique: 'precise',
      noise: 0.2345,
      jitter: 0.05,
      gradient,
      method: 'perceptual',
      contour,
    },
    { kind: 'outerGlow', gradient, method: 'classic', contour, range: 0.35 },
    {
      kind: 'gradientOverlay',
      gradient,
      style: 'diamond',
      angle: 62,
      scale: 2.5555,
      reverse: true,
      dither: true,
      offsetX: 0.75,
      offsetY: -0.215,
    },
    { kind: 'satin', invert: false, contour },
  ]

  return { d, id, edits: edits.map((e) => ({ op: 'effect', id, ...e })) }
}
test('separate bevel contours, pattern depth, shadow/highlight, stroke fills, stop alpha and glow survive PSD and PSB', () => {
  const { d, id, edits } = fixture()
  for (const op of operations.parse(edits)) act(d, op)
  const out = round(d)
  const l = locate(out, id).l
  const descriptor = readDescriptor(l.styleOrigin.body, 4).at('ebbl').child
  assert.equal(descriptor.at('InvT').payload[0], 1)
  assert.equal(view(descriptor.at('textureDepth').payload).getFloat64(4), -250)
  assert.equal(l.effects.stroke[0].gradient.style, 'shapeburst')
  assert.equal(l.effects.stroke[1].pattern.angle, 45.25)
  assert.equal(l.effects.stroke[1].pattern.linked, false)
  assert.equal(l.effects.bevel.contour.curve.length, 3)
  assert.equal(l.effects.bevel.shapeContour.curve.length, 5)
  act(out, { op: 'effect', kind: 'bevel', id, textureDepth: 0.815, textureInvert: false })
  act(out, { op: 'effect', kind: 'stroke', id, index: 0, from: '#0a0a0a', scale: 0.65 })
  act(out, { op: 'effect', kind: 'gradientOverlay', id, offsetX: 0.7 })
  const after = round(out)
  const info = inspectDocument(after).layers.find((l) => l.id === id).effects
  const stroke = info.find((e) => e.kind === 'stroke' && !e.index)
  assert.equal(stroke.style, 'shapeburst')
  assert.equal(stroke.from, '#0a0a0a')
  assert.equal(stroke.gradient.opacityStops[1].opacity, 0.765)
  assert.equal(stroke.scale, 0.65)
  const b = info.find((e) => e.kind === 'bevel')
  assert.equal(b.textureDepth, 0.815)
  assert.equal(b.textureInvert, false)
  assert.equal(b.shadowBlendMode, 'color burn')
  assert.ok(Math.abs(b.highlightOpacity - 0.33451) < 1e-12)
  assert.equal(info.find((e) => e.kind === 'gradientOverlay').offsetY, -0.215)
  d.psb = true
  assert.equal(round(d).psb, true)
})
test('contour corners bound spline continuity, and reveal shape changes on live strokes', () => {
  const line = contourFunction(contourPresets['直线'])
  const corner = contourFunction(contourPresets['锥形'])
  const curve = contourFunction({
    curve: [
      { x: 0, y: 0 },
      { x: 128, y: 255 },
      { x: 255, y: 0 },
    ],
  })
  assert.equal(line(0.32), 0.32)
  assert.ok(Math.abs(corner(64 / 255) - 0.5) < 1e-5)
  assert.ok(curve(64 / 255) > 0.66)
  assert.equal(curve(0), 0)
  const { d, id } = fixture()
  act(d, { op: 'effect', kind: 'stroke', id, from: '#000000', to: '#ffffff', size: 8, style: 'shapeburst' })
  const a = tile(d)
  const value = (t, x, y) => t[4 * (x + d.width * y)]
  // Photoshop 27.4 raw channel values for this 8px frame. Reversing
  // the ramp before band averaging gives asymmetric endpoints.
  assert.deepEqual(
    Array.from({ length: 8 }, (_, i) => Math.round(value(a, 11 + i, 38) * 255)),
    [29, 57, 86, 114, 142, 171, 199, 227],
  )
  assert.equal(value(a, 13, 38), value(a, 42, 14))
  act(d, { op: 'effect', kind: 'stroke', id, reverse: true })
  const reversed = tile(d)
  assert.deepEqual(
    Array.from({ length: 8 }, (_, i) => Math.round(value(reversed, 11 + i, 38) * 255)),
    [226, 198, 169, 141, 113, 84, 56, 28],
  )
  act(d, { op: 'effect', kind: 'stroke', id, color: '#1684ff' })
  const e = locate(round(d), id).l.effects.stroke[0]
  assert.equal(e.fillType, 'color')
  assert.ok(!e.gradient && !e.pattern)
})
test('complex effects are stable across tile edges and after reopening', () => {
  const { d, id, edits } = fixture()
  for (const op of edits) act(d, op)
  const reference = tile(d)
  const fragment = tile(d, 33, 35)
  const copy = tile(round(d))
  let max = 0,
    rounding = 0
  for (let y = 0, j = 0; y < d.height; y++)
    for (let x = 33 * 4; x < 68 * 4; x++, j++) {
      const v = reference[4 * y * d.width + x]
      max = Math.max(max, Math.abs(v - fragment[j]))
      rounding = Math.max(rounding, Math.abs(v - copy[4 * y * d.width + x]))
    }
  assert.ok(max < 1e-5, 'tile max ' + max)
  assert.ok(rounding < 0.004, 'saved max ' + rounding)
  for (const bevelStyle of ['inner bevel', 'outer bevel', 'emboss', 'pillow emboss', 'stroke emboss']) {
    act(d, { op: 'effect', id, kind: 'bevel', bevelStyle })
    assert(tile(d).every(Number.isFinite), bevelStyle)
  }
})
test('glow, stroke and bevel refuse inconsistent fields before changing the source', () => {
  const { d, id } = fixture()
  const before = d.layers
  for (const [kind, properties] of [
    ['dropShadow', { range: 0.2 }],
    ['innerGlow', { technique: 'smooth' }],
    ['outerGlow', { source: 'center' }],
    ['stroke', { reverse: true, color: '#ff3344' }],
    ['gradientOverlay', { style: 'shapeburst' }],
    [
      'satin',
      {
        contour: {
          curve: [
            { x: 0, y: 0 },
            { x: 0, y: 255 },
          ],
        },
      },
    ],
    ['bevel', { patternId: 'missing', useTexture: true }],
    ['bevel', { shadowOpacity: 3 }],
    ['innerGlow', { gradient: { angle: 10 } }],
    ['patternOverlay', { gradient: { stops: [] } }],
  ])
    assert.throws(() => act(d, { op: 'effect', id, kind, ...properties }), undefined, kind)
  assert.equal(d.layers, before)
})
