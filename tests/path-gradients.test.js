import '../cli/engine.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyOperation as edit,
  createDocument as create,
  saveDocument as save,
  openDocument as open,
  renderDocument,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { maskCache } from '../core/shape-paint.js'
import { paintBounds } from '../core/fills.js'
import { gradientAxis } from '../core/gradient-grid.js'
import { pathBounds } from '../core/paths.js'
import { pathPaintBounds } from '../core/path-paint-bounds.js'

const gradient = {
  angle: -90,
  scale: 1.5,
  offsetX: 0.5,
  offsetY: 0.25,
  stops: [{ color: '#000000' }, { color: '#ffffff' }],
  method: 'classic',
  align: true,
}
const bytes = (d) =>
  renderDocument({ ...d, recompose: true })
    .getContext('2d')
    .getImageData(0, 0, d.width, d.height).data
const read = (d) => {
  const b = save(d)
  verifySaved(d, b)
  return open(b)
}
const sample = (a, d, x, y) => a[4 * (y * d.width + x)]

test('aligned shape gradients retain their ramp across 8.24 coordinate rounding', () => {
  const d = create(176, 128, '#000000')
  edit(d, { op: 'shape', kind: 'rectangle', x: 40, y: 48, width: 96, height: 32, gradient })
  for (const current of [d, read(d)]) {
    const l = current.layers.at(-1),
      shape = structuredClone(l.vectorMask.paths)
    const frame = paintBounds(l, current)
    assert.deepEqual(frame, { x: 40, y: 48, w: 96, h: 32 })
    assert.deepEqual(gradientAxis(l.vectorFill, frame, true), { ox: 136, oy: 48, vx: 0, vy: 48 })
    const a = bytes({ ...current, layers: [current.layers[0], { ...l, canvas: null }] })
    assert.ok(Math.abs(sample(a, d, 80, 72) - 128) <= 1)
    assert.deepEqual(l.vectorMask.paths, shape)
  }
})

test('paint grid preserves subpixels and never snaps the underlying path', () => {
  const d = create(320, 160)
  for (const [delta, left] of [
    [0.015, 12],
    [0.016, 11.96875],
    [0.49, 11.5],
  ]) {
    edit(d, { op: 'shape', kind: 'rectangle', x: 12 - delta, y: 11.25, width: 73, height: 48.5, gradient })
    const p = d.layers.at(-1).vectorMask.paths
    assert.equal(pathBounds(p).x, 12 - delta)
    assert.deepEqual(pathPaintBounds(p, d), { x: left, y: 11.25, w: 73, h: 48.5 })
    assert.equal(pathBounds(p).x, 12 - delta)
  }
  // Extrema between handles must be measured on the same grid.
  const arch = [
    { open: true, knots: [{ points: [10, 20, 10, 20, 10, 60] }, { points: [70, 60, 70, 20, 70, 20] }] },
  ]
  assert.deepEqual(pathPaintBounds(arch, d), { x: 10, y: 20, w: 60, h: 30 })
})
for (const depth of [8, 16, 32])
  for (const position of ['inside', 'center', 'outside']) {
    test(
      'rebuilds ' + position + ' gradient stroke with independent pixel mask at ' + depth + ' bits',
      () => {
        const orig = create(120, 72, '#111111', { depth })
        const id = edit(orig, {
          op: 'shape',
          kind: 'rectangle',
          x: 16,
          y: 16,
          width: 88,
          height: 40,
          color: '#000000',
          strokeGradient: { ...gradient, angle: 0, scale: 1, offsetX: 0, offsetY: 0 },
          strokeWidth: 6,
          position,
          strokeEnabled: true,
        })
        if (position === 'outside') {
          const shape = orig.layers[1]
          shape.mask = { fromVectorData: true, ...maskCache(orig, shape) }
        }
        edit(orig, { op: 'mask', id, x: 0, y: 0, width: 80, height: 72 })
        const d = read(orig),
          l = d.layers[1]
        assert.equal((position === 'outside' ? l.realMask : l.mask).canvas.width, 80)
        const cached = bytes(d)
        const y = position === 'outside' ? 13 : position === 'center' ? 15 : 18
        for (const change of [{ forceVector: true }, { canvas: null }]) {
          const live = bytes({ ...d, layers: [d.layers[0], { ...l, ...change }] })
          assert.ok(sample(live, d, 60, y) > 95)
          assert.equal(sample(live, d, 94, y), 17)
          assert.equal(sample(live, d, 60, 34), 0)
          let max = 0
          for (let i = 0; i < live.length; i++) max = Math.max(max, Math.abs(live[i] - cached[i]))
          assert.ok(max <= 2, 'peak ' + max)
        }
      },
    )
  }

test('a rebuilt translucent outline retains holes and external antialiasing', () => {
  const orig = create(96, 80, '#000000')
  edit(orig, {
    op: 'shape',
    kind: 'ellipse',
    x: 20.25,
    y: 18.5,
    width: 55,
    height: 39,
    color: '#ffffff',
    strokeColor: '#ffffff',
    strokeEnabled: true,
    strokeWidth: 6,
    position: 'outside',
    fillEnabled: false,
    strokeOpacity: 0.5,
  })
  const d = read(orig)
  const reference = bytes(d)
  const rebuilt = bytes({ ...d, layers: [d.layers[0], { ...d.layers[1], canvas: null }] })
  let partial = 0,
    max = 0
  for (let i = 0; i < rebuilt.length; i += 4) {
    max = Math.max(max, Math.abs(reference[i] - rebuilt[i]))
    if (rebuilt[i] > 4 && rebuilt[i] < 123) partial++
  }
  assert.ok(partial > 90)
  assert.equal(sample(rebuilt, d, 46, 35), 0)
  assert.ok(Math.abs(sample(rebuilt, d, 47, 15) - 128) <= 1)
  assert.ok(max <= 2, 'peak ' + max)
})

test('paint bounds follow the drawing direction even when two paths trace the same curve', () => {
  const knots = [
    { points: [0, 0, 0, 0, 10, -341 / 32] },
    { points: [21, -452 / 32, 31, -36 / 32, 31, -36 / 32] },
  ]
  const reversed = knots
    .slice()
    .reverse()
    .map(({ points: p }) => ({
      points: [...p.slice(4), ...p.slice(2, 4), ...p.slice(0, 2)],
    }))
  assert.equal(pathPaintBounds([{ knots }]).y, -304 / 32)
  assert.equal(pathPaintBounds([{ knots: reversed }]).y, -305 / 32)
  assert.ok(Math.abs(pathBounds([{ knots }]).y - pathBounds([{ knots: reversed }]).y) < 1e-10)
})

test('control boxes after subdivision match the vector path bounds returned by Photoshop', () => {
  // Fixed coordinates in 1/32 px. Include folds with two Y roots, a
  // monotone curve with an exterior handle and a multi-segment path.
  const cases = [
    [
      [
        [743, 20, 743, 20, 1167, 697],
        [946, 234, 7, 498, 7, 498],
      ],
      [7, 20, 948, 498],
    ],
    [
      [
        [326, 81, 326, 81, -679, 796],
        [1182, -471, 402, 223, 402, 223],
      ],
      [20, 7, 599, 307],
    ],
    [
      [
        [189, 12, 189, 12, 47, 549],
        [-492, 491, 1575, 513, 1575, 513],
      ],
      [19, 12, 1575, 517],
    ],
    [
      [
        [-157, 995, 815, 582, 505, 1744],
        [1662, -604, 879, 220, 1916, 2021],
        [784, -354, 56, 78, 181, -288],
      ],
      [10, 11, 1297, 911],
    ],
  ]
  for (const [coords, expected] of cases) {
    const knots = coords.map((p) => ({ points: p.map((v) => v / 32) }))
    const before = structuredClone(knots)
    const { x, y, w, h } = pathPaintBounds([{ knots }], { width: 944, height: 652 })
    assert.deepEqual(
      [x, y, x + w, y + h].map((v) => v * 32),
      expected,
    )
    assert.deepEqual(knots, before)
  }
})
