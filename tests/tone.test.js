import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument,
  applyOperation as act,
  saveDocument,
  snapshot,
  renderDocument,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import {
  readTonePreset,
  writeTonePreset,
  tonePreset,
  presetInputs,
  applyTonePreset,
} from '../core/tone-preset.js'
import {
  histogramData,
  histogramSource,
  histogramStats,
  histogramSummary,
  sampleTone,
} from '../core/histogram.js'
import { clipLevels, autoTone, midtoneGamma } from '../core/auto-tone.js'
import { be16, be32, signature } from '../core/resources.js'
import { linearMap } from '../core/curve-record.js'
import { attachData } from '../core/precision.js'
import { concatBytes as join, maxSample } from '../core/channel-bytes.js'
import { processHistogram, plateSamples } from '../core/channels.js'
import { toneFixture } from './tone-fixture.js'
import { inkCard } from './ink-fixture.js'

const close = (a, b, eps = 1e-4) => assert(Math.abs(a - b) < eps, a + ' != ' + b)
const round = (d) => verifySaved(d, saveDocument(d))
const bin = (a) => Math.min(255, Math.max(0, Math.round(a * 255)))
test('whole image and selected range statistics use every pixel across tile boundaries', () => {
  const d = toneFixture(1024, 513)
  const data = histogramData(d),
    stats = data.table.red.stats
  assert.equal(data.pixels, 1024 * 513)
  assert(data.table.red.bins.every((n) => n === 2052))
  assert.equal(stats.first, 0)
  assert.equal(stats.last, 255)
  assert.equal(stats.mean, 127.5)
  assert.equal(stats.median, 127)
  close(stats.deviation, Math.sqrt((256 * 256 - 1) / 12))
  const red = histogramSummary(data, { low: 32, high: 95, channel: 'red' }).channels.red
  assert.equal(red.count, 64 * 2052)
  assert.equal(red.percent, 25)
  assert.equal(red.percentile, 37.5)
  assert.throws(() => histogramStats(data.table.red.bins, 50, 3))
  assert.throws(() => histogramSummary(data, { channel: 'x' }))
  const g = d.layers[0].canvas.getContext('2d')
  g.fillStyle = '#0123fe'
  g.fillRect(1021, 512, 1, 1)
  assert.equal(histogramData(d).table.blue.bins[254], 1)
  assert.equal(sampleTone(d, 1021, 512).blue, 254)
  act(d, { op: 'select', kind: 'rectangle', x: 511, y: 501, width: 10, height: 12 })
  const cut = histogramData(d)
  assert.equal(cut.table.green.count, 120)
  assert.equal(cut.table.red.bins[127], 12)
  assert.equal(histogramData(d, { selection: false }).pixels, 1024 * 513)
})
test('the adjustment input excludes layers above the target, and includes the active one when inserting', () => {
  const d = toneFixture()
  const second = act(d, { op: 'rect', x: 0, y: 0, width: 1024, height: 512, color: '#615040' })
  const third = act(d, { op: 'adjustment', kind: 'invert' })
  assert.equal(histogramData(d, { source: 'below', id: second }).table.red.stats.mean, 127.5)
  assert.equal(histogramData(d, { source: 'through', id: second }).table.red.stats.mean, 97)
  assert.equal(histogramData(d, { source: 'below', id: third }).table.red.stats.mean, 97)
  assert.equal(histogramData(d).table.red.stats.mean, 158)
  assert.throws(() => histogramSource(d, 'layer', third))
  assert.throws(() => histogramSource(d, 'below', 99))
  act(d, { op: 'set', id: second, visible: false })
  assert.equal(histogramData(d, { source: 'layer', id: second }).table.red.stats.mean, 97)
  const id = act(d, {
    op: 'adjustment',
    kind: 'levels',
    above: 1,
    auto: { method: 'tone', shadows: 0, highlights: 0 },
  })
  const layer = d.layers[1]
  assert.equal(layer.id, id)
  assert.equal(layer.adjustment.channels[2].shadowInput, 36)
  assert.equal(layer.adjustment.channels[2].highlightInput, 209)
  act(d, { op: 'editAdjustment', id, kind: 'levels', auto: { method: 'tone', shadows: 2 } })
  assert.equal(d.layers[1].adjustment.channels[2].shadowInput, 39)
  round(d)
})
test('coverage, alpha and high dynamic range counts are independent of display quantization', () => {
  const d = createDocument(4, 1, null, { depth: 32 })
  const data = Float32Array.of(-0.12, 0.02, 0.03, 1, 3, 1.1, 0.5, 0.5, 0, 0, 0, 0, 0.125, 0.5, 0.88, 1)
  attachData(d.layers[0].canvas, { width: 4, height: 1, data })
  d.selection = { x: 0, y: 0, width: 4, height: 1, mask: Uint8Array.of(255, 128, 255, 0) }
  const result = histogramData(d, { weighted: true })
  const { red, alpha } = result.table
  assert.equal(result.pixels, 3)
  assert.equal(result.visible, 2)
  close(red.count, 1 + 64 / 255)
  close(alpha.count, 2 + 128 / 255)
  assert.equal(alpha.bins[0], 1)
  assert.equal(red.under, 1)
  close(red.over, 64 / 255)
  close(red.minimum, -0.12)
  assert.equal(red.maximum, 3)
  assert.throws(() => sampleTone(d, 2, 0), /透明/)
})
test('native cyan, black, Lab and extra spot channels are counted directly', () => {
  for (const mode of ['Lab', 'CMYK']) {
    const src = inkCard(mode, 16, false, 44, 23)
    act(src, { op: 'channel', action: 'add', name: 'First', value: 176 })
    act(src, { op: 'channel', action: 'add', name: 'Spot', kind: 'spot', color: '#c74538', value: 195 })
    const d = round(src)
    const result = histogramData(d, { plate: 1 })
    const raw = plateSamples(d, 1),
      v = Array.from({ length: 256 }, () => 0)
    for (const x of raw) v[bin(x / maxSample(16))]++
    assert.deepEqual([...result.table.plate.bins], v)
    for (const [index, key] of result.components.entries())
      assert.deepEqual([...result.table[key].bins], [...processHistogram(d, index)])
  }
})
test('curve files preserve version 1 extra records, version 4 files, single targets, and arbitrary maps', () => {
  const points = join([3, 0, 0, 177, 130, 251, 255].map(be16))
  const one = join([be16(1), be16(1), points, signature('Crv '), be16(4), be32(1), be16(0), points, be16(19)])
  const library = readTonePreset(one, 's.acv')
  assert.deepEqual(one, writeTonePreset(library))
  const single = presetInputs(library, 'CMYK', 'black')
  assert.deepEqual(Object.keys(single.curves), ['black'])
  assert.deepEqual(single.curves.black[1], [130, 177])
  const d = toneFixture(32, 24)
  act(d, applyTonePreset({ op: 'adjustment', kind: 'curves', library: 's.acv' }, library, 'RGB'))
  const after = round(d)
  const full = tonePreset(after.layers[1].adjustment, 'RGB')
  const copied = readTonePreset(writeTonePreset(full), 'ACV')
  assert.equal(copied.rows.size, 5)
  assert.deepEqual(copied.rows.get(0), library.rows.get(0))
  const rgb = Uint8Array.from([...linearMap(), ...linearMap().reverse(), ...linearMap().fill(127)])
  const amp = readTonePreset(rgb, 'set.amp')
  assert.deepEqual(writeTonePreset(amp), rgb)
  const gray = presetInputs(amp, 'Grayscale')
  assert.equal(gray.maps.gray[0], 164)
  const all = presetInputs(amp, 'RGB')
  assert.equal(all.maps.rgb[128], 128)
  assert.equal(all.maps.green[127], 128)
  act(d, { op: 'adjustment', ...all })
  const back = tonePreset(round(d).layers.at(-1).adjustment, 'RGB')
  assert.deepEqual(writeTonePreset(back).slice(256), rgb)
})
test('level presets use complete input and output defaults and respect single-channel order', () => {
  const d = createDocument(16, 16, '#435375', { mode: 'Grayscale' })
  act(d, {
    op: 'adjustment',
    kind: 'levels',
    settings: { 'gray.midtoneInput': 1.48, 'gray.highlightOutput': 230 },
  })
  const preset = tonePreset(round(d).layers[1].adjustment, d.mode)
  const bytes = writeTonePreset(preset)
  assert.equal(bytes.length, 630)
  const ext = join([bytes, be32(0x11223344)])
  const loaded = readTonePreset(ext, 'x.ALV')
  assert.deepEqual(loaded.rows.get(0), [0, 255, 0, 230, 1.48])
  assert.deepEqual(loaded.rows.get(27), [0, 0, 0, 0, 0])
  assert.deepEqual(loaded.rows.get(58), [0, 255, 0, 255, 1])
  assert.deepEqual(writeTonePreset(loaded), ext)
  const command = presetInputs(loaded, 'RGB', 'blue')
  assert.equal(command.settings['blue.midtoneInput'], 1.48)
  assert.equal(command.settings['blue.highlightOutput'], 230)
  const old = readTonePreset(bytes.slice(0, 292), 'alv')
  assert.deepEqual(old.rows.get(0), loaded.rows.get(0))
})
test('malformed files, mixed parameters and unsupported auto methods fail before edits', () => {
  const row = [2, 0, 9, 255, 9]
  for (const [type, data] of [
    ['amp', new Uint8Array(255)],
    ['acv', join([4, 1, ...row].map(be16))],
    ['alv', be16(2)],
    ['acv', join([be16(1), be16(1), be16(9000)])],
    ['acv', join([be16(4), be16(512)])],
    ['bogus', be32(1)],
  ])
    assert.throws(() => readTonePreset(data, type))
  const d = toneFixture(64, 20),
    raw = saveDocument(d)
  for (const opt of [
    { kind: 'levels', auto: { method: 'equalize' } },
    { kind: 'curves', auto: { method: 'unknown' } },
    { kind: 'curves', channel: 'red' },
    { kind: 'curves', auto: { method: 'balance' }, maps: {} },
    { kind: 'levels', auto: { method: 'tone', shadows: -2 } },
  ])
    assert.throws(() => act(d, { op: 'adjustment', ...opt }))
  assert.equal(d.layers.length, 1)
  assert.deepEqual(raw, saveDocument(d))
})
test('automatic edits are masked, preserve history and reopen as native point, levels and table records', () => {
  const d = toneFixture(512, 80),
    data = histogramData(d)
  assert.deepEqual(clipLevels(data.table.red.bins, 2, 2), [5, 250])
  assert.equal(midtoneGamma(128), 1)
  const empty = histogramData(createDocument(4, 4))
  assert.throws(() => autoTone(empty, 'levels', { method: 'tone' }))
  const base = snapshot(d)
  act(d, { op: 'select', kind: 'rectangle', x: 15, y: 10, width: 462, height: 48 })
  act(d, { op: 'adjustment', kind: 'curves', auto: { method: 'balance' } })
  act(d, { op: 'adjustment', kind: 'levels', auto: { method: 'color' } })
  act(d, { op: 'adjustment', kind: 'curves', auto: { method: 'equalize' } })
  assert.equal(base.layers.length, 1)
  const e = round(d)
  assert.equal(e.layers[1].adjustment.channels[0].length, 3)
  assert(e.layers[2].adjustment.channels[3].shadowInput > 0)
  assert.equal(e.layers[3].adjustment.values[0].length, 256)
  assert(e.layers.slice(1).every((l) => l.mask.canvas.width === 462))
  const out = (doc) => renderDocument(doc).getContext('2d').getImageData(2, 2, 500, 1).data
  assert.deepEqual(out(e), out(base))
})
