import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyOperation as edit,
  locate,
  openDocument as open,
  saveDocument as save,
} from '../core/document.js'
import { stackClasses } from '../core/atn-dictionary.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { readDescriptor } from '../core/descriptor-bytes.js'
import { smartInfo } from '../core/smart.js'
import { sourceCanvas, openContents, updateContents } from '../core/smart-contents.js'
import { stackRecipe } from '../core/stack-resource.js'
import { observations, statisticalFixture } from './stack-fixture.js'
import { renderStack } from '../core/stack-statistics.js'
import { stackRenderer } from '../core/stack-native-pixels.js'
import { straightData } from '../core/precision.js'
import { sceneLab } from '../core/stack-native-ink.js'

const layer = (d, id) => locate(d, id).l
const px = (c, x = 8, y = 6) => Array.from(c.getContext('2d').getImageData(x, y, 1, 1).data)
function placement(d) {
  const id = edit(d, { op: 'convertSmart', ids: d.layers.map((l) => l.id) })
  return { id, d }
}
const fresh = (d) => verifySaved(d, save(d))
function tagged(b, key) {
  const block = scanPSD(b)
    .records.find((r) => r.keys.includes(key))
    .blocks.find((t) => t.key === key)
  return b.subarray(block.data, block.end)
}
const renderer = (b) => readDescriptor(tagged(b, 'SoLd'), 8)
function assertMode(d, code, psb = false) {
  const b = save(d, { psb }),
    desc = renderer(b),
    legacy = tagged(b, 'PlLd')
  const type = code ? 3 : 2
  assert.equal(desc.at('Type').payload[3], type)
  assert.equal(legacy[9 + legacy[8] + 15], type)
  if (code) {
    assert.equal(String.fromCharCode(...desc.at('evid').payload), code)
    assert.equal(String.fromCharCode(...desc.at('Impr').payload.slice(-8, -4)), code)
  } else {
    assert.equal(desc.at('evid'), undefined)
    assert.equal(desc.at('Impr'), undefined)
  }
  const copy = open(b)
  assert.equal(copy.layers[0].placedLayer.stackMode, stackClasses[code])
  assert.equal(copy.psb, psb)
  assert.deepEqual(copy.assets[0].data, d.assets[0].data)
  assert.equal(stackRecipe(copy.assets[0].data), undefined)
  assert.deepEqual(save(copy), b)
}
test('all 11 native renderer codes survive fresh construction, layer record edits and PSD to PSB conversion', () => {
  for (const [code, mode] of Object.entries(stackClasses)) {
    const { id, d } = placement(observations(8))
    const original = d.assets[0].data
    edit(d, { op: 'stackMode', id, mode })
    assertMode(d, code)
    const next = fresh(d)
    const info = smartInfo(next, next.layers[0]).stack
    assert.equal(info.storage, 'photoshop')
    assert.equal(info.mode, mode)
    const oldFields = renderer(save(next))
    edit(next, { op: 'stackMode', id, mode: mode === 'median' ? 'maximum' : 'median' })
    const b = save(next)
    const fields = renderer(b)
    for (const old of oldFields.items) {
      if (!['evid', 'Type', 'Nm  ', 'Impr'].includes(old.key))
        assert.deepEqual(fields.at(old.key).bytes, old.bytes, old.key)
    }
    assertMode(next, mode === 'median' ? 'maxx' : 'medn', true)
    const plain = fresh(next)
    edit(plain, { op: 'stackMode', id, mode: 'none' })
    assertMode(plain)
    assert.deepEqual(plain.assets[0].data, original)
  }
})
test('one plain, one median and one maximum share a child; hiding a source frame refreshes all three', async () => {
  const { id, d } = placement(observations())
  const median = edit(d, { op: 'duplicate', id })
  const max = edit(d, { op: 'duplicate', id })
  const data = d.assets[0].data
  edit(d, { op: 'stackMode', id: median, mode: 'median' })
  edit(d, { op: 'stackMode', id: max, mode: 'maximum', scope: 'instance' })
  const p = fresh(d)
  assert.equal(p.assets.length, 1)
  assert.deepEqual(data, p.assets[0].data)
  const codes = [id, median, max].map((i) => layer(p, i).placedLayer.stackMode)
  assert.deepEqual(codes, [undefined, 'median', 'maximum'])
  for (const i of [median, max, id, median]) {
    const l = layer(p, i)
    assert.deepEqual(px(await sourceCanvas(p, l)), px(l.canvas))
  }
  const { doc, file } = await openContents(p, layer(p, max))
  assert.equal(doc.layers.length, 7)
  assert.equal(doc.stackEdit.storage, 'photoshop')
  edit(doc, { op: 'set', id: doc.layers.at(-1).id, visible: false })
  edit(p, updateContents(median, doc, file))
  const r = fresh(p)
  assert.equal(r.assets.length, 1)
  assert.notDeepEqual(r.assets[0].data, data)
  assert.deepEqual(
    [id, median, max].map((i) => layer(r, i).placedLayer.stackMode),
    codes,
  )
  assert.deepEqual(
    [id, median, max].map((i) => px(layer(r, i).canvas)[0]),
    [132, 74, 132],
  )
  assert.deepEqual(
    [id, median, max].map((i) => px(layer(r, i).canvas)[1]),
    [123, 181, 241],
  )
  edit(r, { op: 'stackMode', id: median, mode: 'none', scope: 'instance' })
  assert.equal(r.assets.length, 1)
  assert.equal(layer(r, max).placedLayer.stackMode, 'maximum')
  edit(r, { op: 'stackMode', id, mode: 'mean', scope: 'all' })
  assert.ok(fresh(r).layers.every((l) => l.placedLayer.stackMode === 'mean'))
})
test('recipe/native migrations preserve originals and reject unsupported or ambiguous placements', () => {
  const d = fresh(statisticalFixture('percentile'))
  const id = d.layers[0].id
  assert.throws(() => edit(d, { op: 'stackMode', id, mode: 'count', storage: 'photoshop' }), /标准模式/)
  assert.throws(() => edit(d, { op: 'stackMode', id, mode: 'mean', gain: 2, storage: 'photoshop' }), /增益/)
  assert.throws(() => edit(d, { op: 'stackMode', id, mode: 'mean', storage: 'unrecognized' }), /未知堆栈/)
  edit(d, { op: 'stackMode', id, mode: 'mean', storage: 'photoshop' })
  assertMode(d, 'avrg')
  const c = fresh(d)
  assert.equal(open(c.assets[0].data).layers.length, 7)
  const clone = edit(c, { op: 'duplicate', id })
  edit(c, { op: 'stackMode', id: clone, mode: 'mean', gain: 2 })
  const r = fresh(c)
  assert.equal(r.assets.length, 2)
  assert.equal(smartInfo(r, layer(r, clone)).stack.storage, 'layered')
  assert.equal(smartInfo(r, layer(r, id)).stack.storage, 'photoshop')
  assert.equal(layer(r, clone).placedLayer.type, 'raster')
  const b = save(d).slice()
  renderer(b).at('evid').payload[0] ^= 1
  const locked = open(b)
  assert.ok(smartInfo(locked, locked.layers[0]).stack.error)
  assert.throws(() => edit(locked, { op: 'stackMode', id, mode: 'minimum' }), /渲染参数/)
  assert.deepEqual(save(locked), b)
  edit(locked, { op: 'set', id, name: 'Preserved' })
  assert.deepEqual(tagged(save(locked), 'SoLd'), tagged(b, 'SoLd'))
})
test('native alpha cutoff, empty HDR samples and signed moments follow Photoshop controls without NaNs', () => {
  const d = observations(32)
  const src = d.layers[0]
  for (const l of d.layers) l.hidden = l !== src
  src.opacity = 0.49
  for (const mode of Object.values(stackClasses)) {
    const { canvas, count } = renderStack(d, { mode }, { native: true })
    assert.equal(count, 0)
    assert.deepEqual(Array.from(straightData(canvas).data.slice(0, 4)), [0, 0, 0, 1])
  }
  src.opacity = 0.51
  assert.ok(renderStack(d, { mode: 'mean' }, { native: true }).count > 0)
  const run = (mode, v) =>
    stackRenderer({ depth: 32, mode: 'Grayscale' }, mode).compute([v], v.length, [0, 0])[0]
  assert.equal(run('kurtosis', [0, 1e-4]), 0)
  assert.ok(Math.abs(run('kurtosis', [0, 2e-4]) - 0.5) < 1e-7)
  assert.equal(run('skewness', [0, 0, 1e-8]), 0)
  assert.ok(Math.abs(run('skewness', [0, 0, 2e-8]) - 1 / Math.sqrt(3)) < 0.00001)
  const v = sceneLab(7.75, 0.33, 0.33, [])
  assert.ok(v.every(Number.isFinite))
  const black = sceneLab(0, 0, 0, [])
  assert.deepEqual(black, [0, 0, 0])
})
