import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execute } from '../cli/engine.js'
import { validate } from '../cli/schema.js'
import { Workspace } from '../cli/files.js'
import {
  applyOperation as edit,
  locate,
  saveDocument,
  inspectDocument,
  renderDocument,
  snapshot,
} from '../core/document.js'
import { stackSettings, statistic, renderStack } from '../core/stack-statistics.js'
import { stackRecipe, stackInfo } from '../core/stack-resource.js'
import { extractAsset } from '../core/linked-data.js'
import { openContents, updateContents } from '../core/smart-contents.js'
import { actionsFromAtn } from '../core/atn-import.js'
import { exportAtn } from '../core/atn-export.js'
import { stackClasses } from '../core/atn-dictionary.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { resources } from '../core/resources.js'
import { nativeData } from '../core/precision.js'
import { editedPlanes } from '../core/process-pixels.js'
import { observations, statisticalFixture, codes } from './stack-fixture.js'

const saved = (d) => verifySaved(d, saveDocument(d))
const at = (d, id) => locate(d, id).l
const file = (d, id) => extractAsset(d, at(d, id))
const pixel = (canvas, x = 10, y = 8) => Array.from(canvas.getContext('2d').getImageData(x, y, 1, 1).data)
const mode = (d, id) => stackRecipe(file(d, id).data)?.settings.mode
test('integer sRGB stack previews match Photoshop 27.4 control exposures within a code value', () => {
  const reference = {
    standardDeviation: [145, 145, 82],
    variance: [80, 80, 20],
    skewness: [254, 0, 0],
    mean: [96, 159, 72],
  }
  for (const depth of [8, 16]) {
    const doc = observations(depth)
    for (const [mode, rgb] of Object.entries(reference)) {
      const result = pixel(renderStack(doc, { mode }).canvas, 20, 40)
      assert.ok(
        rgb.every((n, i) => Math.abs(n - result[i]) <= 1),
        [depth, mode, result].join(' '),
      )
    }
  }
})
test('stack kernels compute per-channel sample statistics, exclude zero alpha and retain signed HDR', () => {
  const nums = [-4, 2, 2, 5, 7]
  const value = (mode, extra = {}) => statistic(nums.slice(), nums.length, stackSettings({ mode, ...extra }))
  assert.equal(value('mean'), 2.4)
  assert.equal(value('median'), 2)
  assert.equal(value('mad'), 3)
  assert.equal(value('range'), 11)
  assert.ok(Math.abs(value('variance') - 17.3) < 1e-12)
  assert.ok(Math.abs(value('entropy') - (Math.log2(5) - 0.4)) < 1e-12)
  assert.equal(value('percentile', { percentile: 87.5 }), 6)
  const noise = [1, 1, 1, 1, 1, 99]
  assert.equal(statistic(noise, noise.length, stackSettings({ mode: 'sigmaMean' })), 1)
  assert.throws(() => stackSettings({ mode: 'percentile', percentile: 102 }), /100/)
  let seed = 421
  for (let n = 1; n < 76; n++) {
    const values = Array.from({ length: n }, () => (seed = Math.imul(seed, 16807) >>> 0) % 31)
    const sorted = values.slice().sort((a, b) => a - b)
    for (const p of [0, 3, 25, 50, 60, 85, 100]) {
      const pos = (p / 100) * (n - 1),
        t = pos % 1
      const expected = sorted[Math.floor(pos)] * (1 - t) + sorted[Math.ceil(pos)] * t
      assert.ok(
        Math.abs(statistic(values.slice(), n, { mode: 'percentile', percentile: p }) - expected) < 1e-10,
      )
    }
  }
  const d = observations()
  const r = renderStack(d, { mode: 'median' })
  assert.deepEqual(pixel(r.canvas), [74, 181, 72, 255])
  assert.deepEqual(pixel(r.canvas, 38, 4), [52, 203, 52, 255])
  assert.equal(pixel(r.canvas, 94, 40)[3], 0)
  assert.equal(r.count, 90 * 80)
  assert.equal(renderStack(d, { mode: 'summation' }).clipped[1], (90 * 80 - 26 * 20) * 3)
  const hdr = observations(32)
  const high = nativeData(renderStack(hdr, { mode: 'summation' }).canvas)
  assert.ok(high.data[0] > 1)
  assert.equal(high.data[92 * 4 + 3], 0)
  const negative = nativeData(renderStack(hdr, { mode: 'count', offset: -10 }).canvas)
  assert.equal(negative.data[0], -3)
})

test('unmodified channel samples and precision survive a smart-object stack, mode switch and source edit', async () => {
  for (const [color, depth] of [
    ['RGB', 8],
    ['RGB', 16],
    ['RGB', 32],
    ['Grayscale', 16],
    ['CMYK', 8],
    ['Lab', 16],
  ]) {
    const d = observations(depth, color, 3)
    const ids = d.layers.map((l) => l.id)
    const previous = pixel(renderDocument(d))
    const id = edit(d, { op: 'convertSmart', ids })
    const original = await openContents(d, at(d, id))
    const sources = original.doc.layers.map((l) => pixel(l.canvas))
    const session = {}
    edit(d, { op: 'stackMode', id, mode: 'median', storage: 'layered' }, session)
    assert.equal(session.stack.observations, 3)
    const a = saved(d)
    assert.equal(mode(a, id), 'median')
    assert.equal(inspectDocument(a).layers[0].smart.stack.mode, 'median')
    const raw = await openContents(a, at(a, id), undefined, false)
    assert.equal(raw.doc.layers.length, 4)
    assert.ok(raw.doc.layers.slice(0, 3).every((l) => l.hidden))
    const extracted = await openContents(a, at(a, id))
    assert.deepEqual(
      extracted.doc.layers.map((l) => pixel(l.canvas)),
      sources,
    )
    if (['CMYK', 'Lab'].includes(color)) {
      const plate = editedPlanes(renderStack(extracted.doc, { mode: 'median' }).canvas, extracted.doc)
      assert.equal(plate.length, color === 'Lab' ? 3 : 4)
    }
    edit(a, { op: 'stackMode', id, mode: 'maximum' })
    const b = saved(a)
    assert.equal(mode(b, id), 'maximum')
    edit(b, { op: 'stackMode', id, mode: 'none' })
    const c = saved(b)
    assert.equal(mode(c, id), undefined)
    const restored = await openContents(c, at(c, id))
    assert.equal(restored.doc.layers.length, 3)
    assert.deepEqual(
      restored.doc.layers.map((l) => pixel(l.canvas)),
      sources,
    )
    assert.ok(
      pixel(renderDocument(restored.doc)).every((v, i) => Math.abs(v - previous[i]) <= 2),
      color,
    )
  }
})

test('instance isolation, source edit regeneration, and rejection of a changed result or a bad private resource', async () => {
  let d = saved(statisticalFixture('minimum'))
  const id = d.layers[0].id
  const prior = file(d, id).data
  const fork = edit(d, { op: 'duplicate', id })
  edit(d, { op: 'stackMode', mode: 'maximum', scope: 'instance', id: fork })
  d = saved(d)
  assert.deepEqual(prior, file(d, id).data)
  assert.notEqual(file(d, fork).id, file(d, id).id)
  const c = await openContents(d, at(d, fork))
  edit(c.doc, { op: 'set', id: c.doc.layers.at(-1).id, visible: false })
  edit(d, updateContents(fork, c.doc, c.file))
  d = saved(d)
  assert.equal(pixel(at(d, fork).canvas)[0], codes.at(-2))
  assert.deepEqual(prior, file(d, id).data)
  const payload = file(d, id).data
  const plugin = resources(payload, scanPSD(payload)).find((r) => r.id === 4991)
  const bad = payload.slice()
  bad[plugin.data + plugin.length - 1] ^= 1
  assert.ok(stackInfo({ data: bad }).error)
  const visible = await openContents(d, at(d, id), undefined, false)
  edit(visible.doc, { op: 'set', id: visible.doc.layers.at(-1).id, name: 'Changed outside the renderer' })
  const copy = snapshot(d)
  copy.assets = copy.assets.map((f) => (f === file(copy, id) ? { ...f, data: saveDocument(visible.doc) } : f))
  assert.throws(() => edit(copy, { op: 'stackMode', mode: 'mean', id }), /外部更改/)
  assert.deepEqual(prior, file(d, id).data)
})

test('Photoshop ATN stack renderer class IDs translate in both directions and non-native parameters are explicit', () => {
  const make = (modes) => ({
    version: 1,
    name: 'Statistics',
    steps: modes.map((mode) => ({ operation: { op: 'stackMode', mode, id: '@active' } })),
  })
  const modes = [...Object.values(stackClasses), 'none']
  const { bytes } = exportAtn([make(modes)])
  const actions = actionsFromAtn(bytes)
  assert.deepEqual(
    actions[0].steps.map((step) => step.operation.mode),
    modes,
  )
  assert.deepEqual(exportAtn(actions).bytes, bytes)
  assert.throws(() => exportAtn([make(['mad'])]), /导出/)
  const custom = make(['entropy'])
  custom.steps[0].operation.gain = 0.125
  assert.throws(() => exportAtn([custom]), /标准堆栈/)
})

test('CLI dry run exposes clipping and editing a nested layer recomputes the saved smart object', async () => {
  const root = mkdtempSync(join(tmpdir(), 'photosuper-stack-'))
  try {
    const source = observations()
    const ids = source.layers.map((l) => l.id)
    writeFileSync(join(root, 'test.psd'), saveDocument(source))
    const apply = async (params) =>
      execute('apply', validate('apply', { input: 'test.psd', ...params }), new Workspace(root))
    const ops = [
      { op: 'convertSmart', ids },
      { op: 'stackMode', mode: 'summation', id: '$1' },
    ]
    const preview = await apply({ ops, dryRun: true })
    assert.ok(preview.result.stack.clipped[1] > 0)
    ops[1].mode = 'maximum'
    ops.push({ op: 'editContents', id: '$1', ops: [{ op: 'set', id: ids.at(-1), visible: false }] })
    const result = await apply({ ops, output: 'out.psd' })
    assert.equal(result.result.layers[0].smart.stack.mode, 'maximum')
    const { openDocument } = await import('../core/document.js')
    const written = openDocument(readFileSync(join(root, 'out.psd')))
    assert.equal(pixel(written.layers[0].canvas)[0], codes.at(-2))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
