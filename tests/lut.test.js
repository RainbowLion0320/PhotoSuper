import test from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync } from 'fflate'
import { lookupPresets, presetLookup } from '../core/lut-presets.js'
import { readLookup, embeddedLookup } from '../core/lut.js'
import { writeLookup, checkLookup, lookupOutputs } from '../core/lut-write.js'
import { gradeLookup, bakeGrade, gradeBundle } from '../core/lut-grade.js'
import { lookupSamples } from '../core/lut-preview.js'
import { originalLookup } from '../core/lut-edit.js'
import { gridSampler, preCurve } from '../core/lut-grid.js'
import { adjustmentDifference } from '../core/adjustment-audit.js'
import {
  createDocument,
  applyOperation as act,
  snapshot,
  saveDocument,
  openDocument,
  renderDocument,
} from '../core/document.js'
import { readDescriptor } from '../core/descriptor-bytes.js'
import { profileOf, iccFile } from '../core/color-profile.js'
import { verifySaved } from '../core/audit.js'
import { ActionRecorder } from '../core/action-recorder.js'
import { chartDoc, lutDocument, asymmetric, logDecision, encoded } from './lut-fixture.js'

const sample = (t, ...p) => lookupSamples(t, [p])[0].output
const near = (a, b, d = 1e-5) =>
  assert.ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < d), a + ' ≠ ' + b)
const round = (d) => verifySaved(d, saveDocument(d))
const color = 'color lookup'
test('both 1D and 3D ranges, irregular curves, out-of-domain colours and all tetrahedra', () => {
  const shape = [2, 2, 2],
    table = new Float32Array(24)
  for (let i = 0; i < 8; i++) for (let c = 0; c < 3; c++) table[i * 3 + c] = (i >> c) & 1
  const apply = gridSampler(table, shape, 'tetrahedral')
  for (const p of [
    [0.6, 0.4, 0.2],
    [0.6, 0.2, 0.4],
    [0.2, 0.4, 0.6],
    [0.2, 0.6, 0.4],
    [0.4, 0.2, 0.6],
    [0.4, 0.6, 0.2],
    [0, 0, 0],
    [1, 1, 1],
  ])
    near(sample({ apply }, ...p), p)
  table.fill(0)
  table[21] = 1
  near(sample({ apply }, 0.3, 0.4, 0.5), [0.3, 0, 0])
  near(sample({ apply: gridSampler(table, shape) }, 0.3, 0.4, 0.5), [0.06, 0, 0])
  near(sample({ apply: gridSampler(table, shape, 'nearest') }, 0.7, 0.6, 0.9), [1, 0, 0])
  const ramp = 'LUT_1D_SIZE 2\nLUT_1D_INPUT_RANGE -1 2\nLUT_3D_SIZE 2\nLUT_3D_INPUT_RANGE 0 2\n0 0 0\n2 2 2\n'
  const cube = readLookup(
    encoded(ramp + '0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 2\n1 0 2\n0 1 2\n1 1 2\n'),
    'both.cube',
  )
  near(sample(cube, -2, 0.5, 5), [0, 0.5, 2])
  const irregular = preCurve([0, 1, 3, 5], [0, 1, 9, 25])
  assert.equal(irregular(3), 9)
  assert.equal(irregular(9), 25)
  const matrix = readLookup(encoded('1 0 0 0\n 0 .5 0 0\n0 0 1 -65535'), 'matrix.spimtx')
  near(sample(matrix, 0.6, 0.9, 0.5), [0.6, 0.45, -0.5])
})
test('ASC CDL collection IDs, unclipped power, clamping and ignoring unrelated XML', () => {
  const bytes = encoded(logDecision)
  const a = readLookup(bytes, 'x.ccc', { cccid: 'full' })
  assert.deepEqual(a.titles, ['soft', 'full'])
  assert.equal(a.index, 1)
  near(sample(a, 0, 1, 1), [-0.1, 1, 1.05])
  near(sample(readLookup(bytes, 'x.cdl', { index: 1, clamp: true }), 0, 1, 1), [0, 1, 1])
  assert.throws(() => readLookup(bytes, 'x.ccc', { index: 1, cccid: 'full' }))
  assert.throws(() => readLookup(bytes, 'x.ccc', { cccid: 'absent' }))
  const d = chartDoc()
  act(d, {
    op: 'adjustment',
    kind: color,
    lookup: { bytes, name: 'x.ccc' },
    settings: { cccid: 'full', grid: 9 },
  })
  const stored = round(d).layers.at(-1).adjustment
  assert.equal(stored.lutFormat, 'cube')
  near(sample(embeddedLookup(stored), 0, 1, 1), [-0.1, 1, 1.05])
})
test('LUTs roundtrip through six output formats, descriptor bytes, dither and non-ASCII names', () => {
  for (const format of lookupOutputs) {
    const settings = { format, grid: 9 }
    const output = checkLookup(asymmetric, writeLookup(asymmetric, settings), settings)
    assert.ok(output.report.readback.max < 0.00014)
    const original = lutDocument(format),
      fresh = round(original)
    const item = fresh.layers.at(-1),
      a = item.adjustment
    const t = embeddedLookup(a, fresh)
    near(sample(t, 0.1, 0.4, 0.9), [0.425, 0.3, 0.2], 0.00014)
    const before = originalLookup(a)
    if (format === before.format) assert.deepEqual(before.bytes, output.bytes)
    if (format === 'icc') assert.throws(() => iccFile(output.bytes))
    const changed = snapshot(fresh)
    act(changed, {
      op: 'editAdjustment',
      kind: color,
      id: item.id,
      settings: { lutName: '色彩 🎞 2', dither: true },
    })
    const again = round(changed).layers.at(-1).adjustment
    assert.equal(again.name, '色彩 🎞 2')
    assert.deepEqual(originalLookup(again), before)
    assert.equal(a.dither, false)
    assert.equal(again.dither, true)
    assert.equal(adjustmentDifference('RGB', a, { ...a, profile: encoded('bad') }), 'profile')
  }
})
test('four CUBE channel order combinations match a nonsymmetric reference', () => {
  for (const tableOrder of ['bgr', 'rgb'])
    for (const dataOrder of ['rgb', 'bgr']) {
      const doc = round(lutDocument('cube', { tableOrder, dataOrder })),
        a = doc.layers.at(-1).adjustment
      const p = [0.125, 0.25, 0.75],
        expected = []
      asymmetric.apply(expected, ...(tableOrder === 'rgb' ? p.slice().reverse() : p))
      if (dataOrder === 'bgr') expected.reverse()
      near(sample(embeddedLookup(a, doc), ...p), expected)
      assert.equal(a.tableOrder, tableOrder)
      assert.equal(a.dataOrder, dataOrder)
    }
})
test('switching CUBE / ICC removes stale fields and retains a native unknown descriptor entry', () => {
  const bytes = saveDocument(lutDocument())
  const p = Buffer.from(bytes).indexOf('Nm  TEXT')
  assert(p > 0)
  bytes.set(encoded('ZZnm'), p)
  let d = openDocument(bytes)
  const field = (d) => readDescriptor(d.layers.at(-1).adjustmentOrigin.bodies.clrL, 2).at('ZZnm').bytes
  const unknown = field(d)
  const bytesICC = writeLookup(asymmetric, { format: 'icc', grid: 9 }).bytes
  act(d, { op: 'editAdjustment', kind: color, id: 2, lookup: { bytes: bytesICC, name: 'grade.icc' } })
  d = round(d)
  assert.deepEqual(field(d), unknown)
  assert.ok(!d.layers.at(-1).adjustment.lut3DFileData)
  act(d, { op: 'editAdjustment', kind: color, id: 2, settings: { preset: 'coast' } })
  d = round(d)
  assert.deepEqual(field(d), unknown)
  const a = d.layers.at(-1).adjustment
  assert.notDeepEqual(a.profile, bytesICC)
  assert.deepEqual(
    a.profile,
    writeLookup(readLookup(presetLookup('coast').bytes, 'cube'), {
      format: 'icc',
      title: 'coast.cube',
      grid: 17,
    }).bytes,
  )
})
test('bake grade uses actual layer order, opacity, group blending and checks the entire spatial mask', () => {
  const d = createDocument(1025, 18, '#264781')
  const id = act(d, { op: 'adjustment', kind: 'invert' })
  act(d, { op: 'set', id, opacity: 0.4 })
  const id2 = act(d, { op: 'adjustment', kind: 'exposure', settings: { exposure: 0.25 } })
  const pixel = () =>
    [...renderDocument(d).getContext('2d').getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255)
  const input = [38 / 255, 71 / 255, 129 / 255]
  near(sample(gradeLookup(d), ...input), pixel(), 0.004)
  act(d, { op: 'group', ids: [id, id2] })
  const group = d.layers.at(-1)
  act(d, { op: 'set', id: group.id, opacity: 0.76, blendMode: 'pass through' })
  near(sample(gradeLookup(d), ...input), pixel(), 0.004)
  const pack = gradeBundle(d, { formats: ['cube', 'icc', '3dl'], grid: 9 })
  assert.deepEqual(Object.keys(unzipSync(pack.bytes)), ['grade.cube', 'grade.icc', 'grade.3dl'])
  act(d, { op: 'mask', id: id2, x: 0, y: 0, width: 1024, height: 18 })
  assert.throws(() => bakeGrade(d, { grid: 3 }), /局部蒙版/)
  assert.equal(gradeLookup(d, { ids: [id] }).items.length, 1)
  assert.throws(() => gradeLookup(d, { ids: [999] }))
  act(d, { op: 'maskOptions', id: id2, disabled: true })
  assert.equal(gradeLookup(d).items.length, 2)
})
test('profile types remain separate from working ICC and cover all supported native modes', () => {
  for (const mode of ['Lab', 'CMYK', 'RGB', 'Grayscale'])
    for (const depth of [8, 16]) {
      const d = createDocument(12, 14, '#623421', { mode, depth }),
        before = snapshot(d)
      act(d, { op: 'adjustment', kind: 'invert' })
      const { bytes } = bakeGrade(d, { format: 'icc', grid: 9 })
      act(before, {
        op: 'adjustment',
        kind: color,
        lookup: { bytes, name: 'invert.icc' },
        settings: { dither: false },
      })
      const a = round(before).layers.at(-1).adjustment
      assert.deepEqual(a.profile, bytes)
      assert.equal(a.lookupType, mode === 'Lab' ? 'abstractProfile' : 'deviceLinkProfile')
      if (mode === 'Lab') assert.equal(readLookup(bytes, 'icc', {}, { mode: 'RGB' }).mode, 'RGB')
      if (mode === 'CMYK') assert.throws(() => readLookup(bytes, 'icc', {}, { mode: 'RGB' }))
    }
})
test('layer preset and inline cube replay stay portable', () => {
  const d = chartDoc(),
    rec = new ActionRecorder(d, 1, 'Look', 'test')
  const after = snapshot(d),
    cmd = { op: 'adjustment', kind: color, lookup: presetLookup('ice') }
  const id = act(after, cmd)
  const action = rec.capture(d, after, [cmd], [id], 'Add')
  const portable = action.steps[0].operation
  assert.equal(typeof portable.settings.cube, 'string')
  act(d, portable)
  assert.deepEqual(d.layers.at(-1).adjustment.lut3DFileData, after.layers.at(-1).adjustment.lut3DFileData)
  for (const preset of Object.keys(lookupPresets))
    assert.ok(readLookup(presetLookup(preset).bytes, 'cube').shape)
})
test('corrupt dimensions, external entities, missing channels and mismatched source options stop before edits', () => {
  const bad = [
    ['cube', 'LUT_3D_SIZE 256\n1 0 1\n'],
    ['cube', 'LUT_1D_SIZE 2\nNaN 1 2\n1 0 -1\n'],
    ['look', '<look><mask>123</mask></look>'],
    ['cc', '<!DOCTYPE test><ColorCorrection />'],
    ['spi1d', 'Version 1\nLength 4\nComponents 1\n{\n0\n1\n}\n'],
    ['3dl', 'Mesh 2 12\n0 1 2\n1 0 1\n'],
    ['csp', 'CSPLUTV100\n1D\n3\n0 1 0\n0 1 0\n'],
    ['spi3d', 'SPILUT 1.0\n3 3\n2 2 2\n0 0 0 0 1 1\n0 0 0 1 0 0\n'],
  ]
  for (const [ext, data] of bad) assert.throws(() => readLookup(encoded(data), ext))
  assert.throws(() => readLookup(profileOf('srgb').bytes, 'icc'))
  for (const settings of [
    {},
    { preset: 'bad' },
    { preset: 'ice', bits: 9 },
    { preset: 'ice', tableOrder: 'rrr' },
    { preset: 'ice', index: 2 },
    { preset: 'ice', grid: 512 },
    { preset: 'ice', cube: 'x' },
    { preset: 'ice', interpolation: 'bogus' },
  ]) {
    const d = chartDoc()
    assert.throws(() => act(d, { op: 'adjustment', kind: color, settings }))
    assert.equal(d.layers.length, 1)
  }
  assert.throws(() =>
    writeLookup(asymmetric, {
      grid: 129,
      format: 'icc',
      range: [
        [0, 0, 0],
        [1, 1, 1],
      ],
    }),
  )
})

test('Photoshop-style ICC companion is permuted losslessly and leaves the original cube untouched', () => {
  let doc = round(lutDocument())
  const orig = doc.layers.at(-1).adjustment
  assert(orig.profile?.length)
  const bytes = orig.profile
  for (const [tableOrder, dataOrder] of [
    ['rgb', 'rgb'],
    ['rgb', 'bgr'],
    ['bgr', 'bgr'],
    ['bgr', 'rgb'],
  ]) {
    act(doc, { op: 'editAdjustment', id: 2, kind: color, settings: { tableOrder, dataOrder } })
    doc = round(doc)
    const a = doc.layers.at(-1).adjustment
    assert.deepEqual(a.lut3DFileData, orig.lut3DFileData)
    const v = [0.34, 0.58, 0.72]
    near(sample(embeddedLookup(a, doc), ...v), sample(readLookup(a.profile, 'icc'), ...v), 0.00004)
  }
  assert.deepEqual(doc.layers.at(-1).adjustment.profile, bytes)
  const d = chartDoc()
  act(d, {
    op: 'adjustment',
    kind: color,
    settings: { cube: 'LUT_3D_SIZE 2\n0 0 0\n2 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n' },
  })
  assert.equal(round(d).layers.at(-1).adjustment.profile, undefined)
})
