import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  openDocument as open,
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  renderDocument,
  flatten,
  snapshot,
} from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { resources } from '../core/resources.js'
import { verifySaved } from '../core/audit.js'
import { originalPlane } from '../core/channels.js'
import { assetById } from '../core/linked-data.js'
import { openContents, updateContents } from '../core/smart-contents.js'
import { protectedCopy, protectionPlan } from '../core/protected-copy.js'
import { photoshopRisks } from '../core/adjustment-risk.js'
import { adjustmentSource } from '../core/adjustment-source.js'
import { compareCanvases } from '../core/difference.js'
import { renderPrecise } from '../core/compositor.js'
import { modeCopy } from '../app/save-copy.js'

const master = () => create(53, 37, '#3694c9', { depth: 32 })
const switcher = (d, fields = {}) => edit(d, { op: 'adjustment', kind: 'invert', name: 'Inverse', ...fields })
const badge = (d, x = 8) =>
  edit(d, { op: 'rect', x, y: 3, width: 13, height: 14, color: '#f3b441', name: 'Badge' })
const saveBack = (d) => verifySaved(d, save(d))
const object = (d) => d.layers.find((l) => l.placedLayer)
const asset = (d) => assetById(d, object(d).placedLayer.id)
const source = (d) => open(adjustmentSource(asset(d).data))
const submit = (d, fields = {}) =>
  modeCopy(d, { op: 'saveVersion', psb: true, protectAdjustments: true, ...fields })
const delta = (a, b) => compareCanvases(renderDocument(a), renderDocument(b)).max
test('translucent Lab and CMYK adjustments retain straight plates under editable glyphs', () => {
  for (const mode of ['Lab', 'CMYK'])
    for (const depth of [8, 16]) {
      const d = create(144, 84, '#237fbd', { mode, depth })
      edit(d, { op: 'rect', x: 8, y: 6, width: 58, height: 39, color: '#c65c31' })
      edit(d, { op: 'adjustment', kind: 'vibrance', settings: { vibrance: 58 } })
      const id = edit(d, {
        op: 'text',
        text: 'EDIT',
        font: 'ArialMT',
        x: 12,
        y: 72,
        size: 21,
        color: '#f4eadf',
      })
      const edited = saveBack(d)
      edit(edited, { op: 'set', id: 1, opacity: 0.59 })
      edit(edited, { op: 'mapFonts', ids: [id], mapping: [{ from: 'ArialMT', to: 'Arial-BoldMT' }] })
      const layered = saveBack(edited)
      const protectedDoc = saveBack(protectedCopy(layered).doc)
      const plates = renderPrecise(edited, true)
      for (const current of [layered, { ...layered, recompose: true }, protectedDoc, { ...protectedDoc, recompose: true }]) {
        assert.equal(delta(edited, current), 0, mode + depth)
        assert.deepEqual(renderPrecise(current, true), plates)
      }
    }
})
test('a protected prefix includes hidden nested and locked layers, clips and extended links', () => {
  const d = master()
  const id = switcher(d)
  const g = edit(d, { op: 'group', ids: [id], name: 'Hidden' })
  edit(d, { op: 'set', id: g, visible: false })
  const above = badge(d)
  edit(d, { op: 'set', id: above, clipping: true })
  const linked = badge(d, 25)
  edit(d, { op: 'layerOptions', ids: [1, linked], link: 'link' })
  edit(d, { op: 'layerOptions', id: g, protect: { all: true } })
  const last = badge(d, 36)
  const original = save(d),
    doc = open(original)
  const plan = protectionPlan(doc)
  assert.equal(plan.count, 4)
  assert.equal(plan.embeddedLayers, 5)
  assert.equal(plan.remainingLayers, 1)
  assert.equal(plan.photoshop[0].visible, false)
  const copy = submit(doc, { preview: true })
  assert.equal(copy.protection.display.changed, 0)
  assert.equal(copy.protection.cached, false)
  assert.ok(!copy.review.peakMap.data.some(Boolean))
  assert.deepEqual(copy.review.before, copy.review.after)
  const saved = open(copy.bytes)
  assert.deepEqual(photoshopRisks(saved), [])
  assert.equal(saved.layers[1].id, last)
  assert.equal(saved.layers[1].name, 'Badge')
  const child = source(saved)
  assert.equal(child.layers[1].children[0].id, id)
  assert.equal(child.layers[1].hidden, true)
  assert.equal(child.layers[1].locked, true)
  assert.equal(child.layers[2].clipping, true)
  assert.ok(child.layers[0].linkGroup)
  assert.equal(child.layers[0].linkGroup, child.layers[3].linkGroup)
  assert.deepEqual(save(doc), original)
  assert.throws(() => edit(doc, { op: 'convertSmart', id: g }), /锁定/)
  assert.deepEqual(save(doc), original)
})
test('the clipping boundary and shared embedded instances stay together without copying unrelated metadata', () => {
  const d = master()
  const inner = create(21, 21, '#e8e93f')
  const insert = (name) =>
    edit(d, {
      op: 'placeSmart',
      name,
      filename: name + '.psd',
      canvas: renderDocument(inner),
      data: save(inner),
      x: 2,
      y: 3,
    })
  const assetA = insert('first')
  const risk = switcher(d)
  const clipped = badge(d)
  edit(d, { op: 'set', id: clipped, clipping: true })
  assert.equal(protectionPlan(d).count, 4)
  const twin = edit(d, { op: 'duplicate', id: assetA })
  edit(d, { op: 'move', id: twin, x: 18, y: 1 })
  edit(d, { op: 'raise', id: twin })
  edit(d, { op: 'raise', id: twin })
  const outside = insert('Unrelated')
  d.xmpPacket = '<?xpacket?><x:xmpmeta xmlns:x="adobe:ns:meta/"><test>OUTSIDE_ONLY</test></x:xmpmeta>'
  edit(d, { op: 'guide', action: 'add', direction: 'horizontal', location: 5 })
  const doc = saveBack(d)
  const { bytes, protection } = submit(doc)
  assert.equal(protection.remainingLayers, 1)
  const fresh = open(bytes)
  assert.equal(fresh.layers[1].id, outside)
  assert.equal(fresh.assets.length, 2)
  assert.equal(fresh.guides.length, 1)
  const child = source(fresh)
  assert.ok(!Buffer.from(child.original).includes('OUTSIDE_ONLY'))
  assert.equal(child.assets.length, 1)
  const nested = child.layers.filter((l) => l.type === 'smart')
  assert.equal(nested.length, 2)
  assert.equal(nested[0].placedLayer.id, nested[1].placedLayer.id)
  assert.equal(photoshopRisks(child)[0].id, risk)
})
test('opening and updating adjustments regenerates native previews and splitting reveals the true layers', async () => {
  let d = master()
  const id = edit(d, { op: 'adjustment', kind: 'vibrance', settings: { vibrance: 64 } })
  d = saveBack(d)
  badge(d)
  const { protection, bytes } = submit(d)
  assert.equal(protection.cached, true)
  assert.equal(protection.previews, 1)
  const parent = open(bytes)
  const before = snapshot(parent)
  const placement = object(parent)
  const { doc, file, protectedAdjustments } = await openContents(parent, placement)
  assert.ok(protectedAdjustments)
  assert.equal(doc.layers[1].id, id)
  const wrapper = open(file.data)
  assert.equal(wrapper.layers[0].type, 'smart')
  assert.ok(wrapper.layers[0].hidden)
  assert.equal(wrapper.layers[1].type, 'pixel')
  assert.equal(delta(doc, wrapper), 0)
  edit(doc, { op: 'editAdjustment', kind: 'vibrance', id, settings: { vibrance: -82 } })
  edit(parent, updateContents(placement.id, doc, file))
  const updated = saveBack(parent)
  assert.ok(delta(updated, before) > 10)
  assert.equal(source(updated).layers[1].adjustment.vibrance, -82)
  assert.equal(source(before).layers[1].adjustment.vibrance, 64)
  assert.deepEqual(save(before), bytes)
  edit(updated, { op: 'smartToLayers', id: placement.id, keepOriginal: false })
  const again = saveBack(updated)
  assert.equal(photoshopRisks(again).length, 1)
  assert.equal(flatten(again.layers).find((l) => l.adjustment).adjustment.vibrance, -82)
  assert.equal(object(again), undefined)
  assert.equal(again.layers.at(-1).name, 'Badge')
})
test('native comp IDs select the correct preview after deduplication and external parent saves', async () => {
  let d = master()
  const a = switcher(d),
    b = badge(d)
  const comp = (name) => edit(d, { op: 'comp', action: 'add', name, smart: false })
  comp('Front')
  edit(d, { op: 'set', id: a, visible: false })
  edit(d, { op: 'set', id: b, visible: false })
  comp('Back')
  edit(d, { op: 'set', id: b, visible: true })
  comp('Also back')
  d = saveBack(d)
  const input = save(d)
  const { bytes, protection: p } = submit(d)
  assert.equal(p.comps, 3)
  assert.equal(p.previews, 2)
  assert.deepEqual(input, save(d))
  let saved = open(bytes)
  const wrapper = open(asset(saved).data)
  assert.equal(wrapper.layers.length, 3)
  assert.ok(!wrapper.layers.some((l) => l.adjustment))
  assert.deepEqual(
    wrapper.layerComps.list.map((c) => c.name),
    ['Front', 'Back', 'Also back'],
  )
  for (const index of [0, 2, 1, 0, 1, 2]) {
    for (const doc of [saved, d]) edit(doc, { op: 'comp', action: 'apply', index })
    saved = saveBack(saved)
    assert.equal(delta(d, saved), 0)
    const { doc } = await openContents(saved, object(saved))
    assert.equal(doc.layers[1].hidden, index !== 0)
  }
})
test('external preview changes, duplicate stamps and stale resources never overwrite the protected source', async () => {
  const d = master()
  switcher(d)
  const parent = open(submit(d).bytes)
  const file = asset(parent)
  const data = file.data.slice()
  assert.ok(adjustmentSource(data))
  const ordinary = save(d)
  assert.equal(adjustmentSource(ordinary), undefined)
  const modified = new Uint8Array(data)
  modified[modified.length - 1] ^= 1
  assert.throws(() => adjustmentSource(modified), /外部/)
  const tag = resources(data, scanPSD(data)).find((r) => r.id === 4992)
  const unknown = new Uint8Array(data)
  unknown[tag.data + tag.length - 5] = 31
  assert.throws(() => adjustmentSource(unknown), /版本/)
  const actual = open(data)
  edit(actual, { op: 'set', id: actual.layers[1].id, name: 'Layer edited elsewhere' })
  file.data = save(actual)
  await assert.rejects(openContents(parent, object(parent)), /外部/)
  assert.throws(() => edit(parent, { op: 'smartToLayers', id: object(parent).id }), /外部/)
  assert.ok(object(parent))
})
test('unneeded, ambiguous and unsupported deliveries leave the document intact', () => {
  const d = master()
  assert.throws(() => protectedCopy(d), /没有检测到/)
  switcher(d)
  assert.throws(() => submit(d, { appearance: true }), /选择/)
  for (const fields of [
    { frameMode: true },
    { videoMode: true },
    { missingLayers: true },
    { compBlocked: true },
  ]) {
    const invalid = { ...d, ...fields }
    assert.ok(protectionPlan(invalid).blocked)
    assert.throws(() => protectedCopy(invalid))
  }
  edit(d, { op: 'slice', action: 'fromLayer', id: 1 })
  assert.throws(() => protectedCopy(d), /图层切片/)
  assert.equal(photoshopRisks(d).length, 1)
})
for (const [mode, depth] of [
  ['CMYK', 8],
  ['Lab', 16],
  ['RGB', 32],
  ['Grayscale', 16],
])
  test('native ' + mode + depth + ' samples, alpha and spot plates stay in the parent', () => {
    const d = create(69, 43, '#ef7328', { depth, mode })
    edit(d, { op: 'set', id: 1, opacity: 0.72 })
    edit(d, { op: 'mask', id: 1, x: 6, y: 3, width: 49, height: 30 })
    edit(d, { op: 'adjustment', kind: 'vibrance', settings: { vibrance: 57 } })
    if (depth !== 32)
      edit(d, { op: 'channel', action: 'add', kind: 'spot', name: 'Blue', color: '#2951f0', value: 87 })
    edit(d, {
      op: 'channel',
      action: 'add',
      name: 'Selection',
      selection: { x: 3, y: 4, width: 20, height: 22 },
    })
    const input = save(d),
      s = scanPSD(input)
    const { bytes, protection } = submit(open(input))
    const t = scanPSD(bytes)
    assert.equal(t.channels, s.channels)
    assert.equal(t.hasMergedAlpha, true)
    assert.equal(protection.display.max, 0)
    assert.ok(!source(open(bytes)).plates?.length)
    for (let i = 0; i < s.channels; i++)
      assert.deepEqual(originalPlane(bytes, t, i), originalPlane(input, s, i))
  })
