import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execute } from '../cli/engine.js'
import { validate } from '../cli/schema.js'
import { Workspace } from '../cli/files.js'
import { exposures, floatRows, scene } from './combine-fixture.js'
import { alignFixture, focusFixture } from './align-fixture.js'
import {
  applyOperation,
  createDocument,
  imageDocument,
  openDocument,
  saveDocument,
  renderDocument,
} from '../core/document.js'
import { nativeData } from '../core/precision.js'
import { combineDocuments } from '../core/combine.js'
import { lightPreview } from '../core/hdr-view.js'
import { cameraExposure, validateResponse } from '../core/hdr-response.js'
import { stackSources } from '../core/stack-object.js'
import { extractAsset } from '../core/linked-data.js'
import { verifySaved } from '../core/audit.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { modeCopy } from '../app/save-copy.js'
const save = (d) => verifySaved(d, saveDocument(d))
const file = (doc, i = 0) => extractAsset(doc, doc.layers.at(i))
const last = (d) => nativeData(d.layers.at(-1).canvas).data
const solve = (rows, settings = {}, options = {}) =>
  combineDocuments(rows, { method: 'hdr', hdr: settings, ...options })
const split = (doc) => doc.layers.map((l) => ({ doc: imageDocument(l.canvas, l.name), name: l.name }))

test('known radiance, fitted and loaded camera response, and exposure from EXIF, pixels or both', () => {
  const rows = exposures()
  assert.equal(cameraExposure({ ExposureTime: '1/8', FNumber: 2, ISOSpeedRatings: 200 }), -4)
  assert.equal(cameraExposure({ shutter: 4, iso: 100, aperture: 2 }), 0)
  assert.equal(cameraExposure({ shutter: Infinity }), undefined)
  const { doc, session } = solve(rows)
  const h = session.hdr,
    values = last(doc)
  assert.equal(h.response, 'estimated')
  assert.equal(h.span, 8)
  assert.ok(h.peak > 8.5 && h.above > 0)
  const copy = solve(rows, { response: 'curve', curves: validateResponse(h.curves) })
  assert.deepEqual(last(copy.doc), values)
  for (let y = 0, i = 0; y < 96; y++)
    for (let x = 0; x < 256; x++, i += 4)
      for (let c = 0; c < 3; c++) {
        assert.ok(Math.abs(Math.log2(values[i + c] / scene(x, y, c))) < 0.035)
      }
  const metadata = rows.map(({ doc, ev }) => ({ doc, camera: { shutter: 2 ** ev, iso: 100, aperture: 2 } }))
  const exif = solve(metadata)
  assert.deepEqual(
    exif.session.hdr.source,
    rows.map(() => 'exif'),
  )
  assert.deepEqual(last(exif.doc), values)
  metadata[0].ev = -4
  metadata[2].camera = {}
  const partial = solve(metadata, { deghost: true })
  assert.deepEqual(partial.session.hdr.source, ['manual', 'exif', 'estimated', 'exif', 'exif'])
  assert.ok(Math.abs(partial.session.hdr.ev[2]) < 0.01)
  assert.equal(partial.session.hdr.changed, 0)
  const missing = solve(metadata, { exif: false })
  assert.deepEqual(missing.session.hdr.source, ['manual', 'estimated', 'estimated', 'estimated', 'estimated'])
  for (const [i, v] of missing.session.hdr.ev.entries()) assert.ok(Math.abs(v - rows[i].ev) < 0.01)
})
test('motion decisions honor the reference, export alpha and retain full embedded photo bytes', () => {
  const rows = exposures(true),
    meta = { response: 'srgb', reference: 3, deghost: true, ghostChannel: true, feather: 0 }
  const { doc, ghost, session } = solve(rows, meta, { smart: true })
  const i = 122 + 40 * 256
  assert.equal(ghost[i], 255)
  assert.equal(ghost[10], 0)
  assert.equal(session.hdr.changed, 1288)
  assert.equal(doc.plates[0].samples[i], 1)
  const d = save(doc)
  assert.deepEqual(last(d), last(doc))
  assert.ok(Math.abs(last(d)[4 * i] - 0.78) < 0.005)
  for (let j = 0; j < rows.length; j++) {
    assert.ok(d.layers[j].hidden)
    assert.deepEqual(file(d, j).data, rows[j].bytes)
  }
  assert.equal(d.plates[0].name, '去重影区域')
  const shifted = solve(rows, { ...meta, reference: 2 })
  assert.ok(Math.abs(last(shifted.doc)[4 * i] - scene(122, 40, 0)) < 0.01)
  const same = solve(rows, meta, { keepSources: false })
  assert.equal(same.doc.layers.length, 1)
  assert.deepEqual(last(same.doc), last(d))
})
test('local tone mapping stores full light in a separate PSB, preview EV does not change samples', () => {
  const rows = exposures(),
    baseline = solve(rows, { response: 'srgb' }).doc
  const pixels = nativeData(baseline.layers.at(-1).canvas),
    before = pixels.data.slice()
  for (const mode of ['color', 'stops']) {
    const light = lightPreview(baseline, pixels, { mode, exposure: -2, clipping: mode === 'color' })
    assert.equal(light.width, 256)
  }
  assert.deepEqual(pixels.data, before)
  for (const toning of ['local', 'compress', 'equalize', 'exposure']) {
    const { doc } = solve(
      rows,
      { response: 'srgb', keepRadiance: true },
      { depth: 16, tone: { toning, exposure: -1, gamma: 1.2 } },
    )
    const copy = save(doc)
    assert.equal(copy.depth, 16)
    const nested = openDocument(file(copy, -2).data)
    assert.ok(nested.psb && nested.depth === 32)
    assert.deepEqual(last(nested), before)
    assert.ok(last(copy).some((v) => v % 257))
  }
})
test('signed 32-bit inputs are scene linear, including above white and empty pixels', () => {
  const { doc, session } = solve(floatRows())
  assert.equal(session.hdr.response, 'linear')
  const a = last(save(doc))
  assert.deepEqual(a.slice(0, 8), Float32Array.of(0, 0, 0, 0, -0.025, 0.3, 5, 1))
})
test('file stacking upgrades samples, preserves inner layers and applies selectable statistics', async () => {
  const one = createDocument(36, 20, '#103044')
  applyOperation(one, { op: 'layer', name: 'inside' })
  const two = createDocument(24, 14, '#af2058')
  const rows = [
    { doc: one, name: 'background' },
    { doc: two, name: 'detail' },
  ]
  const p = combineDocuments(rows, { method: 'layers', asObject: true, smart: true, depth: 16, center: true })
  const child = openDocument(file(save(p.doc)).data)
  assert.equal(child.layers.length, 2)
  assert.equal(child.depth, 16)
  assert.deepEqual([child.layers[1].left, child.layers[1].top], [6, 3])
  assert.equal(openDocument(file(child).data).layers[1].name, 'inside')
  const packed = unpackDocument((await packDocument(rows)).payload)
  const settings = { method: 'statistics', depth: 32, stack: { mode: 'mean' } }
  const ready = modeCopy(packed, { op: 'combine', settings })
  const r = save(ready.product.doc)
  assert.equal(ready.session.stack.observations, 2)
  assert.equal(stackSources(file(r)).layers.length, 2)
  applyOperation(r, { op: 'stackMode', mode: 'maximum', id: r.layers[0].id })
  assert.ok(last(r)[0] > last(ready.product.doc)[0])
  assert.equal(one.layers.length, 2)
  assert.equal(two.layers.length, 1)
})
test('photomerge preserves embedded sources, native masks, filled borders and focus and exposure fusion', () => {
  const rows = split(alignFixture(false, false))
  const { doc, session } = combineDocuments(rows, {
    method: 'panorama',
    smart: true,
    fillEdges: true,
    alignment: { projection: 'reposition', reference: 1 },
  })
  const next = save(doc)
  assert.deepEqual([next.width, next.height], [640, 260])
  assert.equal(session.filled, 6656)
  assert.equal(next.layers[0].name, '内容识别填充 · 边缘')
  assert.equal(next.layers.filter((l) => l.mask).length, 3)
  const a = renderDocument(next).getContext('2d').getImageData(0, 0, 640, 260).data
  for (let i = 3; i < a.length; i += 4) assert.equal(a[i], 255)
  for (const method of ['focus', 'exposure']) {
    const r = combineDocuments(split(focusFixture()), { method, align: false })
    assert.equal(r.session.blending.method, method)
    assert.equal(save(r.doc).layers.filter((l) => l.mask).length, 2)
  }
})
test('reject mistaken exposure metadata, options and conflicting requests before output', () => {
  const rows = exposures()
  assert.throws(() => solve(rows.map((r) => ({ ...r, ev: 4 }))), /曝光差/)
  assert.throws(() => solve(rows, { reference: 7 }), /1 到 5/)
  assert.throws(() => solve(rows, { ghostChannel: true }), /重影/)
  assert.throws(() => solve(rows, { response: 'curve', curves: [[1]] }), /通道/)
  assert.throws(
    () => solve(rows, { response: 'curve', curves: Array.from({ length: 3 }, () => Array(256).fill(0)) }),
    /动态范围/,
  )
  assert.throws(() => solve(rows, {}, { tone: { toning: 'compress' } }), /色调映射/)
  assert.throws(() => combineDocuments(rows, { method: 'layers' }), /HDR/)
  assert.throws(() => validate('combine', { settings: { alignment: { ids: [1] } } }))
  const frames = ['#000000', '#ffffff'].map((color) => ({ doc: createDocument(5, 6, color) }))
  assert.throws(() => solve(frames), /档差/)
  assert.equal(solve(frames.map((r, i) => ({ ...r, ev: i * 2 }))).session.hdr.clipped, 30)
})
test('CLI combine supports preflight, per-input digests, edits after merging, and exclusive PSB writes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'photosuper-merge-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const w = new Workspace(dir)
  const inputs = exposures().map(({ name: input, ev, bytes }) => {
    writeFileSync(join(dir, input), bytes)
    return { input, ev }
  })
  const run = (p) => execute('combine', validate('combine', p), w)
  const settings = { method: 'hdr', hdr: { response: 'srgb' }, keepSources: false }
  const a = await run({ inputs, settings, dryRun: true })
  assert.ok(a.preview.length > 10)
  assert.equal(a.result.depth, 32)
  const names = inputs.map((infile, i) => ({ ...infile, expect: a.result.combination.sources[i].sha256 }))
  const request = {
    inputs: names,
    settings,
    ops: [{ op: 'set', id: '$base', name: 'Light' }],
    output: 'result.psb',
  }
  await run(request)
  const d = openDocument(readFileSync(join(dir, 'result.psb')))
  assert.ok(d.psb && d.layers[0].name === 'Light')
  await assert.rejects(run(request))
  names[1].expect = '0'.repeat(64)
  await assert.rejects(run({ ...request, output: 'again.psb' }), /changed/)
  await assert.rejects(run({ ...request, dryRun: true }), /dryRun/)
})
