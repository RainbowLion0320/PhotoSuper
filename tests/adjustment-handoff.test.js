import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  openDocument as open,
  snapshot,
  inspectDocument,
} from '../core/document.js'
import { adjustmentKinds } from '../core/adjustment-edit.js'
import { photoshopRisks, compatibilityFor } from '../core/adjustment-risk.js'
import { appearanceCopy } from '../core/appearance-copy.js'
import { migrationReport } from '../core/migration.js'
import { originalPlane } from '../core/channels.js'
import { scanPSD } from '../core/preserve.js'
import { modeCopy } from '../app/save-copy.js'

test('PSD compatibility checks the live layer stack, including hidden adjustments and undo states', () => {
  const d = create(11, 5, '#40628d', { depth: 32 })
  const baseline = snapshot(d)
  const id = edit(d, { op: 'adjustment', kind: 'vibrance', name: 'Sunset', settings: { vibrance: 75 } })
  const group = edit(d, { op: 'group', ids: [id], name: 'Looks' })
  edit(d, { op: 'set', id: group, visible: false })
  const cmp = inspectDocument(d).compatibility
  assert.equal(cmp.photoshop.length, 1)
  assert.equal(cmp.photoshop[0].id, id)
  assert.equal(cmp.photoshop[0].visible, false)
  assert.equal(cmp.photoshop[0].code, 'emptyAdjustment')
  assert.match(cmp.warnings[0], /Sunset/)
  assert.equal(compatibilityFor(baseline).photoshop, undefined)
  const report = migrationReport(d)
  assert.equal(report.layers.find((r) => r.id === id).level, 'protected')
  assert.deepEqual(report.warnings, cmp.warnings)
  const back = open(save(d))
  assert.equal(photoshopRisks(back).length, 1)
  edit(d, { op: 'convertMode', depth: 16 })
  assert.equal(photoshopRisks(d).length, 0)
  assert.equal(photoshopRisks(back).length, 1)
})
test('the host matrix identifies the unsupported modes without disabling adjustments', () => {
  for (const [mode, depth, count] of [
    ['RGB', 8, 0],
    ['RGB', 16, 0],
    ['RGB', 32, 5],
    ['Grayscale', 8, 8],
    ['Grayscale', 16, 8],
    ['Grayscale', 32, 12],
    ['Lab', 8, 5],
    ['Lab', 16, 5],
    ['CMYK', 8, 3],
    ['CMYK', 16, 3],
  ]) {
    const d = {
      mode,
      depth,
      layers: adjustmentKinds.map((type, id) => ({ id, name: type, adjustment: { type } })),
    }
    assert.equal(photoshopRisks(d).length, count)
  }
})
test('merged appearance copies preserve all native process, transparency, alpha and spot planes without changing the source', () => {
  for (const [mode, depth] of [
    ['CMYK', 8],
    ['Lab', 16],
    ['RGB', 32],
    ['Grayscale', 16],
  ]) {
    const d = create(69, 43, '#ef7328', { depth, mode })
    edit(d, { op: 'set', id: 1, opacity: 0.72 })
    edit(d, { op: 'mask', id: 1, x: 6, y: 3, width: 49, height: 30 })
    edit(d, { op: 'adjustment', kind: 'vibrance', settings: { vibrance: 57 } })
    if (depth !== 32)
      edit(d, { op: 'channel', action: 'add', kind: 'spot', name: '蓝版', color: '#2951f0', value: 87 })
    edit(d, {
      op: 'channel',
      action: 'add',
      name: 'selection',
      selection: { x: 3, y: 4, width: 20, height: 22 },
    })
    const input = save(d)
    const s = scanPSD(input)
    const orig = open(input)
    const { bytes, appearance } = modeCopy(orig, { op: 'saveVersion', psb: true, appearance: true })
    assert.equal(appearance.sourceLayers, 2)
    assert.equal(appearance.photoshop.length, 1)
    const t = scanPSD(bytes)
    assert.equal(t.psb, true)
    assert.equal(t.channels, s.channels)
    assert.equal(t.hasMergedAlpha, true)
    for (let i = 0; i < s.channels; i++)
      assert.deepEqual(originalPlane(bytes, t, i), originalPlane(input, s, i))
    const reopened = open(bytes)
    assert.equal(reopened.layers.length, 1)
    assert.equal(reopened.layers[0].type, 'pixel')
    assert.deepEqual(
      reopened.plates.map((p) => p.name),
      orig.plates.map((p) => p.name),
    )
    assert.deepEqual(save(orig), input)
    assert.equal(orig.layers.length, 2)
    assert.throws(() => appearanceCopy({ ...orig, missingLayers: true }), /完整/)
  }
})
