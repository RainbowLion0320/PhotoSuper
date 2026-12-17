import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  openDocument,
  createDocument,
  applyOperation as act,
  saveDocument,
  snapshot,
  inspectDocument,
  renderDocument,
} from '../core/document.js'
import { verifySaved, structureDifferences } from '../core/audit.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { patchDescriptor, descriptorField, readDescriptor } from '../core/descriptor-bytes.js'
import { be16, be32, view } from '../core/resources.js'
import { concatBytes as join } from '../core/channel-bytes.js'
import { linearMap, readCurveRecords, writeCurveRecords, levelRecords } from '../core/curve-record.js'
import { fitMap, smoothMap, mapFromPoints, curveInput } from '../core/curve-edit.js'
import { editedAdjustment, readSettings } from '../core/adjustment-edit.js'
import { channelCurve } from '../core/tone-curve.js'
const open = (d) => verifySaved(d, saveDocument(d))
const pixel = (d) => Array.from(renderDocument(d).getContext('2d').getImageData(2, 2, 1, 1).data)
const doc = (mode = 'RGB', depth = 8) => createDocument(8, 8, '#808080', { mode, depth })
const top = (d) => d.layers.at(-1)
const native = (d, key) => top(d).adjustmentOrigin.bodies[key]
const preset = (kind, settings) => ({ op: 'adjustment', kind, settings })
function withCustom(kind, key, modify, attrs = {}) {
  const d = doc()
  act(d, preset(kind, {}))
  const l = top(d)
  l.adjustment = { ...l.adjustment, ...attrs }
  const { bodies } = top(open(d)).adjustmentOrigin
  l.adjustmentOrigin = { initial: l.adjustment, bodies: { ...bodies, [key]: modify(bodies[key]) } }
  // Injected data changes the layer independently of the editor.
  return openDocument(saveDocument(d))
}
const modify = (d, op) => act(d, { op: 'editAdjustment', id: top(d).id, kind: top(d).adjustment.type, ...op })
const marker = Uint8Array.of(0x6a, 0x5a, 0x2b, 0x4c)
test('vibA omits neutral axes on create or reset and retains explicit imported zeros', () => {
  for (const depth of [8, 16]) {
    for (const [vibrance, saturation] of [[0, 0], [0, 35], [-24, 0], [12, -64]]) {
      const d = doc('RGB', depth)
      act(d, preset('vibrance', { vibrance, saturation }))
      const fresh = open(d)
      const desc = readDescriptor(native(fresh, 'vibA'))
      assert.equal(!!desc.at('vibrance'), !!vibrance)
      assert.equal(!!desc.at('Strt'), !!saturation)
      assert.deepEqual(readSettings(top(fresh).adjustment, 'RGB'), { vibrance, saturation })
      modify(fresh, { settings: { vibrance: 0, saturation: 0 } })
      assert.equal(readDescriptor(native(open(fresh), 'vibA')).items.length, 0)
    }
    const old = withCustom('vibrance', 'vibA', (b) => b, { saturation: 0 })
    modify(old, { settings: { vibrance: 21, saturation: 0 } })
    assert.ok(readDescriptor(native(open(old), 'vibA')).at('Strt'))
  }
})
test('editing a previously absent Levels channel uses the actual input and output defaults', () => {
  const d = doc()
  act(d, preset('levels', { 'rgb.shadowInput': 5 }))
  const e = open(d)
  assert.equal(top(e).adjustment.channels.length, 1)
  modify(e, { settings: { 'blue.midtoneInput': 1.813 } })
  const f = open(e)
  assert.deepEqual(top(f).adjustment.channels[3], {
    shadowInput: 0,
    shadowOutput: 0,
    highlightInput: 255,
    highlightOutput: 255,
    midtoneInput: 1.81,
  })
  assert.deepEqual(pixel(f), pixel(e))
  assert(pixel(f)[2] > pixel(f)[1])
  const a = levelRecords(native(e, 'levl')),
    b = levelRecords(native(f, 'levl'))
  for (let i = 0; i < 62; i++) if (i !== 3) assert.deepEqual(a.rows[i], b.rows[i])
  top(f).adjustment.channels[3].highlightInput = 0
  assert.match(JSON.stringify(structureDifferences(e, f)), /adjustment.channel.3.highlightInput/)
})
test('reserved level channels, custom trailers and noncanonical legacy bytes survive worker edits', async () => {
  const d = withCustom('levels', 'levl', (src) => {
    const bytes = join([src, marker])
    const rows = levelRecords(bytes).rows
    rows[28].fill(0)
    rows[58].fill(0xc1)
    return bytes
  })
  const before = native(d, 'levl').slice()
  modify(d, { settings: { 'red.shadowInput': 39 } })
  const { payload, transfer } = await packDocument(d)
  const raw = native(open(unpackDocument(structuredClone(payload, { transfer }))), 'levl')
  before[13] = 39
  assert.deepEqual(raw, before)
})
test('a source adjustment retains proprietary descriptor fields and original CgEd even on a legacy toggle', () => {
  const custom = (bytes) => {
    const d = readDescriptor(bytes)
    return join([
      patchDescriptor(d, new Map([['vendor', descriptorField('vendor', 'long', marker)]])),
      marker,
    ])
  }
  for (const [kind, key, params] of [
    ['brightness/contrast', 'CgEd', { brightness: 33, useLegacy: true }],
    ['curves', 'CgEd', null],
    ['vibrance', 'vibA', { saturation: 53 }],
    ['black & white', 'blwh', { reds: 90 }],
  ]) {
    const d = withCustom(
      kind,
      key,
      custom,
      kind === 'curves' ? { presetKind: 1, presetFileName: 'Film' } : {},
    )
    modify(
      d,
      params
        ? { settings: params }
        : {
            points: [
              [0, 0],
              [120, 159],
              [255, 235],
            ],
          },
    )
    const raw = native(open(d), key),
      desc = readDescriptor(raw)
    assert.deepEqual(desc.at('vendor').payload, marker)
    assert.deepEqual(raw.slice(desc.end, desc.end + 4), marker)
    if (kind === 'brightness/contrast') assert.equal(desc.at('useLegacy').payload[0], 1)
  }
})
test('unchanged auxiliary, private and reserved bytes persist in fixed-size adjustments', () => {
  for (const [kind, key, params, index] of [
    ['hue/saturation', 'hue2', { 'master.saturation': -20 }, 3],
    ['color balance', 'blnc', { 'midtones.cyanRed': 20 }, 19],
    ['channel mixer', 'mixr', { 'red.constant': 15 }, 11],
    ['gradient map', 'grdm', { from: '#f6a581' }, -1],
    ['threshold', 'thrs', { level: 125 }, 3],
    ['exposure', 'expA', { gamma: 1.5 }, 14],
  ]) {
    const d = withCustom(kind, key, (bytes) => {
      const raw = join([bytes, marker])
      if (index >= 0) raw[index] = 0x76
      return raw
    })
    modify(d, { settings: params })
    const raw = native(open(d), key)
    if (index >= 0) assert.equal(raw[index], 0x76)
    assert.deepEqual(raw.slice(-4), marker)
  }
})
test('PHOTO filter v3 keeps untouched XYZ and emits a new XYZ on color changes', () => {
  const d = withCustom('photo filter', 'phfl', () =>
    join([be16(3), be32(30000), be32(25000), be32(11005), be32(25), Uint8Array.of(1, 88)]),
  )
  const inspected = inspectDocument(d).layers.find((l) => l.id === top(d).id)
  modify(d, { settings: { ...inspected.settings, density: 0.47 } })
  const next = open(d)
  assert.deepEqual(native(next, 'phfl').slice(0, 14), native(d, 'phfl').slice(0, 14))
  assert.equal(top(next).adjustment.density, 0.47)
  modify(next, { settings: { color: '#60a1fc' } })
  const result = open(next)
  assert.equal(view(native(result, 'phfl')).getUint16(0), 3)
  assert.equal(native(result, 'phfl')[19], 88)
})
test('sparse curve records keep out-of-band channels, original order, version and independent legacy entries', () => {
  const a = [2, 0, 0, 208, 255],
    b = [2, 0, 0, 216, 255]
  const raw = (a) => join(a.map(be16))
  const table = new Map([
    [0, raw(b)],
    [1, raw(a)],
  ])
  for (const version of [1, 4]) {
    const src = writeCurveRecords({
      version,
      rows: table,
      extra:
        version === 1
          ? new Map([
              [44, raw(b)],
              [0, raw(b)],
              [1, raw(b)],
            ])
          : undefined,
      tail: marker,
    })
    const d = doc()
    act(d, { op: 'adjustment', kind: 'curves' })
    const l = top(d)
    l.adjustmentOrigin = { initial: l.adjustment, bodies: { curv: src } }
    const loaded = openDocument(saveDocument(d))
    modify(loaded, {
      curves: {
        blue: [
          [0, 45],
          [123, 129],
          [255, 190],
        ],
      },
    })
    const dst = readCurveRecords(native(open(loaded), 'curv'))
    assert.equal(dst.version, version)
    assert.deepEqual(dst.rows.get(1), raw(a))
    if (version === 1) {
      assert.deepEqual(dst.extra.get(1), raw(b))
      assert.deepEqual([...dst.extra.keys()], [44, 0, 1, 3])
      assert.deepEqual(dst.extra.get(44), raw(b))
    }
    assert.deepEqual(dst.tail.slice(0, 4), marker)
  }
})
test('pencil tables accept sparse channel edits, switch representation only on demand and remain editable', () => {
  const d = doc(),
    values = linearMap().reverse()
  act(d, { op: 'adjustment', kind: 'curves', maps: { red: values } })
  values[128] = 199
  const e = open(d),
    before = snapshot(e)
  assert.equal(pixel(e)[0], 127)
  assert.equal(inspectDocument(e).layers[0].settings.maps[1][128], 127)
  for (const op of [
    {
      points: [
        [0, 0],
        [255, 255],
      ],
    },
    { maps: { red: [0, 2] } },
    { maps: { red: linearMap().fill(256) } },
    { maps: { cyan: linearMap() } },
  ])
    assert.throws(() => modify(e, op))
  modify(e, { maps: { blue: linearMap().fill(120) } })
  assert.deepEqual(pixel(open(e)), [127, 128, 120, 255])
  assert.deepEqual(pixel(before), [127, 128, 128, 255])
  modify(e, { curveMode: 'points' })
  const points = open(e)
  assert.deepEqual(curveInput(top(points).adjustment, 'RGB', 'red'), [
    [0, 255],
    [255, 0],
  ])
  modify(points, { curveMode: 'pencil', maps: { green: linearMap().fill(45) } })
  assert.deepEqual(pixel(open(points)), [127, 45, 120, 255])
  const lut = linearMap()
  lut[94] = 255
  assert(smoothMap(lut)[94] < 255)
  assert.equal(smoothMap(lut)[255], 255)
  assert.deepEqual(mapFromPoints(fitMap(linearMap()).points), linearMap())
  assert(fitMap(lut).points.length <= 19)
})
test('gray curves, levels and legacy masters address the displayed channel at all depths', () => {
  for (const depth of [8, 16, 32]) {
    const d = doc('Grayscale', depth)
    act(d, {
      op: 'adjustment',
      kind: 'curves',
      points: [
        [0, 0],
        [255, 190],
      ],
    })
    const e = open(d)
    assert.equal(top(e).adjustment.channels[1][1].output, 190)
    modify(e, {
      curves: {
        gray: [
          [0, 0],
          [255, 145],
        ],
      },
    })
    assert(pixel(open(e))[0] < pixel(d)[0])
    act(e, preset('levels', { 'gray.shadowOutput': 123 }))
    assert.equal(top(open(e)).adjustment.channels[1].shadowOutput, 123)
    const p = [],
      a = editedAdjustment(null, { kind: 'curves', maps: { gray: linearMap() } }, 'Grayscale')
    const x = depth === 8 ? 129 / 255 : 0.356
    channelCurve(a, 'Grayscale', depth)(p, x, x, x)
    assert(Math.abs(p[0] - x) < 1e-6)
  }
  const old = {
    type: 'curves',
    channels: [
      [
        { input: 0, output: 0 },
        { input: 255, output: 192 },
      ],
    ],
  }
  const edited = editedAdjustment(
    old,
    {
      points: [
        [0, 0],
        [255, 218],
      ],
    },
    'Grayscale',
  )
  assert.equal(edited.channels.length, 1)
  assert.equal(edited.channels[0][1].output, 218)
})
