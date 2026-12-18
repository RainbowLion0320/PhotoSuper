import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument,
  saveDocument,
  renderDocument,
  applyOperation as act,
  locate,
  snapshot,
  openDocument,
} from '../core/document.js'
import { verifySaved, structureDifferences } from '../core/audit.js'
import { readDescriptor, patchDescriptor, replaceField, descriptorField } from '../core/descriptor-bytes.js'
import { descriptorList, descriptorRows } from '../core/layer-metadata.js'
import { concatBytes as join } from '../core/channel-bytes.js'
import { legacyEntries, encodedStyles } from '../core/style-record.js'
import { be32, signature, view } from '../core/resources.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'

const again = (d) => verifySaved(d, saveDocument(d))
const row = (d, id) => locate(d, id).l
const mod = (d, fields) => patchDescriptor(d, new Map(Object.entries(fields)))
const mark = (n) => descriptorField('testVendor', 'long', be32(n))
const readMark = (d) => view(d.at('testVendor').payload).getUint32(0)
const withFx = (id, values = {}) => ({ op: 'effect', id, kind: 'dropShadow', ...values })
const load = (l) => readDescriptor(l.styleOrigin.body, 4)
const child = (d, k, func) => replaceField(d.at(k), func(d.at(k).child))
const card = (d) => act(d, { op: 'rect', x: 8, y: 8, width: 15, height: 18, color: '#ff7f22' })
test('a legacy half-byte selects bevel coverage without changing the editable percent', async () => {
  const d = createDocument(64, 48, '#ffffff')
  const id = card(d)
  const fx = { op: 'effect', id, kind: 'bevel', bevelStyle: 'outer bevel', technique: 'chisel soft' }
  act(d, { ...fx, size: 7, opacity: 0.5, angle: 90, altitude: 30, strength: 1 })
  const bytes = saveDocument(d)
  const regular = openDocument(bytes)
  const bevl = (doc) => legacyEntries(row(doc, id).styleOrigin.legacy).rows.get('bevl')
  const level = (doc) => renderDocument({ ...doc, recompose: true })
    .getContext('2d').getImageData(3, 16, 1, 1).data[0]
  assert.equal(bevl(regular)[66], 128)
  assert.equal(level(regular), 244)
  const old = bevl(regular)
  old[65] = old[66] = 127
  const lower = openDocument(regular.original)
  assert.equal(level(lower), 245)
  assert.equal(row(lower, id).effects.bevel.shadowOpacity, 0.5)
  assert.deepEqual(saveDocument(lower), regular.original)
  const { payload, transfer } = await packDocument(lower)
  const copy = unpackDocument(structuredClone(payload, { transfer }))
  assert.equal(level(copy), 245)
  act(copy, { ...fx, size: 8 })
  const edited = again(copy)
  assert.equal(bevl(edited)[66], 127)
  act(edited, { ...fx, size: 7, opacity: 0.501 })
  const rounded = again(edited)
  assert.equal(bevl(rounded)[66], 128)
  assert.equal(level(rounded), 244)
  bevl(rounded)[66] = 64
  assert.equal(level(openDocument(rounded.original)), 244)
})
test('bevel stores the strength ratio in lfx2 and valid fixed-point pixel depths in lrFX', () => {
  for (const [bevelStyle, size, strength, depth, blur] of [
    ['inner bevel', 24, 0.1, 2.4, 24],
    ['inner bevel', 24, 0.25, 6, 24],
    ['outer bevel', 24, 0.5, 12, 24],
    ['inner bevel', 24, 0.75, 18, 24],
    ['emboss', 5, 0.3, 1, 2.5],
    ['pillow emboss', 1, 0.2, 1, 0.5],
    ['inner bevel', 48, 2, 20, 48],
    ['inner bevel', 0, 0.01, 1, 0],
  ]) {
    let d = createDocument(64, 48)
    const id = card(d)
    act(d, { op: 'effect', id, kind: 'bevel', bevelStyle, size, strength })
    for (let pass = 0; pass < 2; pass++) {
      d = again(d)
      const l = row(d, id)
      assert.equal(l.effects.bevel.strength, strength)
      assert.equal(l.effects.bevel.size.value, size)
      const old = view(legacyEntries(l.styleOrigin.legacy).rows.get('bevl'))
      assert.equal(old.getUint32(20), Math.floor(depth * 65536))
      assert.equal(old.getUint32(24), Math.floor(blur * 65536))
      if (!pass) {
        // Simulate a source written by the old ratio-based encoder.
        old.setUint32(20, Math.floor(0.25 * 65536))
        act(d, { op: 'effect', id, kind: 'bevel', angle: 142 })
      }
    }
  }
})
const shadows = (l) => descriptorRows(load(l).at('dropShadowMulti')).map(({ d }) => d)
function example(many = true) {
  const d = createDocument(50, 40)
  const id = card(d)
  act(d, withFx(id, { size: 3, opacity: 0.76543125 }))
  if (many) act(d, withFx(id, { size: 7, index: 1, opacity: 0.3141592 }))
  const l = row(d, id)
  const a = readDescriptor(encodedStyles(l.effects))
  const extra = (s, i) =>
    mod(s, {
      testVendor: mark(10 + i),
      'Clr ': child(s, 'Clr ', (c) => mod(c, { testVendor: mark(20 + i) })),
    })
  const changes = { testVendor: mark(42) }
  if (many) {
    const field = a.at('dropShadowMulti')
    changes.dropShadowMulti = descriptorList(
      field,
      descriptorRows(field).map(({ d }, i) => join([signature('Objc'), extra(d, i)])),
    )
  } else changes.DrSh = child(a, 'DrSh', (s) => extra(s, 0))
  const legacy = row(again(d), id).styleOrigin.legacy.slice()
  view(legacyEntries(legacy).rows.get('dsdw')).setUint32(20, 0x12345678)
  l.styleOrigin = {
    key: many ? 'lmfx' : 'lfx2',
    initial: l.effects,
    body: join([be32(0), mod(a, changes)]),
    legacy,
  }
  return { d: again(d), id }
}
test('native descriptors retain unknown layer, effect, nested color and legacy data through worker and history', async () => {
  const { d, id } = example()
  const before = snapshot(d),
    l = row(before, id)
  act(d, withFx(id, { color: '#1254af', opacity: 0.5712375 }))
  act(d, withFx(id, { index: 1, moveTo: 0 }))
  act(d, withFx(id, { index: 0, duplicate: true }))
  act(d, withFx(id, { index: 1, enabled: false }))
  const { payload, transfer } = await packDocument(d)
  const copy = unpackDocument(structuredClone(payload, { transfer }))
  const result = row(again(copy), id)
  assert.equal(readMark(load(result)), 42)
  assert.deepEqual(shadows(result).map(readMark), [11, 11, 10])
  assert.deepEqual(
    shadows(result).map((v) => readMark(v.at('Clr ').child)),
    [21, 21, 20],
  )
  assert.deepEqual(
    result.effects.dropShadow.map((e) => e.enabled),
    [true, false, true],
  )
  assert.equal(result.effects.dropShadow[2].opacity, 0.5712375)
  assert.equal(view(legacyEntries(result.styleOrigin.legacy).rows.get('dsdw')).getUint32(20), 0x12345678)
  assert.deepEqual(shadows(l).map(readMark), [10, 11])
  assert.equal(l.styleOrigin.order, undefined)
  assert.equal(l.effects.dropShadow[0].opacity, 0.76543125)
  act(d, withFx(id, { remove: true }))
  act(d, withFx(id, { remove: true }))
  const one = row(again(d), id)
  assert.deepEqual(shadows(one).map(readMark), [10])
  assert.equal(one.effects.dropShadow[0].size.value, 3)
})
test('promotion from a native single to a list preserves the first descriptor and isolates a new slot', () => {
  const { d, id } = example(false)
  act(d, withFx(id, { index: 1, size: 14 }))
  const out = row(again(d), id),
    s = shadows(out)
  assert.equal(out.styleOrigin.key, 'lmfx')
  assert.equal(readMark(s[0]), 10)
  assert.equal(s[1].at('testVendor'), undefined)
  act(d, withFx(id, { index: 0, remove: true }))
  const cleared = row(again(d), id)
  assert.equal(load(cleared).at('DrSh').child.at('testVendor'), undefined)
  assert.equal(cleared.effects.dropShadow[0].size.value, 14)
  assert.equal(readMark(load(cleared)), 42)
})
test('master switch, exact global light, scaling, copy, clear and failed transactions preserve independent layers', () => {
  const { d, id } = example()
  const copy = card(d),
    third = card(d)
  function style(action, fields) {
    return act(d, { op: 'layerStyle', action, ...fields })
  }
  act(d, withFx(id, { useGlobalLight: true }))
  style('globalLight', { angle: -44, altitude: 47 })
  style('copy', { sourceId: id, ids: [copy, third] })
  style('visibility', { ids: [id, copy], visible: false })
  style('scale', { id: copy, factor: 1.5 })
  act(d, withFx(copy, { index: 1, distance: 27 }))
  act(d, withFx(third, { index: 1, moveTo: 0 }))
  let out = again(d)
  assert.equal(out.globalAngle, -44)
  assert.equal(out.globalAltitude, 47)
  assert.equal(row(out, id).effects.disabled, true)
  assert.equal(row(out, copy).effects.disabled, true)
  assert.equal(row(out, copy).effects.dropShadow[0].size.value, 4.5)
  assert.equal(row(out, id).effects.dropShadow[0].size.value, 3)
  assert.deepEqual(shadows(row(out, third)).map(readMark), [11, 10])
  assert.deepEqual(shadows(row(out, copy)).map(readMark), [10, 11])
  const ref = row(d, id)
  assert.throws(() => style('clear', { ids: [id, 123456789] }), /找不到/)
  assert.equal(row(d, id), ref)
  assert.throws(() => act(d, withFx(id, { remove: true, moveTo: 0 })), /分步/)
  assert.throws(() => act(d, withFx(id, { moveTo: 2 })), /整数/)
  assert.throws(() => style('globalLight', { angle: 10, id }), /不支持/)
  assert.throws(() => style('scale', { id, factor: 0 }), /数值/)
  assert.throws(() => style('visibility', { id, visible: 1 }), /可见性/)
  style('clear', { ids: [id, copy] })
  out = again(d)
  assert.equal(row(out, id).effects, undefined)
  assert.equal(row(out, copy).effects, undefined)
  assert.equal(row(out, third).effects.dropShadow.length, 2)
})
test('save audit rejects a different list, disabled switch or shadow parameter even when content is hidden', () => {
  const { d, id } = example()
  const saved = openDocument(saveDocument(d))
  const l = row(saved, id)
  l.effects.dropShadow.reverse()
  assert.match(structureDifferences(d, saved).issues[0].field, /effects.dropShadow/)
  l.effects.dropShadow.reverse()
  l.effects.disabled = true
  assert.equal(structureDifferences(d, saved).issues[0].field, 'effects.disabled')
  l.effects.disabled = false
  l.effects.dropShadow[1].opacity -= 0.00001
  assert.match(structureDifferences(d, saved).issues[0].field, /opacity/)
})
test('an ambiguous native record blocks style serialization and the next write works normally', () => {
  const { d, id } = example()
  const broken = snapshot(d)
  row(broken, id).styleOrigin = { ...row(d, id).styleOrigin, ambiguous: true }
  act(broken, withFx(id, { color: '#7788cc' }))
  assert.throws(() => saveDocument(broken), /存在多份样式记录/)
  act(d, withFx(id, { size: 14 }))
  assert.equal(row(again(d), id).effects.dropShadow[0].size.value, 14)
})
