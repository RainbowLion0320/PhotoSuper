import test from 'node:test'
import { localCMYK as file } from './local-cmyk.js'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import '../cli/engine.js'
import {
  applyOperation as edit,
  saveDocument,
  openDocument,
  createDocument,
  imageDocument,
  locate,
  flatten,
  snapshot,
  renderDocument,
} from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { samplePlan, changeCoverage } from '../core/mode-samples.js'
import { verifySaved, auditCanvases } from '../core/audit.js'
import { plateSamples } from '../core/channels.js'
import { maxSample } from '../core/channel-bytes.js'
import { maskSamples, filterSource } from '../core/filter-resources.js'
import { profileOf } from '../core/color-profile.js'
import { makeModeCopy } from '../app/background-save.js'
import { trial } from '../app/canvas-actions.js'

const output = (d) => verifySaved(d, saveDocument(d))
const mode = (d, mode, depth, extra) => edit(d, { op: 'convertMode', mode, depth, ...extra })
const layer = (d, id) => locate(d, id).l
function fixture(psb = false) {
  const child = createDocument(12, 7, '#c58422')
  edit(child, { op: 'ellipse', x: 2, y: 1, width: 8, height: 6, color: '#f125ba' })
  const src = createDocument(35, 26, '#672548', { psb })
  const rect = { x: 1, y: 2, width: 6, height: 4 }
  const smart = edit(src, {
    op: 'placeSmart',
    canvas: renderDocument(child),
    data: saveDocument(child),
    filename: 'ink.psd',
    x: 1,
    y: 2,
  })
  edit(src, { op: 'smartFilter', id: smart, kind: 'gaussian blur', params: { radius: 1.5 }, selection: rect })
  const text = edit(src, { op: 'text', text: '字ABC', size: 7, x: 0, y: 11 })
  edit(src, { op: 'mask', id: text, ...rect })
  edit(src, { op: 'group', ids: [text, smart], name: '版式' })
  edit(src, { op: 'channel', action: 'add', name: '版 1', kind: 'spot', color: '#2244aa', value: 88 })
  edit(src, { op: 'channel', action: 'add', name: 'alpha', selection: rect })
  return { src, text, smart }
}

for (const [space, depth] of [
  ['RGB', 16],
  ['CMYK', 16],
  ['Lab', 8],
  ['Lab', 16],
  ['Grayscale', 32],
  ['RGB', 32],
  ['Grayscale', 8],
]) {
  test(
    'native mode ' +
      space +
      '/' +
      depth +
      ' keeps layered type, effects, sources and mask coverage through a second edit',
    () => {
      const { src, text, smart } = fixture(depth === 16)
      const d = output(src),
        before = saveDocument(d)
      const base = scanPSD(before)
      const a = plateSamples(d, 0),
        b = plateSamples(d, 1)
      edit(d, { op: 'editText', id: text, text: 'A 1' })
      edit(d, { op: 'select', kind: 'ellipse', x: 4, y: 3, width: 8, height: 6 })
      const selected = d.selection
      const snap = snapshot(d)
      mode(d, space, depth)
      assert.equal(d.selection, selected)
      assert.equal(layer(d, text).text.text, 'A 1')
      assert.equal(d.psb, depth === 16)
      assert.equal(d.mode, space)
      assert.equal(d.depth, depth)
      assert.equal(d.layers.length, 2)
      assert.equal(d.plates[0].kind, 'spot')
      assert.deepEqual(plateSamples(d, 0), changeCoverage(a, 8, depth))
      assert.deepEqual(plateSamples(d, 1), changeCoverage(b, 8, depth))
      const bytes = saveDocument(d)
      const s = scanPSD(bytes)
      assert.equal(s.active?.key, depth === 8 ? undefined : 'Lr' + depth)
      assert.deepEqual(
        s.records.map((r) => r.id),
        base.records.map((r) => r.id),
      )
      const saved = output(d)
      const l = layer(saved, smart)
      assert.equal(l.filterInput.depth, depth)
      assert.equal(l.filterPixels.depth, depth)
      assert.equal(maskSamples(l.filterPixels)[2 * 35 + 2], maxSample(depth))
      assert.equal(maskSamples(l.filterPixels)[0], 0)
      assert.ok(filterSource(saved, l.filterInput).canvas)
      assert.deepEqual(
        l.placedLayer.filter.list.map((f) => f.type),
        layer(snap, smart).placedLayer.filter.list.map((f) => f.type),
      )
      assert.deepEqual(saved.assets[0].data, snap.assets[0].data)
      assert.equal(auditCanvases(d, 'edits').a.width, d.width)
      edit(saved, { op: 'smartFilter', id: smart, action: 'update', index: 0, params: { radius: 2.4 } })
      edit(saved, { op: 'editText', id: text, text: 'B 2' })
      const last = output(saved)
      assert.equal(layer(last, text).text.text, 'B 2')
      assert.ok(layer(last, text).mask)
      assert.equal(snap.depth, 8)
      assert.equal(snap.mode, 'RGB')
    },
  )
}
test('coverage stays linear, neutral Lab does not drift and HDR mapping is independent of layer order', () => {
  const i = Uint8Array.of(0, 1, 32, 128, 244, 255)
  const p = samplePlan({ mode: 'RGB', depth: 8 }, { mode: 'RGB', depth: 32 })
  const hdr = p.colors([i, i, i], 6, 1)
  assert.ok(Math.abs(hdr[0][3] - (128 / 255) ** 2.2) < 1e-6)
  assert.equal(p.coverage(i)[3], Math.fround(128 / 255))
  const back = samplePlan({ mode: 'RGB', depth: 32 }, { mode: 'RGB', depth: 8 })
  assert.deepEqual(back.colors(hdr, 6, 1)[0], i)
  for (const toning of ['exposure', 'compress', 'equalize', 'local']) {
    const plan = samplePlan({ mode: 'RGB', depth: 32 }, { mode: 'RGB', depth: 16 }, { toning })
    const a = Float32Array.of(0, 0.1, 0.5, 1, 4, 9)
    const [r, g, b] = plan.colors([a, a, a], 6, 1)
    assert.equal(r[0], 0)
    assert.deepEqual(r, g)
    assert.deepEqual(r, b)
    if (toning !== 'exposure') assert.ok(r[3] < r[5])
  }
  const lab = samplePlan({ mode: 'Lab', depth: 8 }, { mode: 'Lab', depth: 16 })
  assert.equal(lab.colors([i, i, i], 6, 1)[1][3], 32768)
})
test('copy keeps auxiliary spot data, removes hidden layers and yields writable flat transparency', async () => {
  const { src } = fixture()
  edit(src, { op: 'set', id: src.layers[0].id, visible: false })
  mode(src, 'Grayscale', 16, { flatten: true })
  const re = output(src)
  assert.equal(re.layers.length, 1)
  assert.equal(re.assets.length, 0)
  assert.equal(re.plates.length, 2)
  assert.equal(re.plates[0].kind, 'spot')
  assert.equal(scanPSD(saveDocument(re)).hasMergedAlpha, true)
  assert.equal(renderDocument(re).getContext('2d').getImageData(30, 21, 1, 1).data[3], 0)
  const child = imageDocument(renderDocument(re))
  mode(child, 'Lab', 16)
  assert.equal(output(child).depth, 16)
  const result = await trial('[{"op":"convertMode","mode":"Lab","depth":16}]', createDocument(7, 9))
  assert.ok(result)
})
test('mode validation, permission boundaries, failed commands and no-op saves', async () => {
  const { src } = fixture()
  const d = output(src),
    original = saveDocument(d)
  for (const params of [
    {},
    { mode: 'RGB', profile: 'sgray' },
    { mode: 'CMYK', depth: 32 },
    { mode: 'RGB', toning: 'local' },
    { depth: 16, profile: 'cmyk-view' },
    { mode: 'HSV' },
  ])
    assert.throws(() => edit(d, { op: 'convertMode', ...params }))
  await assert.rejects(() => trial('[{"op":"convertMode","mode":"RGB","profileFile":"a.icc"}]', d), /CLI/)
  assert.equal(saveDocument(d), original)
  mode(d, 'RGB', 8)
  assert.equal(saveDocument(d), original)
  assert.equal(d.conversion, undefined)
  const result = await makeModeCopy(d, null, {
    op: 'convertMode',
    mode: 'RGB',
    profile: 'display-p3',
    depth: 16,
  })
  assert.equal(openDocument(result.bytes).profile.id, 'display-p3')
  assert.equal(d.profile, undefined)
})
for (const psb of [false, true])
  test('8-bit to 16-bit to 8-bit leaves every color, alpha, spot and mask sample intact ' + psb, () => {
    const { src } = fixture(psb)
    const original = output(src)
    const d = snapshot(original)
    mode(d, 'RGB', 16)
    mode(d, 'RGB', 8)
    const saved = output(d)
    assert.deepEqual(plateSamples(original, 0), plateSamples(saved, 0))
    const pixels = (c) => c?.getContext('2d').getImageData(0, 0, c.width, c.height).data
    assert.deepEqual(pixels(original.composite), pixels(saved.composite))
    const rows = flatten(saved.layers)
    for (const [i, l] of flatten(original.layers).entries()) {
      assert.deepEqual(pixels(l.canvas), pixels(rows[i].canvas))
      assert.deepEqual(pixels(l.mask?.canvas), pixels(rows[i].mask?.canvas))
    }
  })
test(
  'local CMYK output uses a bidirectional device profile without replacing black on depth changes',
  { skip: !existsSync(file) },
  () => {
    const src = createDocument(6, 5, '#aa8459')
    mode(src, 'CMYK', 16, { profileData: readFileSync(file) })
    assert.equal(src.profile.mode, 'CMYK')
    mode(src, 'CMYK', 8)
    assert.equal(output(src).profile.mode, 'CMYK')
    mode(src, 'RGB', 8)
    assert.equal(src.profile, profileOf('srgb'))
  },
)
