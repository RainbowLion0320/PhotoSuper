import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  applyOperation as op,
  createDocument,
  saveDocument,
  openDocument,
  renderDocument,
  snapshot,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { calculateRepair } from '../core/repair-calc.js'
import { sourceReader } from '../core/retouch-source.js'

const at = (d, x, y) => [...renderDocument(d).getContext('2d').getImageData(x, y, 1, 1).data]
const background = [18, 52, 86, 255]
const red = [255, 34, 17, 255]
const blue = [16, 90, 204, 255]
const region = { x: 10, y: 10, width: 16, height: 20 }
function make() {
  const d = createDocument(90, 60, '#123456')
  const id = d.layers[0].id
  op(d, { op: 'fill', id, color: '#ff2211', selection: region })
  op(d, { op: 'fill', id, color: '#105acc', selection: { ...region, x: 50 } })
  return { d, id }
}
const save = (d) => {
  const data = saveDocument(d)
  verifySaved(d, data)
  return openDocument(data)
}
test('Overlapping move reads the immutable source, heals the hole, moves the selection and preserves all earlier states', () => {
  const { d, id } = make()
  op(d, { op: 'select', kind: 'rectangle', ...region })
  const old = snapshot(d)
  for (const output of ['current', 'duplicate', 'new']) {
    const t = snapshot(d)
    const result = op(t, {
      op: 'repair',
      action: 'move',
      id,
      offset: [9, 1],
      colorAdapt: 0,
      method: 'smooth',
      output,
    })
    assert.equal(result === id, output === 'current')
    assert.equal(t.layers.length, output === 'current' ? 1 : 2)
    assert.deepEqual(t.selection, { ...region, x: 19, y: 11 })
    assert.deepEqual(t.previousSelection, d.selection)
    const reopened = save(t)
    for (const doc of [t, reopened]) {
      assert.deepEqual(at(doc, 13, 16), background)
      assert.deepEqual(at(doc, 19, 17), red)
      assert.deepEqual(at(doc, 32, 17), red)
      assert.deepEqual(at(doc, 58, 19), blue)
    }
    if (output !== 'current') assert.equal(t.layers[0].canvas, d.layers[0].canvas)
  }
  assert.deepEqual(at(old, 13, 16), red)
  assert.deepEqual(at(d, 33, 16), background)
})
test('Patch samples +offset and extend copies by +offset. Fractional coverage multiplies opacity and rejects out-of-bounds moves', () => {
  const { d, id } = make()
  op(d, { op: 'select', kind: 'rectangle', ...region })
  op(d, { op: 'select', kind: 'feather', radius: 2 })
  const percent = d.selection.mask[(15 - d.selection.y) * d.selection.width + 10 - d.selection.x]
  op(d, { op: 'repair', id, action: 'patch', colorAdapt: 0, offset: [40, 0], opacity: 0.6 })
  const p = d.layers[1]
  const a = p.canvas.getContext('2d').getImageData(10 - p.left, 15 - p.top, 1, 1).data
  assert.equal(a[3], Math.round(percent * 0.6))
  assert.ok(Math.abs(a[2] - 204) < 3)
  const old = saveDocument(d)
  assert.throws(
    () => op(d, { op: 'repair', id, action: 'move', offset: [105, 100], method: 'smooth' }),
    /超出画布/,
  )
  assert.deepEqual(saveDocument(d), old)
  op(d, {
    op: 'repair',
    id,
    action: 'extend',
    colorAdapt: 0,
    sample: 'current',
    selection: region,
    offset: [-14, -14],
  })
  const result = save(d)
  assert.deepEqual(at(result, 0, 0), red)
  assert.deepEqual(at(result, 11, 0), red)
  assert.deepEqual(at(result, 12, 0), background)
  assert.deepEqual(at(result, 58, 17), blue)
})
test('A one-pixel custom area and a stored alpha channel bound all texture samples including a scaled, rotated and mirrored search', () => {
  const { d, id } = make()
  op(d, { op: 'select', kind: 'rectangle', ...region, x: 50 })
  op(d, { op: 'saveSelection', name: 'Donor' })
  op(d, { op: 'select', kind: 'rectangle', ...region })
  for (const method of ['auto', 'texture'])
    for (const source of [{ sourceChannel: 0 }, { sourceArea: { x: 54, y: 12, width: 1, height: 1 } }]) {
      const t = snapshot(d)
      op(t, {
        op: 'repair',
        action: 'fill',
        id,
        method,
        rotation: 'full',
        mirror: true,
        scale: true,
        seed: 14,
        colorAdapt: 0,
        ...source,
      })
      const a = save(t)
      const data = renderDocument(a).getContext('2d').getImageData(10, 10, 16, 20).data
      for (let i = 0; i < data.length; i += 4) assert.deepEqual([...data.subarray(i, i + 4)], blue)
      assert.deepEqual(at(a, 9, 10), background)
    }
})
test('Custom reference layers allow a completely selected canvas, including collocated samples', () => {
  const d = createDocument(40, 40, '#123456')
  const id = d.layers[0].id
  const sourceId = op(d, { op: 'rect', name: 'Source', x: 0, y: 0, width: 40, height: 40, color: '#105acc' })
  op(d, { op: 'set', id: sourceId, visible: false })
  op(d, { op: 'select', kind: 'all' })
  op(d, { op: 'repair', action: 'fill', id, sourceId, method: 'texture', colorAdapt: 0 })
  assert.deepEqual(at(save(d), 30, 20), blue)
})
test('A failed fill does not fall back to another region or silently produce an empty layer', () => {
  const { d, id } = make()
  const source = saveDocument(d)
  const base = { op: 'repair', action: 'fill', id, selection: region }
  for (const opt of [
    { selection: null },
    { sourceArea: region },
    { sourceChannel: 9 },
    { selection: { x: -100, y: -100, width: 2, height: 4 } },
    { output: 'oops' },
    { method: 'haze' },
    { structure: 2 },
    { opacity: 0 },
    { offset: [300, 0], action: 'patch' },
    { offset: [0.1, 1], action: 'patch' },
    { action: 'move', offset: [0, 0] },
    { action: 'extend' },
    { sourceId: 13 },
  ]) {
    assert.throws(() => op(d, { ...base, ...opt }), JSON.stringify(opt))
    assert.deepEqual(saveDocument(d), source)
  }
  d.layers[0].locked = true
  assert.throws(() => op(d, { ...base, output: 'current' }), /锁定/)
  op(d, { ...base, output: 'new', method: 'smooth' })
  assert.deepEqual(at(d, 15, 16), background)
})
test('Color adaptation matches a background ramp at the rim and protects contrasting details', () => {
  const d = createDocument(150, 50, '#000000')
  const g = d.layers[0].canvas.getContext('2d')
  for (let x = 0; x < 150; x++) {
    g.fillStyle = 'rgb(' + x + ',110,85)'
    g.fillRect(x, 0, 1, 50)
  }
  g.fillStyle = '#ff2211'
  g.fillRect(21, 11, 18, 18)
  const s = { x: 16, y: 6, width: 28, height: 28 }
  const args = { action: 'move', offset: [80, 0], method: 'smooth', colorAdapt: 0.1 }
  const plan = calculateRepair(d, s, args, sourceReader(d.layers[0]))
  assert.equal(plan.fields.length, 2)
  op(d, { op: 'repair', id: d.layers[0].id, selection: s, ...args })
  const a = save(d)
  for (const x of [20, 24, 97, 99, 120]) assert.ok(Math.abs(at(a, x, 23)[0] - x) <= 1)
  assert.deepEqual(at(a, 108, 23), red)
})
