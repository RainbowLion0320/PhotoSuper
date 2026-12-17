import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument as create,
  applyOperation as edit,
  openDocument as open,
  saveDocument as save,
  snapshot,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { readDescriptor } from '../core/descriptor-bytes.js'
import { readLookup, embeddedLookup } from '../core/lut.js'
import { prepareLookup } from '../core/lut-edit.js'
import { writeLookup } from '../core/lut-write.js'
import { presetLookup } from '../core/lut-presets.js'
import { lookupProfile } from '../core/color-profile.js'
import { processGrid } from '../core/lut-icc.js'

const kind = 'color lookup'
const add = { op: 'adjustment', kind, settings: { preset: 'ice', dither: false } }
const profileSpace = (a) => Buffer.from(a.profile).subarray(12, 20).toString()
const expected = { RGB: 'linkRGB ', CMYK: 'linkCMYK', Lab: 'abstLab ' }
test('Photoshop CMYK CLUT samples all sixteen corners and falls back on nonidentity curves', () => {
  const bytes = writeLookup(
    {
      mode: 'CMYK',
      apply: (out, c, m, y, k) => {
        out[0] = c * m * y * k
        out[1] = (1 - c) * m * y * k
        out[2] = (1 - m) * k
        out[3] = c * y
      },
    },
    { format: 'icc', grid: 2 },
  ).bytes
  const table = readLookup(bytes, 'icc', {}, { mode: 'CMYK' })
  for (const [c, m, y, k] of [
    [0.3, 0.5, 0.8, 0.2],
    [1, 0, 0, 1],
    [0, 1, 0.5, 0.75],
    [1, 1, 1, 1],
  ]) {
    const out = []
    table.apply(out, c, m, y, k)
    const exact = [c * m * y * k, (1 - c) * m * y * k, (1 - m) * k, c * y]
    assert.ok(exact.every((v, i) => Math.abs(v - out[i]) < 1e-9))
  }
  const p = lookupProfile(bytes)
  assert.equal(typeof processGrid(p), 'function')
  const begin = Buffer.from(p.bytes).indexOf('curv')
  assert.ok(begin >= 132)
  p.bytes[begin + 11] = 1
  assert.equal(processGrid(p), undefined)
})
test('PSD and PSB mode changes keep the embedded cube, extension fields and editable cache', () => {
  for (const depth of [8, 16]) {
    const d = create(9, 7, '#c48f5a', { depth })
    edit(d, add)
    const bytes = save(d, { psb: depth === 16 })
    const pos = Buffer.from(bytes).indexOf('Nm  TEXT')
    assert.ok(pos > 0)
    bytes.set(Buffer.from('ZZnm'), pos)
    let next = open(bytes)
    const raw = (d) => readDescriptor(d.layers[1].adjustmentOrigin.bodies.clrL, 2).at('ZZnm').bytes
    const unk = raw(next)
    for (const mode of ['CMYK', 'Lab', 'RGB']) {
      edit(next, { op: 'convertMode', mode })
      assert.equal(next.recompose, true)
      next = verifySaved(next, save(next))
      assert.equal(next.mode, mode)
      assert.equal(!!next.psb, depth === 16)
      assert.deepEqual(raw(next), unk)
      const a = next.layers[1].adjustment
      assert.equal(profileSpace(a), expected[mode])
      assert.deepEqual(Buffer.from(a.lut3DFileData), Buffer.from(presetLookup('ice').bytes))
      assert.equal(embeddedLookup(a, next).mode, 'RGB')
      assert.equal(embeddedLookup(a, next, true).mode, mode)
    }
  }
})
test('repairing incompatible lookup caches is explicit and undoable without mutating the original', () => {
  const { bytes, name } = presetLookup('ice')
  const rgb = prepareLookup(bytes, name).value
  for (const mode of ['CMYK', 'Lab']) {
    const d = create(10, 7, '#529fe0', { mode })
    edit(d, add)
    d.layers[1].adjustment.profile = rgb.profile
    const before = save(d),
      copy = before.slice()
    const prev = open(before)
    const cur = snapshot(prev)
    const update = { op: 'editAdjustment', kind, id: cur.layers[1].id }
    assert.throws(() => edit(cur, { ...update, settings: { rebuildProfile: 1 } }), /布尔/)
    assert.throws(() => edit(cur, { ...update, settings: { rebuildProfile: true, preset: 'ice' } }), /嵌入/)
    edit(cur, { ...update, settings: { rebuildProfile: true } })
    const a = verifySaved(cur, save(cur)).layers[1].adjustment
    assert.equal(profileSpace(a), expected[mode])
    assert.deepEqual(Buffer.from(a.lut3DFileData), Buffer.from(bytes))
    assert.deepEqual(save(prev), copy)
    assert.equal(profileSpace(prev.layers[1].adjustment), expected.RGB)
  }
})
test('a native RGB device link cannot be left in an incompatible mode', () => {
  const d = create(9, 5, '#407bd2')
  const { bytes, name } = presetLookup('ice')
  const lookup = { name: 'device.icc', bytes: prepareLookup(bytes, name).value.profile }
  edit(d, { op: 'adjustment', kind, lookup })
  assert.throws(() => edit(d, { op: 'convertMode', mode: 'CMYK' }), /设备链接/)
  assert.equal(d.mode, 'RGB')
  edit(d, { op: 'convertMode', mode: 'CMYK', flatten: true })
  assert.equal(d.mode, 'CMYK')
  assert.equal(d.layers.length, 1)
})
