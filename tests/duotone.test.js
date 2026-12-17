import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execute } from '../cli/engine.js'
import { validate } from '../cli/schema.js'
import { Workspace } from '../cli/files.js'
import { trial } from '../app/canvas-actions.js'
import {
  createDocument,
  openDocument,
  inspectDocument,
  snapshot,
  applyOperation as edit,
  saveDocument,
  renderDocument,
} from '../core/document.js'
import {
  defaultInks,
  makeDuotone,
  readADO,
  describeDuotone,
  inkTransfer,
  inkSteps,
  inkIdentity,
  inkPreview,
  overprintMasks,
  alternateInks,
} from '../core/duotone.js'
import { originalPlane, plateSamples } from '../core/channels.js'
import { scanPSD } from '../core/preserve.js'
import { verifySaved } from '../core/audit.js'
import { rasterOutput } from '../core/color-export.js'
import { modeCopy } from '../app/save-copy.js'
const gray = (d) => originalPlane(d.original, scanPSD(d.original), 0)
const saved = (d) => verifySaved(d, saveDocument(d))
const info = (d) => inspectDocument(d).duotone
const change = { op: 'convertMode', mode: 'Duotone' }
const ink = { name: 'Olé', color: '#116bc2' }
const red = { name: 'Red', color: '#ff0000' }
const pixel = (canvas) => [...canvas.getContext('2d').getImageData(0, 0, 1, 1).data]
test('ADO curves interpolate specified ink values and preserve every opaque unused field on round-trip', () => {
  for (const n of [1, 2, 3, 4]) {
    const spec = makeDuotone({ inks: defaultInks.slice(0, n) })
    const bytes = spec.raw.slice()
    bytes[326] = 8
    bytes[89] = 237
    bytes[413] = 17
    const parsed = readADO(bytes, alternateInks(spec))
    assert.equal(parsed.overprints.length, [0, 1, 4, 11][n - 1])
    assert.deepEqual(makeDuotone(describeDuotone(parsed), parsed).raw, bytes)
    for (const ink of parsed.inks) {
      const transfer = inkTransfer(ink.curve)
      for (const [j, y] of ink.curve.entries())
        if (y != null) assert.ok(Math.abs(transfer(inkSteps[j] / 100) - y / 100) < 1e-7)
    }
  }
  assert.deepEqual(overprintMasks(3), [3, 5, 6, 7])
  const duo = makeDuotone({ inks: [red, ink], overprints: ['#2398bf'] })
  assert.equal(duo.inks[1].name, ink.name)
  assert.deepEqual(Array.from(inkPreview(duo).slice(0, 3)), [35, 152, 191])
  assert.deepEqual(Array.from(inkPreview(duo).slice(-3)), [255, 255, 255])
})
test('original ink-book identifier survives when adjusting a curve or renaming its spot', () => {
  const d = createDocument(15, 10, '#555555')
  edit(d, { ...change, flatten: true, inks: [ink, red] })
  const b = saveDocument(d).slice()
  b[35] = 3
  const x = openDocument(b)
  assert.equal(x.duotone.inks[0].space, 3)
  assert.ok(x.duotone.inks[0].color)
  const inks = info(x).inks
  inks[0].name = 'New name'
  edit(x, { ...change, inks })
  const a = saveDocument(x)
  assert.equal(a[35], 3)
  assert.deepEqual(a.slice(30 + 108), b.slice(30 + 108))
  inks[0].curve[5] = 6.1
  edit(x, { ...change, inks })
  const c = saveDocument(x)
  assert.equal(c[35], 3)
  assert.deepEqual(c.slice(30, 30 + 310), a.slice(30, 30 + 310))
  assert.equal(saved(x).duotone.inks[0].curve[5], 6.1)
  assert.deepEqual(c.slice(scanPSD(c).layerMask), b.slice(scanPSD(b).layerMask))
})
for (const psb of [true, false])
  test('white matte, master plate, sRGB display, ink separation, history, psb=' + psb, () => {
    const d = createDocument(15, 9, null, { psb })
    edit(d, { op: 'rect', x: 0, y: 0, width: 6, height: 8, color: '#000000' })
    edit(d, { op: 'channel', action: 'add', kind: 'spot', value: 112, name: '白墨' })
    const b = saveDocument(d)
    assert.throws(() => edit(d, { ...change, inks: [red] }), /flatten/)
    assert.deepEqual(saveDocument(d), b)
    const op = { ...change, flatten: true, inks: [red] }
    const background = modeCopy(d, op)
    edit(d, op)
    assert.deepEqual(background.bytes, saveDocument(d))
    assert.equal(saved(d).duotone.inks[0].color, red.color)
    assert.equal(gray(d)[0], 0)
    assert.equal(gray(d)[14], 255)
    assert.equal(plateSamples(d, 0)[2], 112)
    const display = pixel(rasterOutput(d, renderDocument(d)).canvas)
    assert.ok(display[0] >= 252 && display[1] < 8 && display[2] < 8)
    assert.deepEqual(pixel(rasterOutput(d, renderDocument(d), { colorSpace: 'untagged' }).canvas), display)
    assert.deepEqual(pixel(renderDocument(d)), [0, 0, 0, 255])
    const base = snapshot(d)
    const inks = info(d).inks
    inks[0].curve[12] = 80
    edit(d, { ...change, inks })
    assert.equal(info(base).inks[0].curve[12], 100)
    assert.deepEqual(gray(base), gray(d))
    edit(d, { op: 'convertMode', mode: 'Multichannel', flatten: true, depth: 16 })
    assert.deepEqual(
      d.plates.map((c) => c.name),
      ['Red', '白墨'],
    )
    assert.equal(plateSamples(d, 0)[0], 13107)
    assert.equal(plateSamples(d, 0)[14], 65535)
    assert.equal(plateSamples(d, 1)[0], 112 * 257)
    assert.equal(saved(d).mode, 'Multichannel')
    const mono = snapshot(base)
    edit(mono, { op: 'convertMode', mode: 'Grayscale' })
    assert.deepEqual(gray(mono), gray(base))
    edit(base, { op: 'convertMode', mode: 'RGB' })
    assert.deepEqual(pixel(renderDocument(base)), display)
    assert.equal(saved(base).psb, psb)
  })
test('invalid ADO, malformed curves and unsupported combinations fail before replacing image data', () => {
  const bytes = makeDuotone({}).raw
  const bad = bytes.slice()
  bad[44] = 64
  assert.throws(() => readADO(bad), /越界/)
  assert.throws(() => readADO(bytes.slice(0, 500)))
  for (const curve of [[], [null, ...inkIdentity.slice(1)], [...inkIdentity.slice(0, 12), 101]]) {
    assert.throws(() => makeDuotone({ inks: [{ ...ink, curve }] }))
  }
  assert.throws(() => makeDuotone({ inks: [{ ...ink, name: '无法编码' }] }), /Mac Roman/)
  assert.throws(() => makeDuotone({ inks: [red], overprints: [null] }), /数量/)
  const doc = createDocument(3, 4, '#999999')
  assert.throws(() => edit(doc, { ...change, depth: 16, flatten: true }), /8 位/)
  assert.throws(() => edit(doc, { op: 'convertMode', mode: 'RGB', inks: [ink] }), /双色调/)
  edit(doc, { ...change, flatten: true })
  const damaged = doc.original.slice()
  damaged[31] = 3
  const reopened = openDocument(damaged)
  assert.ok(reopened.duotoneProtected)
  assert.throws(() => edit(reopened, { ...change, inks: [red] }), /油墨/)
  assert.deepEqual(saveDocument(reopened), damaged)
})
test('scoped ADO files, automatic inspection, field validation and GUI action permissions', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'photosuper-ado-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ws = new Workspace(dir)
  const run = async (k, p) => (await execute(k, validate(k, p), ws)).result
  const opts = { ...change, inks: [red, ink], flatten: true }
  const args = { width: 20, height: 17, background: '#505050' }
  await run('new', { ...args, ops: [opts], output: 'initial.psd' })
  const r = await run('duotone', { document: 'initial.psd', output: 'x.ado' })
  assert.equal(r.inks[1].name, ink.name)
  assert.deepEqual(readFileSync(join(dir, 'x.ado')), readFileSync(join(dir, 'initial.psd')).subarray(30, 554))
  const op = { ...change, inkFile: 'x.ado', flatten: true }
  await run('new', { ...args, ops: [op], output: 'second.psd' })
  const result = await run('duotone', { document: 'second.psd' })
  assert.deepEqual(r.inks, result.inks)
  await assert.rejects(() => run('duotone', { library: 'x.ado', output: 'x.ado' }))
  await assert.rejects(() => run('duotone', { library: '../x.ado' }))
  writeFileSync(join(dir, 'bad.ado'), new Uint8Array(523))
  await assert.rejects(() => run('new', { ...args, ops: [{ ...op, inkFile: 'bad.ado' }], output: 'bad.psd' }))
  await assert.rejects(() => trial(JSON.stringify([op]), createDocument(12, 10)), /CLI/)
  const preview = await trial(JSON.stringify([opts]), createDocument(12, 10))
  assert.equal(preview.doc.mode, 'Duotone')
})
