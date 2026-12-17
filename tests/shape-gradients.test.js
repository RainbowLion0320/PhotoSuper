import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createDocument as create,
  applyOperation as edit,
  openDocument as open,
  saveDocument as save,
} from '../core/document.js'
import { vectorDifference } from '../core/vector-audit.js'
import { shapeInfo } from '../core/shape-edit.js'
import { gradientTable } from '../core/fills.js'
import { writeGRD, readGradientLibrary, resolveGradient } from '../core/gradient-library.js'
import { verifySaved } from '../core/audit.js'
import { sampleStop } from '../core/stop-color.js'
import { scanPSD } from '../core/preserve.js'

const rect = { op: 'shape', kind: 'rectangle', x: 9, y: 7, width: 86, height: 38 }
const swatches = [
  { c: 100, m: 100, y: 100, k: 70.3 },
  { c: 100, m: 100, y: 100, k: 94.76 },
  { c: 0, m: 0, y: 0, k: 100 },
  { c: 0, m: 0, y: 0, k: 0 },
]
const grad = { stops: swatches.map((color) => ({ color })), method: 'classic', angle: 0 }
const reopen = (d) => verifySaved(d, save(d))
test('native pins, display metamerism and GRD do not lose the black channel on a midpoint edit', () => {
  const d = create(120, 66, null, { mode: 'CMYK', depth: 16 })
  const id = edit(d, {
    ...rect,
    gradient: grad,
    strokeGradient: { ...grad, method: 'smooth' },
    strokeWidth: 4,
  })
  const e = reopen(d)
  const l = e.layers.at(-1),
    v = shapeInfo(e, l)
  for (const g of [v.gradient, v.strokeGradient]) {
    assert.deepEqual(
      g.stops.map((s) => s.nativeColor),
      swatches,
    )
    const lib = readGradientLibrary(writeGRD([g]))
    assert.deepEqual(
      lib.presets[0].stops.map((s) => s.nativeColor),
      swatches,
    )
  }
  const stops = v.gradient.stops
  stops[1].offset = 0.25
  stops[2].midpoint = 0.78
  const force = resolveGradient({ stops: [{ ...stops[1], type: 'foreground' }] }, '#e48a5a')
  assert.ok(!force.stops[0].nativeColor)
  edit(e, { op: 'editShape', id, gradient: { stops }, strokePatternId: undefined })
  const f = reopen(e),
    next = f.layers.at(-1),
    info = shapeInfo(f, next)
  assert.deepEqual(
    info.gradient.stops.map((s) => s.nativeColor),
    swatches,
  )
  assert.equal(info.gradient.stops[1].offset, 0.25)
  assert.equal(info.gradient.stops[2].midpoint, 0.78)
  assert.deepEqual(info.strokeGradient, v.strokeGradient)
  const lut = gradientTable(next.vectorFill, 'classic', f)
  const last = sampleStop(f, lut, 4096 * 4)
  assert.deepEqual(last.nativeColor, swatches[3])
  const wrong = open(save(f)).layers.at(-1)
  // Even fully clipped swatches are different native inks.
  wrong.vectorFill.colorStops[1].color.k += 0.01
  assert.match(vectorDifference(f, next, wrong), /colorStops.1/)
})
test('Lab stop component bounds and selection of a point in a native ramp', () => {
  const d = create(128, 16, null, { mode: 'Lab', depth: 16 })
  const first = { l: 72, a: -85, b: 101 },
    last = { l: 30, a: 97, b: -61 }
  const id = edit(d, { op: 'gradientLayer', color: first, end: last })
  const layer = d.layers.at(-1)
  const lut = gradientTable(layer.vectorFill, 'classic', d)
  const added = sampleStop(d, lut, 2048 * 4)
  assert.deepEqual(added.nativeColor, { l: 51, a: 6, b: 20 })
  const raw = shapeInfo(d, layer).gradient.stops
  edit(d, { op: 'gradientLayer', id, gradient: { stops: [raw[0], { ...added, offset: 0.5 }, raw[1]] } })
  const f = reopen(d)
  assert.deepEqual(shapeInfo(f, f.layers.at(-1)).gradient.stops[1].nativeColor, added.nativeColor)
  for (const value of [swatches[0], { ...first, a: 127.1 }, { ...first, b: null }, { l: 10 }, null]) {
    assert.throws(() => edit(d, { op: 'gradientLayer', id, gradient: { stops: [raw[0], { color: value }] } }))
  }
})
test('RGB descriptors remain RGB when adjusting geometry or moving a native pin', () => {
  const d = create(96, 56, null, { mode: 'CMYK', depth: 8 })
  const id = edit(d, { ...rect, gradient: { stops: [{ color: '#4ad356' }, { color: swatches[2] }] } })
  const e = reopen(d),
    l = e.layers.at(-1)
  l.vectorFill.colorStops[0].color.g += 0.005
  const g = shapeInfo(e, l).gradient
  assert.equal(g.stops[0].color, '#4ad356')
  g.stops[1].offset = 0.9
  edit(e, { op: 'editShape', id, gradient: g })
  assert.equal(e.layers.at(-1).vectorFill.colorStops[0].color.g, 211.005)
  assert.deepEqual(shapeInfo(e, e.layers.at(-1)).gradient.stops[1].nativeColor, swatches[2])
})
test('a fixed patterned outline stays on the canvas while a linked vector follows its own fxrp', () => {
  const d = create(128, 72, '#000000')
  edit(d, { op: 'rect', x: 0, y: 0, width: 1, height: 1, color: '#ffffff' })
  edit(d, { op: 'pattern', action: 'define', selection: { x: 0, y: 0, width: 2, height: 2 }, name: 'Origin' })
  const id = edit(d, {
    ...rect,
    patternId: '@last',
    strokePatternId: '@last',
    strokeWidth: 4,
    strokePatternLinked: false,
    strokePatternAngle: 90,
    strokePatternX: 1,
    strokePatternY: -2,
  })
  const before = save(d),
    e = open(before),
    l = e.layers.at(-1)
  assert.deepEqual(l.referencePoint, { x: 9, y: 7 })
  edit(e, { op: 'move', id, x: l.left + 7, y: l.top + 8 })
  const after = save(e)
  const record = (b, k) => {
    const tag = scanPSD(b)
      .records.find((r) => r.id === id)
      .blocks.find((t) => t.key === k)
    return b.slice(tag.start, tag.end)
  }
  for (const k of ['vscg', 'vstk']) assert.deepEqual(record(before, k), record(after, k))
  const f = reopen(e),
    m = f.layers.at(-1),
    v = shapeInfo(f, m)
  assert.deepEqual(m.referencePoint, { x: 16, y: 15 })
  assert.equal(v.patternLinked, true)
  assert.equal(v.strokePatternLinked, false)
  assert.equal(v.strokePatternX, 1)
  assert.equal(v.strokePatternY, -2)
  edit(f, { op: 'editShape', id, strokePatternScale: 1.24, strokePatternLinked: true, x: 20, y: 16 })
  const g = reopen(f),
    n = g.layers.at(-1)
  assert.equal(n.vectorStroke.content.scale, 1.24)
  assert.equal(n.vectorStroke.content.align, true)
  assert.deepEqual(n.referencePoint, { x: 20, y: 16 })
  assert.throws(
    () => edit(f, { op: 'editShape', id, strokeColor: '#335577', strokePatternAngle: 10 }),
    /一种/,
  )
})
