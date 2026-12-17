import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { postcard, landscape, towns } from './variable-fixture.js'
import { execute } from '../cli/engine.js'
import { Workspace } from '../cli/files.js'
import { validate } from '../cli/schema.js'
import {
  createDocument,
  applyOperation as act,
  locate,
  saveDocument,
  openDocument,
  inspectDocument,
  flatten,
  snapshot,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { resources } from '../core/resources.js'
import { scanPSD } from '../core/preserve.js'
import { variableInfo } from '../core/variables.js'
import { readBindings } from '../core/variable-xml.js'
import { variableTable, decodeTable, importVariableTable } from '../core/variable-table.js'
import { placementRect, matchMaterial } from '../core/variable-image.js'
import { dataMaterials, variableVariant, variableBatch } from '../core/variable-batch.js'
import { mapReferences } from '../core/references.js'

function readBack(d, opts) {
  const bytes = saveDocument(d, opts)
  return verifySaved(d, bytes)
}
const variable = (d, action, fields = {}) => act(d, { op: 'variable', action, ...fields })
const row = (d, action, name, opts = {}, session) => act(d, { op: 'dataSet', action, name, ...opts }, session)
const lookup = (bytes, id) => resources(bytes, scanPSD(bytes)).find((r) => r.id === id)
const bind = (d, id, type, name, o = {}) => variable(d, 'define', { id, type, name, ...o })
const rect = (d, w = 31, h = 21) => act(d, { op: 'rect', x: 5, y: 6, width: w, height: h, color: '#f0dfae' })
const box = (l) => [l.left, l.top, l.canvas.width, l.canvas.height]
const assets = () => new Map(towns.map((r, i) => [r[3], landscape(i)]))
const layers = (b) => b.subarray(scanPSD(b).layerMask)
test('variable table is native MeSa XML, independently editable and lossless for the rest of the PSD', () => {
  const base = readBack(postcard())
  assert.equal(inspectDocument(base).variables.count, 3)
  assert(!('sets' in inspectDocument(base).variables))
  for (const id of [7000, 7001]) {
    const r = lookup(base.original, id)
    assert.equal(String.fromCharCode(...base.original.subarray(r.start, r.start + 4)), 'MeSa')
  }
  const snapshot1 = saveDocument(base)
  const d = snapshot(base)
  const value = 'Dr <A> & "雪"\t\nnext line 😀'
  row(d, 'set', 'Nara', { values: { Place: value } })
  const saved = readBack(d)
  assert.equal(saved.variables.sets[1].values.Place, value)
  assert.deepEqual(lookup(snapshot1, 7000).payload, lookup(saved.original, 7000).payload)
  assert.deepEqual(layers(snapshot1), layers(saved.original))
  assert.equal(base.variables.sets[1].values.Place, 'Nara')
  variable(saved, 'rename', { name: 'Place', newName: '地区:City.1' })
  assert.equal(saved.variables.sets[1].values['地区:City.1'], value)
  const psb = readBack(saved, { psb: true })
  assert(psb.psb)
  row(psb, 'rename', 'Nara', { newName: '奈良' })
  row(psb, 'move', '奈良', { index: 0 })
  row(psb, 'set', 'other', { from: '奈良', values: { Edition: true } })
  row(psb, 'remove', '奈良')
  assert.equal(readBack(psb).variables.sets.at(-1).values['地区:City.1'], value)
  variable(psb, 'clear')
  const cleared = readBack(psb)
  assert(!cleared.variables && !lookup(cleared.original, 7000) && !lookup(cleared.original, 7001))
})
test('opaque and malformed XML remains byte-for-byte protected, including on other layer edits', () => {
  const bytes = saveDocument(postcard()).slice()
  const original = lookup(bytes, 7000)
  original.payload[2] = 0
  const d = openDocument(bytes)
  assert.ok(d.variableWarning)
  assert.throws(() => variable(d, 'clear'), /保留原始/)
  act(d, { op: 'set', id: 1, name: 'Renamed' })
  const saved = readBack(d)
  assert.deepEqual(lookup(saved.original, 7000).payload, original.payload)
  const corrupt = saved.original.slice()
  lookup(corrupt, 7000).payload[13] = 65
  assert.throws(() => verifySaved(d, corrupt), /未编辑的变量/)
  for (const xml of [
    '<!DOCTYPE data [<!ENTITY x SYSTEM "file:///unavailable">]><data>&x;</data>',
    '<field>',
    '<variables a="1" a="1"/>',
  ]) {
    assert.throws(() => readBindings(new TextEncoder().encode(xml)))
  }
})
test('linking targets, renaming, unlinking the last target, relinking a deleted layer', () => {
  const d = postcard(),
    id = act(d, { op: 'text', text: 'X', x: 5, y: 80 })
  bind(d, id, 'text', 'Place')
  assert.throws(() => bind(d, id, 'visibility', 'Place'), /类型不一致/)
  row(d, 'apply', 'Porto', {}, { variableAssets: assets() })
  assert.deepEqual(
    flatten(d.layers)
      .filter((l) => l.text?.text === 'Porto')
      .map((l) => l.id),
    [6, id],
  )
  variable(d, 'unbind', { type: 'text', id })
  assert.equal(d.variables.sets[0].values.Place, 'Porto')
  act(d, { op: 'delete', id: 6 })
  assert.equal(inspectDocument(d).variables.unresolved, 1)
  const lost = readBack(d)
  assert.throws(() => row(lost, 'apply', 'Porto'), /图层/)
  variable(lost, 'relink', { type: 'text', sourceId: 6, id })
  assert.equal(inspectDocument(lost).variables.unresolved, 0)
  assert.equal(readBack(lost).variables.sets[1].values.Place, 'Nara')
  variable(lost, 'unbind', { type: 'text', id })
  assert(!Object.hasOwn(lost.variables.sets[0].values, 'Place'))
})
test('table import names, quoting, UTF-16, and fail-closed row and key validation', () => {
  const d = postcard(),
    bindings = d.variables.bindings
  const csv = 'Place,Edition,Image,Location\r\n"xx, ""a""",false,port.png,"North\nSouth"\r\n'
  const little = Buffer.from('\ufeff' + csv, 'utf16le')
  for (const b of [little, Buffer.from(little).swap16()]) {
    const sets = importVariableTable(bindings, decodeTable(b), { firstColumn: true })
    assert.equal(sets[0].name, 'xx, "a"')
    assert.equal(sets[0].values.Location, 'North\nSouth')
    assert.equal(sets[0].values.Edition, false)
    const text = variableTable({ bindings, sets }, { names: true, delimiter: '\t' })
    assert.deepEqual(importVariableTable(bindings, text), sets)
  }
  const original = d.variables
  for (const op of [
    { action: 'set', name: 'Porto', values: { Extra: 'arbitrary' } },
    { action: 'import', table: '$name,Place,Image,Edition\nX,Y,Z,false' },
    { action: 'set', name: 'Porto', values: { Location: 'bad\u000bvalue' } },
    { action: 'set', name: 'Porto', values: { Edition: 'maybe' } },
    { action: 'rename', name: 'Nara', newName: 'Porto' },
  ])
    assert.throws(() => act(d, { op: 'dataSet', ...op }))
  assert.throws(
    () =>
      act(d, {
        op: 'dataSet',
        action: 'import',
        table: variableTable(original, { names: true }),
        append: true,
      }),
    /重/,
  )
  for (const name of ['name<>', '2bad', '__proto__', 'constructor', 'a b'])
    assert.throws(() => bind(d, 2, 'visibility', name))
  assert.equal(d.variables, original)
  assert.throws(
    () =>
      validate('new', {
        width: 120,
        height: 90,
        ops: [{ op: 'dataSet', action: 'set', name: 'x', values: { n: 2.5 } }],
      }),
    { code: 'INVALID_ARGUMENT' },
  )
})
test('replacement geometry stays tied to its original frame through reopen, preserving masks and multiple targets', () => {
  const src = landscape(0)
  const d = createDocument(100, 80, '#123456'),
    a = rect(d),
    b = rect(d),
    c = rect(d)
  act(d, { op: 'mask', id: a, x: 6, y: 8, width: 12, height: 6 })
  const hi = { align: 'right', valign: 'bottom' }
  bind(d, a, 'pixel', 'Artwork', { method: 'fit', ...hi })
  bind(d, b, 'pixel', 'Artwork', { method: 'fill', clip: true })
  bind(d, c, 'pixel', 'Artwork', { method: 'conform' })
  row(d, 'set', 'first', { values: { Artwork: 'port.png' } })
  row(d, 'set', 'second', { values: { Artwork: 'hill.png' } })
  const first = readBack(d)
  const session = { variableAssets: assets() }
  row(first, 'apply', 'first', {}, session)
  let reopened = readBack(first)
  assert.deepEqual(box(locate(reopened, a).l), [5, 14, 31, 13])
  assert.equal(locate(reopened, a).l.mask.canvas.width, 12)
  assert.deepEqual(box(locate(reopened, b).l), [5, 6, 31, 21])
  assert.deepEqual(box(locate(reopened, c).l), [5, 6, 31, 21])
  assert.deepEqual(placementRect([5, 6, 31, 21], src, { ...hi, method: 'asIs' }), {
    left: -424,
    top: -159,
    width: 460,
    height: 186,
    clipBounds: undefined,
  })
  row(reopened, 'apply', 'second', {}, session)
  reopened = readBack(reopened)
  assert.deepEqual(box(locate(reopened, a).l), [23, 6, 13, 21])
  row(reopened, 'apply', 'first', {}, session)
  assert.deepEqual(box(locate(readBack(reopened), a).l), [5, 14, 31, 13])
})
test('missing or ambiguous files, unsupported references and locked targets fail atomically', () => {
  const d = postcard(),
    before = d.layers
  assert.throws(() => row(d, 'apply', 'Ushuaia'), /请提供替换图片/)
  assert.equal(d.layers, before)
  const assets = new Map([
    ['a.jpg', 1],
    ['b.jpg', 2],
  ])
  assert.equal(matchMaterial(['a/a.jpg', 'b/a.jpg'], assets).size, 0)
  assert.equal(matchMaterial(['C:\\img\\a.jpg'], assets).get('C:\\img\\a.jpg'), 1)
  locate(d, 2).l.locked = true
  assert.throws(() => row(d, 'apply', 'Porto', { sourceLayers: { 'port.png': 1 } }), /解锁/)
  assert.equal(d.layers, before)
  assert.equal(locate(d, 6).l.text.text, 'Coast')
  const op = { op: 'dataSet', action: 'apply', name: '$2', sourceLayers: { $1: '$4' } }
  assert.deepEqual(
    mapReferences(op, (x) => '@' + x),
    { ...op, sourceLayers: { $1: '@$4' } },
  )
})
test('variant privacy is explicit, with all-or-nothing batch re-open checks', async () => {
  const d = readBack(postcard())
  const material = dataMaterials(d, assets(), (c) => c)
  const single = readBack(await variableVariant(d, d.variables.sets[0], material))
  assert.equal(single.variables.sets.length, 1)
  const removed = readBack(await variableVariant(d, d.variables.sets[1], material, 'none'))
  assert(!removed.variables)
  const all = readBack(await variableVariant(d, d.variables.sets[2], material, 'all'))
  assert.equal(all.variables.sets.length, 3)
  assert.equal(locate(all, 6).l.text.text, 'Ushuaia')
  assert.equal(locate(d, 6).l.text.text, 'Coast')
  const result = await variableBatch(
    d,
    { format: 'psb', sets: ['Nara', 'Porto'] },
    { material, encode: (c) => c.toBuffer('image/png') },
  )
  const files = unzipSync(result.archive)
  assert.deepEqual(Object.keys(files), ['001-Nara.psb', '002-Porto.psb', 'index.png', 'report.json'])
  assert.equal(openDocument(files['001-Nara.psb']).variables.sets[0].name, 'Nara')
  const missing = dataMaterials(d, new Map(), (c) => c)
  await assert.rejects(() => variableBatch(d, { format: 'psd' }, { material: missing }), /缺少图片/)
})
test('variables CLI engine requires explicitly scoped image inputs, returns a checked archive and does not overwrite', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'photosuper-vars-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const workspace = new Workspace(dir)
  const input = 'set.psd'
  writeFileSync(join(dir, input), saveDocument(postcard()))
  writeFileSync(join(dir, 'port.png'), landscape(0).toBuffer('image/png'))
  const run = (p) => execute('variables', validate('variables', p), workspace)
  const { result: r } = await run({ input })
  assert.equal(r.count, 3)
  const p = { input, expect: r.inputSha256, settings: { sets: ['Porto'] }, output: 'C.zip' }
  await assert.rejects(() => run(p), /缺少图片/)
  assert(!existsSync(join(dir, 'C.zip')))
  p.settings.assets = [{ input: 'port.png' }]
  const preview = await run({ ...p, output: undefined, dryRun: true })
  assert(preview.preview.length > 30 && preview.result.files.length === 1)
  assert(!existsSync(join(dir, 'C.zip')))
  await run(p)
  assert.ok(unzipSync(readFileSync(join(dir, 'C.zip')))['001-Porto.psd'])
  await assert.rejects(() => run(p))
  await assert.rejects(() => run({ ...p, expect: '0'.repeat(64), output: 'other.zip' }), {
    code: 'STALE_INPUT',
  })
  await assert.rejects(() =>
    run({ ...p, settings: { sets: ['Porto'], assets: [{ input: '../port.png' }] }, output: 'out.zip' }),
  )
  const r2 = await run({ input, settings: p.settings, output: 'named.psb' })
  assert.equal(r2.result.count, 1)
})

test('a lost native target cannot accidentally bind a new layer after reopening', () => {
  const d = createDocument(60, 54, '#ff00ee')
  const id = rect(d)
  bind(d, id, 'pixel', 'Photo', { method: 'fill', clip: true })
  bind(d, id, 'pixel', 'Photo', { method: 'fit' })
  assert.equal(d.variables.bindings[0].clip, false)
  act(d, { op: 'delete', id })
  const next = readBack(d)
  const added = rect(next)
  assert.notEqual(added, id)
  assert.equal(inspectDocument(readBack(next)).variables.unresolved, 1)
  variable(next, 'relink', { id: added, type: 'pixel', sourceId: id })
  assert.equal(inspectDocument(readBack(next)).variables.unresolved, 0)
})
test('the same replacement is editable in layered RGB, Lab, grayscale and CMYK files at each supported depth', () => {
  for (const mode of ['RGB', 'Lab', 'Grayscale', 'CMYK'])
    for (const depth of [8, 16, 32]) {
      if (depth === 32 && ['Lab', 'CMYK'].includes(mode)) continue
      const d = createDocument(108, 54, '#ffedee', { mode, depth, psb: depth !== 8 })
      const id = rect(d)
      const name = act(d, { op: 'text', text: 'Type', x: 20, y: 21, size: 17 })
      bind(d, id, 'pixel', 'Photo', { method: 'fill', clip: true })
      bind(d, name, 'text', 'Word')
      row(d, 'set', 'Row', { values: { Photo: 'A', Word: '海 / M' } })
      const open = readBack(d)
      row(open, 'apply', 'Row', { sourceLayers: { A: 1 } })
      const back = readBack(open)
      assert.equal(back.depth, depth)
      assert.equal(back.mode, mode)
      assert.equal(locate(back, name).l.text.text, '海 / M')
      assert.deepEqual(box(locate(back, id).l), [5, 6, 31, 21])
    }
})
test('variant layout reports, blocks or fits live type around the original anchors without altering the master', async () => {
  const d = readBack(postcard()),
    material = dataMaterials(d, assets(), (c) => c)
  const third = d.variables.sets[2]
  const cfg = { textWidths: { Place: 132, Location: 190 } }
  const notes = []
  const reported = readBack(await variableVariant(d, third, material, 'current', cfg, notes))
  assert.equal(notes.length, 1)
  assert.equal(notes[0].name, 'Place')
  assert.equal(locate(reported, 6).l.text.transform[0], 1)
  await assert.rejects(
    variableVariant(d, third, material, 'current', { ...cfg, textFit: 'error' }),
    /预留长度/,
  )
  await assert.rejects(
    variableVariant(d, third, material, 'current', { ...cfg, textFit: 'shrink', minScale: 0.98 }),
    /仍放不下/,
  )
  const fitted = readBack(await variableVariant(d, third, material, 'current', { ...cfg, textFit: 'shrink' }))
  const l = locate(fitted, 6).l
  assert(l.canvas.width <= 139)
  assert.equal(l.text.text, third.values.Place)
  assert(l.text.transform[0] < 1)
  assert.deepEqual(l.text.transform.slice(4), [19, 168])
  assert.equal(locate(d, 6).l.text.transform[0], 1)
  assert.equal(locate(d, 6).l.text.text, 'Coast')
})
test('paragraph fitting reflows around the whole box using real type, without moving its origin', async () => {
  const d = createDocument(400, 260, '#ffffff')
  const id = act(d, {
    op: 'text',
    x: 40,
    y: 30,
    size: 20,
    color: '#123456',
    text: 'Hi',
    boxWidth: 150,
    boxHeight: 71,
  })
  bind(d, id, 'text', 'Content')
  const text = 'A small town by the sea.\nFour seasons and a long description for reflow.'
  row(d, 'set', 'Row', { values: { Content: text } })
  const source = readBack(d)
  const notes = []
  const m = dataMaterials(source, new Map(), (c) => c)
  const copy = await variableVariant(
    source,
    source.variables.sets[0],
    m,
    'current',
    { textFit: 'shrink' },
    notes,
  )
  assert.deepEqual(notes[0].issues, ['overset'])
  const value = locate(copy, id).l
  assert.equal(value.overset, false)
  const t = locate(readBack(copy), id).l.text
  assert(t.transform[0] < 1)
  assert.deepEqual(t.transform.slice(4), [40, 30])
  assert.equal(t.text, text)
  assert(Math.abs((t.boxBounds[2] - t.boxBounds[0]) * t.transform[0] - 150) < 0.05)
  assert(Math.abs((t.boxBounds[3] - t.boxBounds[1]) * t.transform[3] - 71) < 0.05)
})
