import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execute } from '../cli/engine.js'
import { Workspace } from '../cli/files.js'
import { validate } from '../cli/schema.js'
import { trial } from '../app/canvas-actions.js'
import {
  createDocument,
  openDocument,
  applyOperation as edit,
  saveDocument,
  snapshot,
  renderDocument,
} from '../core/document.js'
import { readAct, writeAct, currentTable, tableInfo, colorTable } from '../core/color-table.js'
import { matchTable, indexedSamples, paletteMethods } from '../core/indexed-color.js'
import { bitmapSamples, screenShapes } from '../core/mode-screen.js'
import { scanPSD } from '../core/preserve.js'
import { plateSamples, originalPlane } from '../core/channels.js'
import { verifySaved } from '../core/audit.js'
const samples = (d) => originalPlane(d.original, scanPSD(d.original), 0)
const saved = (d) => verifySaved(d, saveDocument(d))
const pix = (d, x = 0, y = 0) => Array.from(renderDocument(d).getContext('2d').getImageData(x, y, 1, 1).data)
const convert = (d, mode, params) => edit(d, { op: 'convertMode', mode, flatten: true, ...params })
const palette = ['#3f2531', '#7e59a0', '#207866', '#ffd672']
test('ACT files with 256 triples, extension, transparency, duplicate entries and padding', () => {
  const raw = Uint8Array.from({ length: 768 }, (_, i) => i & 255)
  assert.deepEqual(writeAct(readAct(raw)), raw)
  const table = colorTable([...palette, palette[0]], 2)
  const act = writeAct(table)
  act[37] = 0xf5
  assert.deepEqual(tableInfo(readAct(act)), { colors: [...palette, palette[0]], transparent: 2 })
  assert.deepEqual(writeAct(readAct(act)), act)
  assert.throws(() => readAct(new Uint8Array(767)))
  assert.throws(() => colorTable([], 0))
  act[770] = 1
  assert.throws(() => readAct(act))
})
test('adaptive, selective, perceptual, web, grayscale and ACT palettes are deterministic', () => {
  const w = 128,
    h = 16
  const rgb = [1, 17, 53].map((v, j) =>
    Uint8Array.from({ length: w * h }, (_, i) => (i * v + (i >> j) * 23) & 255),
  )
  for (const paletteMethod of paletteMethods) {
    const o = { paletteMethod, colors: 16 }
    if (paletteMethod === 'custom') o.palette = palette
    if (paletteMethod === 'exact') {
      assert.throws(() => indexedSamples(rgb, null, w, h, o), /颜色/)
      continue
    }
    for (const dithering of ['none', 'diffusion', 'noise', 'pattern']) {
      const a = indexedSamples(rgb, null, w, h, { ...o, dithering })
      assert.deepEqual(a, indexedSamples(rgb, null, w, h, { ...o, dithering }))
      assert.ok(a.table.palette.length <= (paletteMethod === 'web' ? 216 : 16))
      assert.ok(!a.indices.some((i) => i >= a.table.palette.length))
    }
  }
  const exact = indexedSamples(
    rgb.map((p) => p.subarray(0, 4)),
    null,
    2,
    2,
    { paletteMethod: 'exact', forced: ['#010203'] },
  )
  assert.equal(tableInfo(exact.table).colors[0], '#010203')
  assert.throws(() => indexedSamples(rgb, null, w, h, { colors: 2, forced: palette }))
  assert.throws(() => indexedSamples(rgb, null, w, h, { paletteMethod: 'custom' }))
})
test('palette tree agrees with weighted exhaustive search, skips transparent duplicate colors', () => {
  const all = Array.from({ length: 171 }, (_, i) => ({
    r: (i * 71) % 256,
    g: (i * 101) % 256,
    b: (i * 11) % 256,
  }))
  all.push(all[0], all[1])
  const search = matchTable(colorTable(all, 0))
  for (let i = 0; i < 512; i++) {
    const [x, y, z] = [33, 18, 67].map((k) => (i * k) % 256)
    const score = all.map(({ r, g, b }, j) =>
      j ? 2 * (r - x) ** 2 + 4 * (g - y) ** 2 + (b - z) ** 2 : Infinity,
    )
    assert.equal(search.nearest(x, y, z), score.indexOf(Math.min(...score)))
  }
})
for (const psb of [true, false])
  test('immutable index changes and transparent expansion, including extra spot data, PSB ' + psb, () => {
    const d = createDocument(17, 11, null, { psb })
    edit(d, { op: 'rect', color: '#224488', x: 0, y: 0, width: 5, height: 6 })
    edit(d, { op: 'channel', action: 'add', kind: 'spot', name: '白墨', value: 133 })
    const base = saveDocument(d)
    assert.throws(() => edit(d, { op: 'convertMode', mode: 'Indexed' }), /flatten/)
    assert.deepEqual(saveDocument(d), base)
    convert(d, 'Indexed', { paletteMethod: 'exact' })
    const index = samples(d)
    assert.equal(index[0], 0)
    assert.equal(index[16], 1)
    assert.equal(d.transparencyIndex, 1)
    assert.equal(d.paletteSize, 2)
    assert.ok(plateSamples(d, 0).every((n) => n === 133))
    const before = snapshot(d)
    edit(d, { op: 'colorTable', changes: [{ index: 0, color: '#aabbcc' }] })
    assert.deepEqual(samples(d), index)
    assert.deepEqual(pix(before), [34, 68, 136, 255])
    assert.deepEqual(pix(saved(d)), [170, 187, 204, 255])
    assert.throws(() => edit(d, { op: 'colorTable', palette: ['#ff0000'] }), /太短/)
    edit(d, { op: 'colorTable', transparent: -1 })
    assert.equal(pix(saved(d), 16)[3], 255)
    edit(d, { op: 'colorTable', transparent: 1 })
    edit(d, { op: 'convertMode', mode: 'RGB', depth: 16 })
    assert.equal(pix(saved(d), 16)[3], 0)
    assert.equal(d.plates[0].name, '白墨')
    assert.ok(plateSamples(d, 0).every((n) => n === 133 * 257))
    assert.equal(saved(d).layers.length, 1)
    assert.equal(d.psb, psb)
  })
test('bitmap row padding, explicit channel loss, custom pattern, halftone coverage and conversion back', () => {
  const base = createDocument(15, 7, '#222222')
  edit(base, { op: 'rect', x: 3, y: 0, width: 12, height: 7, color: '#eeeeee' })
  edit(base, { op: 'channel', action: 'add', kind: 'spot', name: 'ink' })
  assert.throws(() => convert(base, 'Bitmap'), /附加/)
  const d = snapshot(base)
  convert(d, 'Bitmap', { dropChannels: true, dithering: 'threshold' })
  assert.equal(d.depth, 1)
  assert.equal(d.plates, undefined)
  assert.deepEqual(Array.from(samples(d).slice(0, 15)), [0, 0, 0, ...Array(12).fill(255)])
  assert.equal(d.original.at(-1) & 1, 0)
  edit(d, { op: 'convertMode', mode: 'RGB', depth: 8 })
  assert.deepEqual(pix(saved(d), 6), [255, 255, 255, 255])
  const pattern = snapshot(base)
  edit(pattern, { op: 'pattern', action: 'define', name: 'gray' })
  convert(pattern, 'Bitmap', { dithering: 'custom', dropChannels: true, patternId: '@last' })
  assert.equal(pattern.mode, 'Bitmap')
  for (const screenShape of screenShapes) {
    const a = bitmapSamples(
      new Uint8Array(65536).fill(128),
      256,
      256,
      { dithering: 'halftone', screenAngle: 22.5, screenShape },
      300,
    )
    assert.ok(Math.abs(a.filter((x) => x).length / a.length - 0.5) < 0.02)
  }
})
test('RGB to multichannel to mapped RGB keeps independent spot plates and document resolution', () => {
  const src = createDocument(8, 9, '#987654', { depth: 16, resolution: 300 })
  edit(src, { op: 'channel', action: 'add', name: 'cut', kind: 'spot', value: 191 })
  convert(src, 'Multichannel')
  assert.deepEqual(
    src.plates.map((p) => p.name),
    ['青', '洋红', '黄', 'cut'],
  )
  assert.equal(src.depth, 16)
  assert.equal(plateSamples(src, 2)[0], 84 * 257)
  assert.throws(() => edit(src, { op: 'convertMode', mode: 'RGB', sourceChannels: [4, 2, 0] }))
  edit(src, { op: 'convertMode', mode: 'RGB', sourceChannels: [2, 1, 0] })
  const d = saved(src)
  assert.deepEqual(pix(d), [84, 118, 152, 255])
  assert.equal(d.plates.length, 4)
  assert.equal(d.resolution, 300)
})
test('project-scoped CLI and MCP handle imported ACT and explicit replacement while canvas rejects paths', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'photosuper-act-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const ws = new Workspace(dir)
  const run = async (k, p) => (await execute(k, validate(k, p), ws)).result
  const args = { width: 18, height: 12, background: '#abcdef' }
  const op = { op: 'convertMode', mode: 'Indexed', flatten: true, palette }
  await run('new', { ...args, ops: [op], output: 'a.psd' })
  const listed = await run('table', { document: 'a.psd', output: 'a.act' })
  assert.deepEqual(listed.colors, palette)
  await run('new', { ...args, ops: [{ ...op, palette: undefined, paletteFile: 'a.act' }], output: 'b.psd' })
  assert.deepEqual((await run('table', { document: 'b.psd' })).colors, palette)
  await run('apply', {
    input: 'b.psd',
    ops: [{ op: 'colorTable', changes: [{ index: 0, color: '#000000' }] }],
    output: 'c.psd',
  })
  assert.deepEqual(
    samples(openDocument(readFileSync(join(dir, 'a.psd')))),
    samples(openDocument(readFileSync(join(dir, 'c.psd')))),
  )
  await assert.rejects(() => run('table', { library: '../foreign.act' }))
  await assert.rejects(() => run('table', { document: 'a.psd', output: 'a.act' }))
  await assert.rejects(
    () => trial('[{"op":"colorTable","paletteFile":"mine.act"}]', createDocument(5, 5)),
    /CLI/,
  )
})
