import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mapInkByte, alignedMap } from '../core/map-ink.js'
import { mapInkPlan, mapInkCopy } from '../core/map-handoff.js'
import {
  createDocument,
  saveDocument,
  openDocument,
  applyOperation,
  inspectDocument,
  locate,
} from '../core/document.js'
import { modeCopy } from '../app/save-copy.js'

const kind = 'gradient map'
const effective = (word) => 10000 - Math.floor(((65535 - word) * 10000) / 65535)
test('CMYK grdm alignment is idempotent and preserves the nearest hundredth for every 16-bit word', () => {
  const s = { color: { c: 0, m: 0, y: 0, k: 0 }, location: 0, midpoint: 0.5 }
  const g = { type: kind, gradientType: 'solid', colorStops: [s] }
  for (let n = 0; n <= 65535; n++) {
    s.color.k = n / 257
    const nearest = Math.round((n * 10000) / 65535)
    const change = alignedMap(g)
    assert.equal(!!change, nearest !== effective(n))
    const output = change?.adjustment || g
    const after = Math.round(output.colorStops[0].color.k * 257)
    assert.equal(effective(after), nearest)
    assert.ok(Math.abs(n - after) <= 4)
    assert.equal(alignedMap(output), undefined)
    assert.equal(s.color.k, n / 257)
  }
  for (let i = 0; i <= 10000; i++) {
    const byte = mapInkByte((i * 255) / 10000)
    assert.equal(effective(Math.round(byte * 257)), i)
  }
  assert.equal(alignedMap({ ...g, gradientType: 'noise' }), undefined)
})

test('The save-copy option finds hidden nested maps and leaves masks, RGB records and the editing master intact', () => {
  const d = createDocument(58, 35, '#c63fab', { mode: 'CMYK', depth: 16 })
  const id = applyOperation(d, {
    op: 'adjustment',
    kind,
    name: 'Ink',
    gradient: { stops: [{ color: '#698f5d' }, { color: '#bb30a9' }] },
  })
  applyOperation(d, { op: 'set', id, visible: false })
  const pins = locate(d, id).l.adjustment.colorStops
  pins[0].color = { c: 813 / 257, m: 0, y: 0, k: 0 }
  pins[1].color = { r: 21, g: 47, b: 316 / 257 }
  applyOperation(d, { op: 'group', ids: [id], name: 'Group' })
  const bytes = saveDocument(d),
    doc = openDocument(bytes)
  const plan = mapInkPlan(doc)
  assert.equal(plan.components, 1)
  assert.equal(plan.entries[0].name, 'Ink')
  assert.deepEqual(inspectDocument(doc).compatibility.photoshopInks, plan)
  const o = { op: 'saveVersion', photoshopInks: true, psb: true, photoshop16: true }
  const delivery = modeCopy(doc, o)
  assert.deepEqual(delivery.photoshopInks, plan)
  const e = openDocument(delivery.bytes)
  assert.equal(mapInkPlan(e).components, 0)
  assert.equal(mapInkPlan(doc).components, 1)
  const layer = locate(e, id).l
  assert.equal(layer.hidden, true)
  assert.deepEqual(layer.adjustment.colorStops[1], locate(doc, id).l.adjustment.colorStops[1])
  assert.equal(mapInkCopy(e).doc, e)
  assert.deepEqual(saveDocument(doc), bytes)
  assert.throws(() => modeCopy(doc, { ...o, appearance: true }), /外观副本/)
  assert.throws(() => mapInkCopy(createDocument(20, 20)), /CMYK/)
})
