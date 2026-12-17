import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chartDoc } from './lut-fixture.js'
import {
  createDocument,
  applyOperation as act,
  openDocument,
  saveDocument,
  renderDocument,
} from '../core/document.js'
import { verifySaved, structureDifferences } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import {
  readTonePreset,
  presetInputs,
  tonePreset,
  writeTonePreset,
  applyTonePreset,
} from '../core/tone-preset.js'
import { editedAdjustment, readSettings } from '../core/adjustment-edit.js'
import { dominantColors, sampleHue } from '../core/hue-analysis.js'
import {
  hueZones,
  hueSpan,
  moveRangePoint,
  angleDelta,
  rangeWeight,
  defaultRange,
  targetRange,
  hueCenter,
  rangeSettings,
  nearestRange,
  settingsRange,
} from '../core/hue-range.js'
import { makeDominant } from '../app/background-save.js'
const kind = 'hue/saturation'
const hsl = (settings = {}) => ({ op: 'adjustment', kind, settings })
const top = (d) => d.layers.at(-1)
const read = (d) => verifySaved(d, saveDocument(d))
function layerBlock(b, key) {
  return scanPSD(b)
    .records.at(-1)
    .blocks.find((t) => t.key === key)
}
const hueAction = {
  ...rangeSettings('reds', [318, 347, 23, 54]),
  'reds.hue': -38,
  'reds.saturation': 71,
  'colorization.hue': 271,
}
test('circular domains keep inner and outer handles ordered through zero and repeated nudges', () => {
  let points = defaultRange(0)
  assert.deepEqual(hueSpan(points), [315, 345, 375, 405])
  const row = editedAdjustment(null, hsl(), 'RGB').reds
  for (const [deg, v] of [
    [0, 1],
    [345, 1],
    [330, 0.5],
    [30, 0.5],
    [65, 0],
  ])
    assert(Math.abs(rangeWeight(deg / 360, row) - v) < 1e-6)
  assert.deepEqual(moveRangePoint(points, 'core', -480), [315, 315, 345, 45])
  assert.deepEqual(moveRangePoint(points, 'all', 38), [353, 23, 53, 83])
  assert.equal(hueCenter(targetRange(points, 355)), 355)
  assert.deepEqual(targetRange(points, 51, 'add'), [315, 345, 51, 81])
  assert.deepEqual(targetRange(points, 321, 'subtract'), [321, 351, 15, 45])
  for (let i = 0; i < 360; i++) {
    points = targetRange(points, i)
    for (const [delta, index] of [
      [-700, 0],
      [180, 1],
      [-59, 2],
      [437, 3],
    ]) {
      const next = moveRangePoint(points, index, delta)
      hueSpan(next)
      for (const k of ['add', 'subtract']) hueSpan(targetRange(next, 359 - i, k))
    }
  }
  assert.throws(() => hueSpan([354, 62, 15, 91]), /四个角度/)
  for (const invalid of [null, [-2, 0, 0, 0], [0, 1, 2], [1, 21, 37.5, 88], [358, 359, 360, 361]])
    assert.throws(() => hueSpan(invalid))
})
test('source PSD aliases retain old block signature, unknown padding and every value outside a two-byte edit', () => {
  for (const psb of [false, true])
    for (const key of ['hue2', 'hue ']) {
      const d = createDocument(35, 12, '#ec2344', { psb })
      act(d, hsl(hueAction))
      const bytes = saveDocument(d)
      const record = layerBlock(bytes, 'hue2')
      bytes.set(Buffer.from(key), record.start + 4)
      bytes[record.data + 3] = 42
      const original = bytes.slice(record.data, record.data + record.length)
      const source = openDocument(bytes)
      assert.deepEqual(saveDocument(source), bytes)
      act(source, { op: 'editAdjustment', id: top(source).id, kind, settings: { 'reds.d': 63 } })
      const updated = saveDocument(source)
      const copy = verifySaved(source, updated)
      const t = layerBlock(updated, key)
      assert.equal(t.length, record.length)
      assert.equal(top(copy).adjustment.reds.d, 63)
      const expected = original.slice()
      expected[23] = 63
      assert.deepEqual(updated.slice(t.data, t.data + t.length), expected)
      assert.equal(bytes[record.data + 23], 54)
      top(copy).adjustment.reds.d = 62
      assert.match(JSON.stringify(structureDifferences(source, copy)), /reds.d/)
    }
})
test('AHU and ASV carry signed amounts, ignored bytes and opaque extensions through edits', () => {
  for (const [type, key, operation] of [
    ['ahu', 'hue2', hsl(hueAction)],
    [
      'asv',
      'selc',
      {
        op: 'adjustment',
        kind: 'selective color',
        settings: { mode: 'absolute', 'blacks.k': -83, 'reds.y': 14 },
      },
    ],
  ]) {
    const d = chartDoc()
    act(d, operation)
    const a = top(d).adjustment,
      expected = readSettings(a)
    const native = top(read(d)).adjustmentOrigin.bodies[key]
    const body = writeTonePreset(tonePreset(a, 'RGB'))
    assert.deepEqual(body, native)
    const raw = new Uint8Array(body.length + 36)
    raw.set(native)
    raw.fill(0xcf, body.length)
    if (type === 'ahu') raw[3] = 123
    else raw.fill(102, 4, 12)
    const data = readTonePreset(raw, 'Selected.' + type.toUpperCase())
    assert.deepEqual(writeTonePreset(data), raw)
    assert.deepEqual(presetInputs(data, 'RGB').settings, expected)
    const preset = applyTonePreset(
      { op: 'adjustment', kind: operation.kind, library: 'preset.' + type },
      data,
      'RGB',
    )
    const recreated = editedAdjustment(null, preset, 'RGB')
    assert.deepEqual(writeTonePreset(tonePreset(recreated, 'RGB', undefined, raw)), raw)
    const patch = type === 'ahu' ? { 'reds.d': 59 } : { 'reds.c': 55 }
    const changed = editedAdjustment(recreated, { settings: patch }, 'RGB')
    const target = writeTonePreset(tonePreset(changed, 'RGB', undefined, raw))
    assert.deepEqual(
      Array.from(target.keys()).filter((i) => target[i] !== raw[i]),
      [type === 'ahu' ? 23 : 13],
    )
    assert.throws(() => applyTonePreset({ kind: 'levels' }, data, 'RGB'))
    assert.throws(() => applyTonePreset(operation, data, 'RGB'))
    assert.throws(() => readTonePreset(raw.subarray(0, body.length - 1), type))
    const broken = raw.slice()
    broken[1] = 4
    assert.throws(() => readTonePreset(broken, type))
    broken.set(raw)
    broken[13] = 127
    assert.throws(() => readTonePreset(broken, type))
    assert.throws(() => presetInputs(data, 'RGB', 'red'))
  }
})
test('full-resolution palette clusters all hue families, respects fractional selections and rejects invisible samples', async () => {
  const d = chartDoc(),
    out = dominantColors(d)
  assert.equal(out.visible, d.width * d.height)
  assert.deepEqual(out.colors.map((v) => v.zone).sort(), hueZones.slice().sort())
  assert.equal(
    out.colors.reduce((s, c) => s + c.area, 0),
    d.width * 144,
  )
  for (const v of out.colors) {
    assert.equal(nearestRange(out.settings, v.hue), v.zone)
    assert.deepEqual(settingsRange(out.settings, v.zone), v.range)
    assert(Math.abs(angleDelta(v.hue, 60 * hueZones.indexOf(v.zone))) <= 1)
  }
  assert.equal(sampleHue(d, 15, 12).hue, null)
  assert.equal(sampleHue(d, 159, 50, 1).hue, 179)
  assert.throws(() => sampleHue(d, 320, 2))
  d.selection = { x: 159, y: 56, width: 2, height: 1, mask: Uint8Array.of(128, 255) }
  const { data } = await makeDominant(d, new AbortController().signal)
  assert.equal(data.colors.length, 1)
  assert.equal(data.colors[0].zone, 'cyans')
  assert(Math.abs(data.visible - 1 - 128 / 255) < 1e-6)
  assert.equal(data.colors[0].percent, 100)
  const transparent = createDocument(2, 2)
  assert.throws(() => sampleHue(transparent, 0, 0), /颜色/)
  assert.equal(dominantColors(transparent).visible, 0)
})
test('native sample and dominant hue agree across precision and three plate encodings', () => {
  for (const mode of ['RGB', 'CMYK', 'Lab'])
    for (const depth of mode === 'RGB' ? [8, 16, 32] : [8, 16]) {
      const d = read(createDocument(9, 6, '#ee3344', { mode, depth }))
      const sample = sampleHue(d, 2, 2, 4),
        results = dominantColors(d)
      assert.equal(sample.hue, results.colors[0].hue)
      assert.equal(sample.color, results.colors[0].color)
      assert.equal(results.colors[0].zone, 'reds')
      const step = hsl({ ...results.settings, 'reds.hue': 75 })
      act(d, step)
      const b = read(d)
      assert.equal(top(b).adjustment.reds.hue, 75)
      assert.equal(top(b).adjustment.reds.d, results.colors[0].range[3])
    }
})
test('hue adjustment changes only the selected arc. Grey pixels and an unrelated hue stay fixed', () => {
  const d = chartDoc()
  const before = renderDocument(d).getContext('2d').getImageData(0, 0, d.width, d.height).data
  act(d, hsl({ ...rangeSettings('cyans', [146, 161, 198, 205]), 'cyans.hue': 50 }))
  const after = renderDocument(read(d)).getContext('2d').getImageData(0, 0, d.width, d.height).data
  const row = (a, x, y) => a.slice((x + y * d.width) * 4, (x + y * d.width) * 4 + 4)
  assert.deepEqual(row(before, 40, 53), row(after, 40, 53))
  assert.deepEqual(row(before, 159, 15), row(after, 159, 15))
  assert.notDeepEqual(row(before, 159, 53), row(after, 159, 53))
  const base = saveDocument(d)
  assert.throws(
    () => act(d, { op: 'editAdjustment', kind, id: top(d).id, settings: { 'cyans.d': 169 } }),
    /四个角度/,
  )
  assert.deepEqual(saveDocument(d), base)
})

test('recorded hue targets follow the next image, keep region edits static and fail on missing colors', async () => {
  const { matchRecipe } = await import('../core/hue-action.js')
  const { operations } = await import('../cli/schema.js')
  const d = chartDoc(),
    { colors, settings } = dominantColors(d)
  const zone = colors[0].zone
  const key = zone + '.saturation'
  const values = readSettings(editedAdjustment(null, hsl({ ...settings, [key]: -24 }), 'RGB'))
  const auto = matchRecipe(colors, values)
  assert.equal(auto.targets.length, 6)
  assert.equal(matchRecipe(colors, { ...values, [zone + '.a']: 23 }), undefined)
  const recipe = { op: 'adjustment', kind, auto }
  operations.parse([recipe])
  act(d, recipe)
  assert.deepEqual(readSettings(top(read(d)).adjustment), values)
  for (const [color, next] of [
    ['#2020e0', 'blues'],
    ['#88ee88', 'greens'],
    ['#990000', 'reds'],
  ]) {
    const nextDoc = createDocument(9, 7, color)
    const id = act(nextDoc, recipe)
    assert.equal(top(read(nextDoc)).adjustment[next].saturation, -24)
    act(nextDoc, {
      op: 'editAdjustment',
      id,
      kind,
      auto: { method: 'sample', x: 4, y: 4, radius: 2, hue: 19 },
    })
    assert.equal(top(read(nextDoc)).adjustment[next].hue, 19)
  }
  const flat = createDocument(5, 5, '#999999')
  for (const invalid of [auto, { method: 'sample', x: 2, y: 2, hue: 1 }])
    assert.throws(() => act(flat, { ...recipe, auto: invalid }))
  assert.equal(flat.layers.length, 1)
  for (const targets of [
    [{ rank: 1 }],
    [{ rank: 4, hue: -189 }],
    [{ rank: 7, hue: -1 }],
    [
      { rank: 1, hue: 1 },
      { rank: 1, hue: 2 },
    ],
  ]) {
    assert.throws(() => act(d, { ...recipe, auto: { method: 'dominant', targets } }))
  }
  for (const invalid of [
    { method: 'sample', y: 10 },
    { method: 'dominant', targets: [{ rank: 7 }] },
    { method: 'sample', x: 1, y: 3, black: 5 },
  ]) {
    assert.throws(() => operations.parse([{ ...recipe, auto: invalid }]))
  }
})
