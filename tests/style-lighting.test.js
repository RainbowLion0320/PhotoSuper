import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import { applyOperation as edit, createDocument as create, saveDocument as save } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { renderTile } from '../core/compositor.js'
import { glowFade, stylePaintInfo } from '../core/style-paint.js'
import { strokeCoverage } from '../core/style-distance.js'
import { contourPresets } from '../core/style-contour.js'
import { gradientSamples } from '../core/fills.js'
const native = (d, b) => renderTile(d, b, d.layers, null, true)
const point = (d, x, y) => Array.from(native(d, { x, y, w: 1, h: 1 }), (v) => v * 255)
function close(v, target, err = 0.02) {
  assert.ok(Math.abs(v - target) <= err, v + ' expected ' + target)
}
const duo = (a = 1, b = 1) => ({
  stops: [
    { color: '#ff0000', opacity: a },
    { color: '#0000ff', opacity: b },
  ],
  smoothness: 0,
})
const tri = () => ({
  stops: [{ color: '#ff0000' }, { color: '#00ff00', offset: 0.5 }, { color: '#0000ff' }],
  smoothness: 0,
})
function fixture(kind, fields, depth = 32) {
  const d = create(221, 187, '#000000', { depth })
  const id = edit(d, { op: 'rect', x: 46, y: 40, width: 128, height: 107, color: '#000000' })
  edit(d, { op: 'effect', id, kind, opacity: 1, blendMode: 'normal', size: 19, ...fields })
  return { d, id }
}
test('the far gradient color fills an inner glow and reversing the contour changes the center', () => {
  const { d, id } = fixture('innerGlow', { gradient: duo() })
  const pixel = point(d, 112, 89)
  close(pixel[0], 0.4648)
  close(pixel[2], 254.531)
  edit(d, { op: 'effect', kind: 'innerGlow', id, contour: contourPresets['反向'] })
  close(point(d, 112, 89)[0], 254.469)
  const p = verifySaved(d, save(d, { psb: true }))
  close(point(p, 112, 89)[0], 254.469)
  edit(p, { op: 'effect', kind: 'innerGlow', id, size: 27 })
  assert.equal(verifySaved(p, save(p)).layers.at(-1).effects.innerGlow.size.value, 27)
})
test('outer glow caps a colored endpoint, keeps a narrow fade, and stops outside the blur', () => {
  const { d } = fixture('outerGlow', { gradient: duo(), size: 33, range: 0.05 })
  const total = (x) =>
    point(d, x, 90)
      .slice(0, 3)
      .reduce((t, x) => t + x, 0)
  close(total(45 - 20), 152.19, 0.03)
  close(total(45 - 31), 1.92)
  close(total(45 - 32), 0)
  const { d: fade } = fixture('outerGlow', { gradient: duo(1, 0), size: 33, range: 0.05 })
  const p = point(fade, 45 - 20, 90)
  close(p[0] + p[2], 255)
})
test('native anti-alias offsets and precise ramps are directional', () => {
  const { d } = fixture('innerGlow', { color: '#ffffff', size: 3, antialiased: true })
  close(point(d, 100, 40)[0], 132.074)
  close(point(d, 100, 146)[0], 216.512)
  const { d: precise } = fixture('innerGlow', { color: '#ffffff', size: 45, technique: 'precise' })
  close(point(precise, 100, 40)[0], 248.484)
  close(point(precise, 100, 84)[0], 5.719)
})
test('a multistop glow recomputes its smoothing footprint after resize without touching the source', () => {
  const { d, id } = fixture('innerGlow', { gradient: tri(), size: 19 })
  const before = point(d, 100, 90)
  close(before[1], (103.5 * 255) / 2048)
  edit(d, { op: 'effect', kind: 'innerGlow', id, size: 31 })
  const next = point(d, 100, 90)
  close(next[1], (63.5 * 255) / 2048)
  assert.ok(before[1] > next[1])
  edit(d, { op: 'effect', kind: 'innerGlow', id, size: 19 })
  assert.deepEqual(point(d, 100, 90), before)
})
test('linear HDR descriptor gradients do not reuse the regular fill transfer cache', () => {
  const d = { depth: 32, mode: 'RGB' }
  const gradient = {
    type: 'solid',
    colorStops: [
      { location: 0, color: { r: 0, g: 0, b: 0 } },
      { location: 1, color: { r: 255, g: 255, b: 255 } },
    ],
    smoothness: 0,
  }
  const fill = { gradient }
  const unit = gradientSamples(fill, d)[8192]
  close(unit, Math.pow(0.5, 1 / 2.2), 0.0001)
  close(gradientSamples(fill, d, true)[8192], 0.5, 0.0001)
  assert.equal(gradientSamples(fill, d)[8192], unit)
})
test('frame propagation quantizes long, diagonal, transparent and centered edges', () => {
  const w = 530,
    h = 5,
    a = new Float32Array(w * h)
  for (let y = 0; y < h; y++) a.fill(1, y * w + 265, (y + 1) * w)
  for (const [size, tail] of [
    [1, 0],
    [6, 1],
    [44, 6],
    [125, 6],
    [200, 123],
    [240, 199],
  ]) {
    const out = strokeCoverage(a, w, h, size)
    const inside = strokeCoverage(a, w, h, -size)
    close(255 * out[265 - size - 1], tail)
    close(255 * (1 - inside[265 + size]), tail)
    assert.equal(out[265 - size], 1)
  }
  close(255 * strokeCoverage(a, w, h, 21.5, true)[265 - 22], 131)
  const soft = new Float32Array(300).fill(1, 150)
  soft[149] = 97 / 255
  close(255 * (1 - strokeCoverage(soft, 300, 1, -60.5, true)[149 + 61]), 52)
  const corner = new Float32Array(100)
  corner[0] = 1
  const frame = strokeCoverage(corner, 10, 10, 7)
  close(255 * frame[4 * 10 + 6], Math.ceil((255 * (65280 - 2 * 11539 - 2 * 18246)) / 8160))
})
for (const depth of [8, 16, 32])
  test('tiled glow and centered frame are seam-free at ' + depth + ' bits', () => {
    const { d, id } = fixture(
      'outerGlow',
      { gradient: tri(), range: 0.38, antialiased: true, size: 35, contour: contourPresets['圆弧'] },
      depth,
    )
    edit(d, {
      op: 'effect',
      kind: 'innerGlow',
      id,
      technique: 'precise',
      gradient: duo(0.13, 0.85),
      size: 33,
      spread: 38,
      antialiased: true,
    })
    edit(d, { op: 'effect', kind: 'stroke', id, color: '#39c45b', position: 'center', size: 13 })
    const full = native(d, { x: 0, y: 0, w: d.width, h: d.height })
    for (const [x, y, w, h] of [
      [29, 31, 33, 19],
      [146, 114, 58, 47],
      [37, 89, 16, 19],
      [115, 10, 10, 77],
    ]) {
      const part = native(d, { x, y, w, h })
      for (let j = 0; j < h; j++) {
        const start = ((y + j) * d.width + x) * 4
        assert.deepEqual(part.slice(j * w * 4, (j + 1) * w * 4), full.slice(start, start + w * 4))
      }
    }
  })

for (const [kind, psb] of [
  ['innerGlow', true],
  ['outerGlow', false],
]) {
  test(kind + ' opacity presets preserve a custom color ramp and can be reversed after reopening', () => {
    const opacityStops = [
      { offset: 0, opacity: 0.52 },
      { offset: 0.5, opacity: 0.31, midpoint: 0.38 },
      { offset: 1, opacity: 0.84 },
    ]
    const { d, id } = fixture(
      kind,
      { gradient: { ...tri(), opacityStops }, method: 'perceptual', enabled: false },
      8,
    )
    const op = { op: 'effect', kind, id }
    const fx = (d) => d.layers.at(-1).effects[kind]
    let working = verifySaved(d, save(d, { psb }))
    const original = fx(working)
    const stops = stylePaintInfo(original, kind).gradient.opacityStops
    assert.equal(glowFade(original.gradient), 'custom')
    for (const fade of ['out', 'in', 'opaque']) {
      edit(working, { ...op, fade, enabled: true })
      working = verifySaved(working, save(working, { psb }))
      const value = fx(working)
      assert.equal(glowFade(value.gradient), fade)
      assert.equal(value.interpolationMethod, 'perceptual')
      assert.deepEqual(value.gradient.colorStops, original.gradient.colorStops)
      assert.deepEqual(
        value.gradient.opacityStops.map((v) => v.opacity),
        [+(fade !== 'in'), +(fade !== 'out')],
      )
      assert.equal(value.enabled, true)
    }
    edit(working, { ...op, gradient: { opacityStops: stops } })
    const restored = fx(verifySaved(working, save(working, { psb })))
    assert.deepEqual(restored.gradient, original.gradient)
    assert.equal(original.enabled, false)
    assert.equal(
      glowFade({
        ...original.gradient,
        opacityStops: [
          { location: 0, opacity: 1 },
          { location: 1, opacity: 0, midpoint: 0.72 },
        ],
      }),
      'custom',
    )
  })
}
test('ambiguous glow opacity instructions and unrelated effects do not change the stack', () => {
  const kind = 'innerGlow'
  const { d, id } = fixture(kind, { gradient: tri() })
  const before = save(d)
  for (const fields of [
    { fade: 'custom' },
    { kind: 'gradientOverlay' },
    { kind: 'stroke' },
    { color: '#ffaa66' },
    { gradient: { type: 'noise' } },
    { gradient: { stops: {} } },
    { gradient: duo(0.2, 0.5) },
    {
      gradient: {
        opacityStops: [
          { offset: 0, opacity: 0.5 },
          { offset: 1, opacity: 1 },
        ],
      },
    },
  ]) {
    assert.throws(() => edit(d, { op: 'effect', id, kind, fade: 'out', ...fields }))
    assert.deepEqual(save(d), before)
  }
  edit(d, { op: 'effect', id, kind, gradient: { noise: { randomSeed: 682 } } })
  assert.throws(() => edit(d, { op: 'effect', id, kind, fade: 'in' }), /杂色/)
  edit(d, { op: 'effect', id, kind, gradient: tri(), fade: 'out' })
  assert.equal(glowFade(d.layers.at(-1).effects[kind].gradient), 'out')
})
test('native effect opacity uses byte precision in the compositor but retains the descriptor percentage', () => {
  for (const depth of [8, 16, 32]) {
    const d = create(9, 9, '#000000', { depth })
    const id = edit(d, { op: 'rect', x: 1, y: 1, width: 7, height: 7, color: '#000000' })
    for (const opacity of [0.5, 0.62, 0.73, 0.001, 0.999]) {
      edit(d, { op: 'effect', kind: 'solidFill', id, color: '#ffffff', opacity, blendMode: 'normal' })
      const p = verifySaved(d, save(d))
      close(p.layers.at(-1).effects.solidFill[0].opacity, opacity, 1e-6)
      close(point(p, 4, 4)[0], Math.round(opacity * 255))
    }
  }
})
