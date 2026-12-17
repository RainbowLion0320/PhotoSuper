import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument as create,
  applyOperation as act,
  openDocument as open,
  saveDocument as save,
  inspectDocument as inspect,
  snapshot,
} from '../core/document.js'
import { photoPresets, photoGroups, matchPhotoPreset } from '../core/photo-preset.js'
import { sampleColors } from '../core/measurements.js'
import { verifySaved } from '../core/audit.js'
import { describeOperation } from '../cli/operation-guide.js'
import { validate } from '../cli/schema.js'
const kind = 'photo filter'
const photo = { op: 'adjustment', kind }
const neutral = { method: 'neutralize', x: 3, y: 2, radius: 2 }
const sample = { ...neutral, method: 'sample' }
const warm = '#c3b198'
const base = () => create(12, 9, warm)
const point = (d) => sampleColors(d, [{ x: 2, y: 3 }])[0]
const settings = (d) => inspect(d).layers.find((l) => l.adjustment === kind).settings

test('all Photo Filter presets are discoverable, replayable and stored as native Lab colors in PSD/PSB', () => {
  const named = photoGroups.flatMap(([, a]) => a)
  assert.equal(new Set(named).size, 19)
  assert.deepEqual(named, Object.keys(photoPresets))
  const description = describeOperation('adjustment', { kind })
  assert.deepEqual(Object.keys(description.settings.preset.choices), named)
  assert.ok(description.automatic.includes('neutralize'))
  for (const [i, preset] of named.entries()) {
    const color = photoPresets[preset][1]
    const d = base()
    const row = { ...photo, settings: { preset, density: 0.66, preserveLuminosity: false } }
    validate('apply', { input: 'doc.psd', ops: [row] })
    const id = act(d, row)
    assert.equal(settings(d).color, color)
    assert.equal(matchPhotoPreset(color), preset)
    const b = save(d, { psb: !!(i % 2) })
    verifySaved(d, b)
    const r = open(b)
    assert.deepEqual(settings(r), { color, density: 0.66, preserveLuminosity: false })
    assert.equal(r.layers[1].adjustmentOrigin.bodies.phfl[3], 7)
    act(d, { op: 'editAdjustment', id, kind, settings: { preset: 'warm85' } })
    assert.equal(settings(d).density, 0.66)
  }
})
test('neutral target sampling respects reference scope, history snapshots and crop boundaries', () => {
  const doc = base()
  const d = snapshot(doc)
  const id = act(d, { ...photo, auto: neutral })
  assert.equal(doc.layers.length, 1)
  assert.equal(point(doc).hex, warm)
  assert.deepEqual(settings(d), { color: '#1dadff', density: 0.47, preserveLuminosity: true })
  assert.equal(point(d).hex, '#b4b4b4')
  act(d, { op: 'adjustment', kind: 'invert' })
  act(d, { op: 'editAdjustment', id, kind, auto: { ...sample, x: 0, y: 0, radius: 50 } })
  assert.deepEqual(settings(d), { color: warm, density: 0.47, preserveLuminosity: true })
  act(d, { op: 'editAdjustment', id, kind, auto: neutral })
  const b = save(d)
  verifySaved(d, b)
  assert.equal(settings(open(b)).color, '#1dadff')
})
test('neutralizing a moderate color cast works in different spaces and never flattens the layer', () => {
  for (const [mode, depth, profile] of [
    ['RGB', 8],
    ['RGB', 16, 'adobe-rgb'],
    ['RGB', 16, 'display-p3'],
    ['RGB', 16, 'rec709'],
    ['RGB', 16, 'prophoto-rgb'],
    ['RGB', 32],
    ['Lab', 8],
    ['Lab', 16],
    ['CMYK', 8],
    ['CMYK', 16],
  ]) {
    const d = create(10, 7, '#c0b9a1', { mode, depth })
    if (profile) act(d, { op: 'colorProfile', action: 'assign', profile })
    act(d, { ...photo, auto: neutral })
    const b = save(d)
    verifySaved(d, b)
    const r = open(b)
    assert.equal(r.layers[1].adjustment.type, kind)
    const { rgb } = point(r)
    assert.ok(Math.max(...rgb) - Math.min(...rgb) <= 2, mode + depth + ' ' + rgb)
  }
})
test('invalid reference colors and conflicting controls refuse the edit before changing the document', () => {
  for (const spec of [
    { settings: { preset: 'constructor' } },
    { settings: { preset: 'red', color: '#fcab59' } },
    { auto: { ...sample, x: 12 } },
    { auto: { ...sample, hue: 28 } },
    { auto: { ...neutral, radius: -1 } },
    { auto: neutral, settings: { density: 0.5 } },
    { kind: 'levels', auto: neutral },
  ]) {
    const d = base()
    assert.throws(() => act(d, { ...photo, ...spec }))
    assert.equal(d.layers.length, 1)
  }
  for (const [color, reason] of [
    ['#ff0000', /饱和/],
    ['#000000', /太暗/],
    ['#bbbbbb', /中性/],
    [null, /透明/],
  ]) {
    const d = create(12, 9, color)
    assert.throws(() => act(d, { ...photo, auto: neutral }), reason)
    assert.equal(d.layers.length, 1)
  }
})
