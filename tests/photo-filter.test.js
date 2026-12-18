import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync as read, existsSync } from 'node:fs'
import '../cli/engine.js'
import {
  createDocument as create,
  openDocument as open,
  applyOperation as edit,
  saveDocument as save,
} from '../core/document.js'
import { readSettings, editedAdjustment } from '../core/adjustment-edit.js'
import { profileOf, profileTags, iccFile } from '../core/color-profile.js'
import { workingRGB, sceneRGB } from '../core/working-rgb.js'
import { processTransform, makeColorTransform } from '../core/tone.js'
import { filterFactors } from '../core/photo-color.js'
import { inkLight } from '../core/ink-light.js'
import { verifySaved } from '../core/audit.js'
import { localCMYK } from './local-cmyk.js'
import { byteToPhotoshop } from '../core/precision-word.js'
import { integerLum, restoreLuminosity } from '../core/blend.js'
const kind = 'photo filter'
const photo = (color, density = 1, preserveLuminosity = true) =>
  editedAdjustment(null, { kind, settings: { color, density, preserveLuminosity } }, 'RGB')
const levels = (...v) => v.map((k) => Math.round((k * 65535) / 32768) / 65535)
function check(actual, expected, tolerance) {
  for (const [i, v] of expected.entries())
    assert.ok(Math.abs(actual[i] - v) <= tolerance, actual + ' vs ' + expected)
}

test('photo filter writes Lab dyes and preserves submitted swatches, precision and private bytes', () => {
  for (const depth of [8, 16, 32]) {
    const d = create(7, 4, '#f5aa81', { depth })
    edit(d, {
      op: 'adjustment',
      kind,
      settings: { color: '#ec8a00', density: 0.474, preserveLuminosity: false },
    })
    const fresh = d.layers[1]
    assert.equal(readSettings(fresh.adjustment, d.mode, d).color, '#ec8a00')
    assert.equal(fresh.adjustment.density, 0.47)
    assert.ok(fresh.adjustment.color.l > 0)
    fresh.adjustment.color = { l: 0.7, a: -0.8, b: -0.5 }
    const b = save(d, { psb: true })
    const e = open(b),
      l = e.layers[1]
    const raw = l.adjustmentOrigin.bodies.phfl
    assert.equal(raw[3], 7)
    raw[19] = 102
    const all = readSettings(l.adjustment, e.mode, e)
    assert.equal(all.color, '#00d5ff')
    edit(e, { op: 'editAdjustment', id: l.id, kind, settings: { ...all, density: 0.77 } })
    const bytes = save(e, { psb: true })
    verifySaved(e, bytes)
    const layer = open(bytes).layers[1]
    const next = layer.adjustmentOrigin.bodies.phfl
    assert.deepEqual(next.subarray(0, 12), raw.subarray(0, 12))
    assert.equal(next[19], 102)
    assert.equal(layer.adjustment.density, 0.77)
  }
})
test('native Photo Filter coefficients account for integer Lab axes and density', () => {
  for (const [color, density, expected] of [
    ['#ec8a00', 0.47, [24772, 23047, 18046]],
    ['#6af78c', 0.21, [29159, 30805, 28218]],
    ['#663489', 0.88, [7131, 5931, 10356]],
    ['#0000ff', 1, [4863, 1986, 28360]],
  ])
    assert.deepEqual(
      filterFactors(photo(color, density)).map((x) => x * 32768),
      expected,
    )
  assert.deepEqual(
    filterFactors({ color: { l: 0.7, a: -0.8, b: -0.5 }, density: 0.6 }).map((x) => x * 32768),
    [16145, 21119, 36615],
  )
})
test('16-bit filter matches RGB profile-specific Photoshop samples and retains native Lab lightness', () => {
  const a = photo('#0000ff')
  const input = levels(28277, 30157, 29477)
  for (const [id, r, g] of [
    ['srgb', 28982, 29186],
    ['adobe-rgb', 28844, 29256],
    ['display-p3', 28959, 29198],
    ['prophoto-rgb', 29697, 28822],
    ['rec709', 29075, 29139],
    ['linear-srgb', 29112, 29120],
  ]) {
    const out = []
    makeColorTransform(a, { mode: 'RGB', depth: 16, profile: profileOf(id) })(out, ...input)
    check(
      out.map((x) => Math.round(32768 * x)),
      [r, g, 32768],
      1,
    )
  }
  const p = []
  processTransform(a, { mode: 'Lab', depth: 16 })(p, ...input)
  assert.equal(p[0], input[0])
  check(
    p.map((x) => Math.round(x * 32768)),
    [28277, 31388, 16216],
    1,
  )
  const other = { type: kind, preserveLuminosity: true, density: 0.6, color: { l: 0.7, a: -0.8, b: -0.5 } }
  processTransform(other, { mode: 'Lab', depth: 8 })(p, ...[224, 160, 18].map((x) => x / 255))
  assert.deepEqual(
    p.slice(0, 3).map((x) => Math.round(x * 255)),
    [224, 120, 159],
  )
})
test('scene-linear filter inverts profile adaptation and retains negative RGB and HDR', () => {
  const a = photo('#0000ff')
  for (const [id, ...expected] of [
    ['adobe-rgb', 0.63744, 0.68616, 5.39461],
    ['display-p3', 1.15584, 0.63665, 4.68095],
    ['prophoto-rgb', 1.62077, 0.90871, 3.87944],
  ]) {
    const fn = makeColorTransform(a, { mode: 'RGB', depth: 32, profile: profileOf(id) })
    const p = []
    fn(p, 0.54879, 1.34298, 0.27169)
    check(p, expected, 0.00012)
    fn(p, 0, 0, 1)
    assert.ok(p[0] < 0 && p[2] > 1)
  }
})
test('degenerate ICC primaries fall back without a non-finite transform', () => {
  const src = profileOf('adobe-rgb')
  const bad = { ...src, bytes: src.bytes.slice() }
  const tags = profileTags(bad.bytes)
  tags.get('gXYZ').set(tags.get('rXYZ'))
  assert.equal(workingRGB(bad), undefined)
  assert.equal(sceneRGB(bad), undefined)
  const out = []
  makeColorTransform(photo('#ffe284'), { mode: 'RGB', depth: 16, profile: bad })(out, 0.2, 0.6, 0.87)
  assert.ok(out.every(Number.isFinite))
})
test('8-bit Photo Filter respects native ICC primaries and the document generation on cache reuse', () => {
  // Simulate a legacy sRGB matrix without distributing the system ICC.
  const src = profileOf('srgb')
  const profile = { ...src, bytes: src.bytes.slice() }
  const tags = profileTags(profile.bytes)
  const columns = [[28578, 14581, 912], [25241, 46981, 6362], [9376, 3972, 46799]]
  for (const [i, xyz] of columns.entries()) {
    const b = tags.get('rgb'[i] + 'XYZ')
    const view = new DataView(b.buffer, b.byteOffset, b.length)
    xyz.forEach((n, j) => view.setInt32(8 + j * 4, n))
  }
  const a = {
    type: kind,
    color: { l: 0.6706, a: 32 / 127, b: 120 / 127 },
    density: 0.25,
    preserveLuminosity: true,
  }
  // Inputs, CC 2017 composites and Photoshop 27.4 synthetic RGB swatches.
  const rows = [
    [[92, 61, 29], [94, 61, 30], [94, 60, 29]],
    [[194, 109, 20], [195, 109, 21], [195, 109, 21]],
    [[195, 133, 20], [198, 132, 18], [198, 132, 19]],
    [[225, 170, 23], [229, 169, 17], [229, 169, 17]],
    [[234, 100, 21], [235, 100, 24], [234, 100, 23]],
    [[237, 172, 23], [241, 171, 17], [241, 171, 18]],
    [[57, 53, 34], [59, 52, 32], [60, 52, 33]],
    [[198, 149, 18], [201, 147, 14], [202, 148, 14]],
    [[214, 168, 40], [218, 167, 41], [218, 167, 40]],
  ]
  const doc = { mode: 'RGB', depth: 8, profile }
  for (const readerName of ['Adobe Photoshop CC 2017', 'Adobe Photoshop 2026', undefined, 'Adobe Photoshop CC 2017']) {
    doc.versionInfo = { readerName }
    const fn = makeColorTransform(a, doc)
    for (const [input, old, current] of rows) {
      const out = []
      fn(out, ...input.map((v) => v / 255))
      assert.deepEqual(out.map((v) => Math.round(v * 255)), readerName?.endsWith('2017') ? old : current)
    }
  }
})
test(
  'byte press dye uses the word separation before byte luminosity clipping',
  { skip: !existsSync(localCMYK) },
  () => {
    const workingProfile = iccFile(read(localCMYK))
    const doc = { mode: 'CMYK', depth: 8, workingProfile }
    const colors = [
      [243, 234, 115, 214],
      [9, 9, 9, 255],
      [171, 204, 251, 7],
      [214, 205, 63, 19],
    ]
    let seed = 87931
    for (let i = 0; i < 512; i++) {
      colors.push(
        Array.from({ length: 4 }, () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24),
      )
    }
    for (const [dye, density] of [
      ['#ec8a00', 0.47],
      ['#912bd4', 0.84],
      ['#0000ff', 1],
    ]) {
      const a = photo(dye, density, false)
      const high = processTransform(a, { ...doc, depth: 16 })
      const low = processTransform(a, doc)
      const preserve = processTransform({ ...a, preserveLuminosity: true }, doc)
      for (const pixels of colors) {
        const src = pixels.map((x) => x / 255)
        const bytes = [],
          words = [],
          restored = []
        high(words, ...pixels.map((x) => byteToPhotoshop[x] / 65535))
        low(bytes, ...src)
        assert.deepEqual(
          bytes,
          words.map((v) => Math.round(v * 255) / 255),
        )
        preserve(restored, ...src)
        restoreLuminosity(bytes, bytes[0], bytes[1], bytes[2], integerLum(...src.slice(0, 3), 255), 255)
        bytes[3] = src[3]
        assert.deepEqual(restored, bytes)
      }
    }
  },
)
test(
  'cached press inverse remains tied to its own profile after a document switch',
  { skip: !existsSync(localCMYK) },
  () => {
    const bytes = read(localCMYK)
    const doc = { mode: 'CMYK', depth: 16, profile: iccFile(bytes) }
    const press = inkLight(doc)
    const xyz = press.decode(0.55, 0.39, 0.1, 0.06, [])
    const expected = inkLight({ ...doc, profile: iccFile(bytes) }).separateXYZ(...xyz, [])
    doc.profile = null
    check(press.separateXYZ(...xyz, []), expected, 1e-7)
    const a = photo('#ec8a00', 0.47)
    const out = []
    processTransform(a, { ...doc, profile: iccFile(bytes) })(out, 0.34, 0.78, 0.62, 0.52)
    assert.equal(out[3], 0.52)
    assert.ok(out.every(Number.isFinite))
  },
)

test('legacy RGB swatches use native primaries and retain their color space on a density-only edit', () => {
  for (const [id, depth, hex, expected] of [
    ['srgb', 16, '#ec8a00', [24772, 23047, 18046]],
    ['adobe-rgb', 16, '#ff8b00', [26431, 23905, 17968]],
    ['display-p3', 16, '#fc8400', [25453, 23192, 17549]],
    ['prophoto-rgb', 32, '#ffb400', [30327, 27406, 17367]],
    ['rec709', 16, '#ee9500', [25177, 23621, 18135]],
    ['linear-srgb', 32, '#f6c200', [27142, 26513, 18588]],
  ]) {
    const d = create(9, 7, '#635e34', { depth })
    edit(d, { op: 'colorProfile', action: 'assign', profile: id })
    edit(d, { op: 'adjustment', kind, settings: { density: 0.47 } })
    d.layers[1].adjustment.color = { r: 236, g: 138, b: 0 }
    const e = open(save(d)),
      layer = e.layers[1]
    assert.deepEqual(
      filterFactors(layer.adjustment, e).map((x) => x * 32768),
      expected,
    )
    const s = readSettings(layer.adjustment, e.mode, e)
    assert.equal(s.color, hex)
    edit(e, { op: 'editAdjustment', kind, id: layer.id, settings: { ...s, density: 0.68 } })
    const b = save(e)
    verifySaved(e, b)
    const r = open(b).layers[1]
    assert.deepEqual(
      r.adjustmentOrigin.bodies.phfl.slice(0, 12),
      layer.adjustmentOrigin.bodies.phfl.slice(0, 12),
    )
    assert.deepEqual(r.adjustment.color, { r: 236, g: 138, b: 0 })
    assert.equal(r.adjustment.density, 0.68)
  }
})
