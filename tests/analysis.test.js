import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execute } from '../cli/engine.js'
import { Workspace } from '../cli/files.js'
import { validate } from '../cli/schema.js'
import {
  applyOperation as edit,
  createDocument,
  openDocument,
  saveDocument,
  snapshot,
  inspectDocument,
} from '../core/document.js'
import { checkedTiff } from '../core/tiff-write.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { resources, replaceResources, view } from '../core/resources.js'
import { readSamplers, writeSamplers, readCountRecords, writeCountRecords } from '../core/count-record.js'
import { analysisSummary } from '../core/analysis-record.js'
import { analysisReport, reportBytes } from '../core/analysis-export.js'
import { rulerData, sampleColors, selectionMeasurements } from '../core/measurements.js'

const round = (d) => verifySaved(d, saveDocument(d))
const r = (b, id) => resources(b, scanPSD(b)).find((v) => v.id === id)?.payload
const block = (b) => scanPSD(b).globalBlocks.find((g) => g.key === 'Anno')
const at = (x, y) => ({ x, y })
const scale = { pixels: 10, length: 2.5, units: 'µm' }
const ruler = [at(2, 11), at(32, 51), at(6, 8)]
const actions = [
  { op: 'note', action: 'add', x: 16, y: 13, text: 'Proof 🧪\r\n高光', author: 'Lin', color: '#FAD656' },
  { op: 'count', action: 'newGroup', name: '峰顶', points: [at(23, 19), at(32.25, 22.5)] },
  { op: 'sampler', action: 'add', x: 37.5, y: 26.5 },
  { op: 'measurement', action: 'scale', scale },
  { op: 'measurement', action: 'ruler', points: ruler },
  { op: 'measurement', action: 'record', kind: 'ruler', label: '主线' },
]
function annotated(psb = false) {
  const d = createDocument(80, 60, '#437a3a', { psb })
  for (const o of actions) edit(d, o)
  return d
}
test('text annotations, count descriptors and colour sampling coexist with a calibrated log in PSD, PSB and TIFF', () => {
  for (const large of [false, true]) {
    const d = annotated(large),
      b = saveDocument(d),
      copy = verifySaved(d, b)
    assert.equal(!!copy.psb, large)
    assert.deepEqual(analysisSummary(copy, true), analysisSummary(d, true))
    assert(!JSON.stringify(inspectDocument(copy)).includes('高光'))
    assert.equal(copy.notes[0].text, 'Proof 🧪\n高光')
    assert.equal(copy.notes[0].color, '#fad656')
    assert.equal(copy.measureLog[0].row.length, 12.5)
    assert.equal(copy.measureLog[0].row.includedAngle, 90)
    assert.deepEqual(Buffer.from(saveDocument(copy)), Buffer.from(b))
    const original = copy.notes[0].source.raw
    edit(copy, { op: 'note', action: 'add', x: 8, y: 5, text: '新的内容', author: '林' })
    edit(copy, { op: 'note', action: 'set', index: 1, x: 10, y: 8, name: '第二张', open: false })
    const revised = round(copy)
    assert.deepEqual(revised.notes[0].source.raw, original)
    assert.equal(revised.notes[1].popup.x, 28)
    assert.equal(revised.notes[1].author, '林')
    assert.equal(revised.notes[1].open, false)
    if (!large) {
      const t = checkedTiff(revised).reopened
      assert.deepEqual(analysisSummary(t, true), analysisSummary(revised, true))
      assert.deepEqual(t.measureLog, revised.measureLog)
    }
    edit(revised, { op: 'note', action: 'clear' })
    assert(!block(saveDocument(revised)))
  }
})
test('opaque sound annotations retain their payload and unknown annotation versions are protected per-feature', () => {
  const b = saveDocument(annotated()),
    p = block(b).data + 8
  b.set(Buffer.from('sndM'), p + 4)
  const d = openDocument(b)
  assert.equal(d.notes[0].kind, 'sound')
  const payload = Buffer.from(d.notes[0].source.body)
  assert.throws(() => edit(d, { op: 'note', action: 'set', index: 0, text: 'no' }), /声音/)
  edit(d, { op: 'note', action: 'set', index: 0, x: 5 })
  assert.deepEqual(Buffer.from(round(d).notes[0].source.body), payload)
  const damaged = b.slice()
  damaged[p - 7] = 8
  const q = openDocument(damaged)
  assert(q.analysisProtected.note)
  assert.throws(() => edit(q, { op: 'note', action: 'clear' }), /注释/)
  edit(q, { op: 'sampler', action: 'add', x: 2, y: 3 })
  const b2 = saveDocument(q)
  assert.deepEqual(
    b2.subarray(block(b2).data, block(b2).end),
    damaged.subarray(block(damaged).data, block(damaged).end),
  )
})
test('count operations keep imported points and descriptors through reorder and group edits', () => {
  const d = round(annotated())
  const original = d.countSource.bytes
  assert.deepEqual(
    Buffer.from(writeCountRecords(readCountRecords(original).groups, { bytes: original })),
    Buffer.from(original),
  )
  const copy = snapshot(d)
  edit(copy, { op: 'count', action: 'newGroup', name: '云', points: [at(2, 3)], color: '#324455' })
  edit(copy, { op: 'count', action: 'add', group: 0, points: [at(5, 7), at(8, 9)] })
  edit(copy, { op: 'count', action: 'delete', group: 0, index: 2 })
  edit(copy, { op: 'count', action: 'moveGroup', group: 1, to: 0 })
  edit(copy, { op: 'count', action: 'move', group: 1, index: 1, x: -7.5, y: 4 })
  edit(copy, { op: 'count', action: 'setGroup', group: 1, size: 7, fontSize: 18, visible: false })
  const out = round(copy)
  assert.equal(out.countGroups[1].visible, false)
  assert.equal(out.countGroups[1].points[1].x, -7.5)
  assert.equal(out.countGroups[1].size, 7)
  assert.equal(out.countGroups[0].name, '云')
  assert.equal(analysisReport(out, { kind: 'count' }).rows[1].count, 3)
  assert.equal(d.countGroups.length, 1)
  assert.equal(d.countGroups[0].points.length, 2)
  assert.deepEqual(out.countGroups[1].points[0].source.raw, d.countGroups[0].points[0].source.raw)
  edit(out, { op: 'count', action: 'deleteGroup', group: 1 })
  edit(out, { op: 'count', action: 'clearAll' })
  assert(!r(saveDocument(out), 1080))
})
test('samplers honor legacy and floating point formats and protect divergent duplicate data', () => {
  const base = saveDocument(createDocument(25, 25, '#38765a'))
  for (const version of [1, 2, 3]) {
    const raw = writeSamplers([{ ...at(4, 6), colorSpace: 2, depth: 1 }], {
      version,
      tail: new Uint8Array([0, 42]),
    })
    const id = version === 1 ? 1038 : 1073
    const d = openDocument(replaceResources(base, scanPSD(base), new Map([[id, raw]])))
    assert.equal(d.samplers[0].colorSpace, 2)
    edit(d, { op: 'sampler', action: 'set', index: 0, x: 3.08 })
    const b = saveDocument(d)
    assert.equal(verifySaved(d, b).samplers[0].x, version === 1 ? 3.09375 : Math.fround(3.08))
    const copy = readSamplers(r(b, id))
    assert.equal(copy.version, version)
    assert.equal(copy.tail.at(-1), 42)
    if (version === 1)
      assert.throws(() => edit(d, { op: 'sampler', action: 'set', index: 0, depth: 16 }), /深度/)
  }
  const other = writeSamplers([{ ...at(2, 1), colorSpace: -1, depth: 1 }], { version: 1 })
  const d = annotated(),
    b = saveDocument(d)
  const q = openDocument(replaceResources(b, scanPSD(b), new Map([[1038, other]])))
  assert.throws(() => edit(q, { op: 'sampler', action: 'clear' }), /不一致/)
})
test('calibration and immutable logs follow geometry and survive flattened mode conversions', () => {
  const d = round(annotated())
  edit(d, { op: 'imageSize', width: 160, height: 120 })
  edit(d, { op: 'rotateCanvas', angle: 90 })
  edit(d, { op: 'crop', x: 10, y: 10, width: 105, height: 144, deletePixels: false })
  const view = analysisSummary(round(d), true)
  assert.equal(view.scale.pixels, 20)
  assert.deepEqual(view.groups[0].points[0], at(72, 36))
  assert.equal(view.notes[0].x, 84)
  assert.equal(view.notes[0].y, 22)
  assert.equal(view.samplers[0].x, 57)
  assert.equal(view.samplers[0].y, 65)
  assert.equal(rulerData(view.ruler, view.scale).length, 12.5)
  assert.equal(d.measureLog[0].row.x, 2)
  assert.equal(d.measureLog[0].scale.pixels, 10)
  for (const mode of ['Lab', 'Indexed', 'Multichannel']) {
    const out = round(d)
    edit(out, { op: 'convertMode', mode, depth: 8, flatten: true })
    assert.deepEqual(analysisSummary(round(out), true), view)
  }
})
test('selection analysis handles holes, empty masks, thresholds and calibrated measurements', () => {
  const d = createDocument(9, 8, '#ffffff', { depth: 16 })
  const mask = Uint8Array.from([
    255, 255, 255, 0, 0, 0, 255, 0, 255, 0, 0, 0, 255, 255, 255, 0, 0, 0, 0, 0, 0, 180, 0, 0, 0, 0, 0, 0, 110,
    0, 0, 0, 0, 0, 0, 220,
  ])
  d.selection = { x: 2, y: 1, width: 6, height: 6, mask }
  const opts = { connectivity: 4, histogram: true }
  const { summary, objects } = selectionMeasurements(d, opts, scale)
  assert.equal(objects.length, 3)
  const a = objects[0]
  assert.equal(a.grayMean, 32768)
  assert.equal(a.grayStdDev, 0)
  assert.equal(a.histogram[255], 8)
  assert.equal(a.pixels, 8)
  assert.equal(a.perimeter, 4)
  assert.equal(a.area, 0.5)
  assert.equal(a.centroidX, 3.5)
  assert.equal(a.centroidY, 2.5)
  assert.equal(summary.pixels, 10)
  assert.equal(summary.perimeter, 6)
  assert.equal(summary.count, 3)
  assert.equal(selectionMeasurements(d, { threshold: 100 }).objects.length, 1)
  assert.equal(selectionMeasurements(d, { threshold: 100, connectivity: 4 }).objects.length, 4)
  edit(d, { op: 'count', action: 'fromSelection', connectivity: 4, minPixels: 2 })
  const p = d.countGroups[0].points
  assert.equal(p.length, 1)
  assert.equal(mask[(Math.floor(p[0].y) - 1) * 6 + Math.floor(p[0].x) - 2], 255)
  edit(d, { op: 'measurement', action: 'record', kind: 'selection', ...opts })
  const reread = round(d)
  assert.equal(reread.measureLog.length, 4)
  assert.equal(reread.measureLog[0].row.histogram[255], 10)
  assert.throws(() => selectionMeasurements(d, { minPixels: 81 }), /没有符合/)
  assert.throws(() => selectionMeasurements(d, { minPixels: 4, maxPixels: 2 }))
})
test('calibrated scale markers remain a shape and independently editable text, including fractional positions', () => {
  const d = createDocument(220, 160, '#123456')
  edit(d, { op: 'measurement', action: 'scale', scale: { length: 250, pixels: 173, units: 'm' } })
  edit(d, { op: 'scaleMarker', length: 100, fontSize: 16, thickness: 2 })
  const out = round(d),
    layers = out.layers.at(-1).children
  assert.deepEqual(
    layers.map((l) => l.type),
    ['vector', 'text'],
  )
  assert.equal(layers[1].text.text, '100 m')
  const points = layers[0].vectorMask.paths[0].knots.map((k) => k.points[2])
  assert(Math.abs(Math.max(...points) - Math.min(...points) - 69.2) < 1e-4)
  const before = d.layers.length
  assert.throws(() => edit(d, { op: 'scaleMarker', length: 1000 }), /长度/)
  assert.equal(d.layers.length, before)
})
test('sampler weights alpha, clips regions to the canvas and keeps native highlights', () => {
  for (const depth of [8, 16, 32]) {
    const d = createDocument(12, 10, null, { depth })
    edit(d, { op: 'rect', x: 0, y: 0, width: 1, height: 2, color: '#ff0000' })
    const [a, b, c] = sampleColors(d, [at(0.5, 0.5), at(8, 9), at(12, 13)], 3)
    assert.equal(a.opacity, 50)
    assert.equal(a.hex, '#ff0000')
    assert.deepEqual(a.hsb, [0, 100, 100])
    assert.equal(b.opacity, 0)
    assert(c.outside)
    assert.throws(() => sampleColors(d, [at(0, 0)], 4), /奇数/)
  }
})
test('calibration data never replaces unrecognized Adobe scales or other plugin records', () => {
  const b = saveDocument(createDocument(20, 20, '#777777'))
  const items = new Map([
    [1074, new Uint8Array([9, 8, 0, 0, 11])],
    [4999, new Uint8Array([71, 87, 4, 3, 2, 1])],
  ])
  const d = openDocument(replaceResources(b, scanPSD(b), items))
  assert(d.nativeMeasureScale)
  for (const o of actions.slice(-3)) edit(d, o)
  const out = saveDocument(d)
  for (const [k, data] of items) assert.deepEqual(Buffer.from(r(out, k)), Buffer.from(data))
  assert.equal(Buffer.from(r(out, 4998)).subarray(0, 4).toString(), 'PsML')
  for (const action of ['clearRuler', 'clearLog', 'resetScale']) edit(d, { op: 'measurement', action })
  assert(!r(saveDocument(d), 4998))
})
test('analysis reports preserve literal JSON and neutralize spreadsheet formulas on CSV export', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ps-measure-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const ws = new Workspace(root),
    invoke = async (p) => (await execute('measure', validate('measure', p), ws)).result
  const path = join(root, 'source.psd'),
    b = saveDocument(annotated())
  writeFileSync(path, b)
  const input = 'source.psd',
    ops = [{ op: 'note', action: 'add', x: 1, y: 1, text: '=x,"note"\nend' }]
  const report = await invoke({ input, ops, kind: 'notes' })
  assert.equal(report.rows[1].text, ops[0].text)
  assert.equal(JSON.parse(new TextDecoder().decode(reportBytes(report))).rows[1].text, ops[0].text)
  await invoke({ input, ops, kind: 'notes', output: 'review.csv' })
  assert.match(readFileSync(join(root, 'review.csv'), 'utf8'), /"'=x,""note""\nend"/)
  const result = await invoke({ input, kind: 'ruler' })
  assert.equal(result.rows[0].length, 12.5)
  await assert.rejects(invoke({ input, kind: 'sampler', diameter: 2 }))
  await assert.rejects(invoke({ input, kind: 'log', output: 'source.psd' }))
  assert.deepEqual(readFileSync(path), Buffer.from(b))
})
