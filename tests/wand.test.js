import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createDocument as create,
  openDocument as open,
  applyOperation as edit,
  saveDocument as save,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { selectionWeight } from '../core/selection-mask.js'
import { layerFrame } from '../core/component-edit.js'
import { plateSamples } from '../core/channels.js'
import { sampleColors } from '../core/measurements.js'
import { pixelsToCanvas } from '../core/field-pixels.js'
import { userMask } from '../core/user-mask.js'
import { nativeData, maskView } from '../core/precision.js'

const sub = (d, o = {}) =>
  edit(d, { op: 'select', kind: 'wand', id: 1, x: 5, y: 6, tolerance: 0, antialias: false, ...o })
const region = (x, width = 20) => ({ x, y: 0, width, height: 20 })
const area = () => region(0)
function split(mode, depth, l, r) {
  const d = create(40, 20, null, { mode, depth, psb: depth === 16 })
  for (const [x, channels] of [
    [0, l],
    [20, r],
  ])
    edit(d, { op: 'fill', id: 1, color: { mode, depth, channels }, selection: region(x) })
  return verifySaved(d, save(d))
}
const match = { colorMatch: 'channels', antialias: true, sampleSize: 3 }
for (const [mode, depth, l, r, standard] of [
  ['CMYK', 8, [0, 0, 0, 2], [0, 0, 0, 76], 40],
  ['CMYK', 16, [0, 0, 0, 3], [0, 0, 0, 31777], 40],
  ['Lab', 8, [131, 0, 239], [131, 0, 250], 20],
  ['Lab', 16, [33400, 0, 61184], [33400, 0, 61185], 40],
  ['RGB', 16, [36500, 1214, 33344], [36500, 1215, 33344], 40],
  ['Grayscale', 16, [37982], [37983], 40],
  ['RGB', 32, [1.1, 0.45, 0.23], [4.1, 0.45, 0.23], 20],
  ['Grayscale', 32, [-1.05], [-1.55], 20],
]) {
  test(mode + ' ' + depth + ' native wand and erase keep distinct file samples', () => {
    const d = split(mode, depth, l, r)
    for (const merged of [false, true]) {
      sub(d, { merged })
      assert.equal(d.selection.width, standard)
      sub(d, { ...match, merged })
      assert.deepEqual(d.selection, area())
    }
    edit(d, { op: 'saveSelection', name: 'Exact' })
    edit(d, { op: 'select', kind: 'none' })
    edit(d, { op: 'bucket', ...match, id: 1, x: 5, y: 6, tolerance: 0, blendMode: 'clear', merged: true })
    const result = verifySaved(d, save(d))
    const alpha = layerFrame(result.layers[0], depth).data
    const plate = plateSamples(result, 0)
    for (let i = 0; i < plate.length; i++) {
      assert.equal(plate[i] > 0, i % 40 < 20)
      assert.equal(alpha[4 * i + 3] > 0, i % 40 >= 20)
    }
    assert.deepEqual(
      sampleColors(result, [{ x: 32, y: 5 }])[0].pixelColor.channels,
      depth === 32 ? r.map(Math.fround) : r,
    )
  })
}

test('Photoshop compares cyclic channel differences and keeps the display matcher available', () => {
  const d = create(40, 20, '#7f7f7f')
  for (const [x, color] of [
    [10, '#9e677f'],
    [20, '#749095'],
    [30, '#748895'],
  ])
    edit(d, { op: 'fill', id: 1, selection: region(x, 10), color })
  sub(d, { tolerance: 32, contiguous: false })
  const weights = () => [3, 13, 23, 33].map((x) => selectionWeight(d.selection, x, 6))
  assert.deepEqual(weights(), [255, 0, 255, 255])
  sub(d, { tolerance: 32, contiguous: false, colorMatch: 'display' })
  assert.deepEqual(weights(), [255, 255, 255, 255])
})

test('a one-pixel outside ring varies with contrast and leaves the selected interior intact', () => {
  const d = create(40, 20, '#000000')
  for (const [v, expected] of [
    [40, 131],
    [128, 126],
  ]) {
    const color = '#' + v.toString(16).repeat(3)
    edit(d, { op: 'fill', id: 1, selection: region(20), color })
    sub(d, { antialias: true })
    assert.deepEqual(
      [18, 19, 20, 21].map((x) => selectionWeight(d.selection, x, 3)),
      [255, 255, expected, 0],
    )
    edit(d, { op: 'select', kind: 'none' })
  }
})

test('visible and transparent pixels use different depth-aware cutoffs in a 16 bit file', () => {
  const d = create(40, 20, null, { depth: 16 })
  const data = new Uint16Array(40 * 20 * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = data[i + 1] = data[i + 2] = 1234
    data[i + 3] = i % 160 >= 80 ? 118 : 0
  }
  d.layers[0].canvas = pixelsToCanvas({ width: 40, height: 20, data })
  const e = open(save(d))
  sub(e, { merged: true })
  assert.equal(e.selection.width, 40)
  sub(e, { ...match, merged: true })
  assert.deepEqual(e.selection, area())
  assert.deepEqual(sampleColors(e, [{ x: 36, y: 3 }])[0].pixelColor.channels, [1234, 1234, 1234])
})

test('bucket compares high precision components, masks and extra channels before painting', () => {
  for (const target of ['component', 'channel', 'mask']) {
    const d = split('RGB', 16, [1200, 31000, 42000], [1201, 31000, 42000])
    if (target === 'channel') {
      edit(d, { op: 'channel', action: 'add', name: 'Plate', origin: 'component', index: 0 })
    }
    if (target === 'mask') {
      edit(d, { op: 'mask', id: 1, ...region(0, 40) })
      const plane = new Uint16Array(40 * 20 * 4)
      for (let i = 0; i < plane.length; i += 4) {
        plane[i] = plane[i + 1] = plane[i + 2] = i % 160 < 80 ? 1200 : 1201
        plane[i + 3] = 65535
      }
      userMask(d.layers[0]).canvas = maskView({ width: 40, height: 20, data: plane })
    }
    edit(d, { op: 'bucket', ...match, id: 1, target, index: 0, x: 6, y: 5, tolerance: 0, color: '#ffffff' })
    const e = verifySaved(d, save(d))
    let data =
      target === 'component'
        ? layerFrame(e.layers[0], 16).data
        : target === 'channel'
          ? plateSamples(e, 0)
          : nativeData(userMask(e.layers[0]).canvas).data
    const at = (x) => data[x * (target === 'channel' ? 1 : 4)]
    assert.deepEqual([at(8), at(30)], [65535, 1201], target)
  }
})

test('a shifted layer, transparent exterior and prior selection stay in document coordinates', () => {
  const d = split('RGB', 16, [12345, 43000, 50000], [35888, 72, 54888])
  edit(d, { op: 'move', id: 1, x: 7, y: -3 })
  sub(d, { ...match, x: 2 })
  assert.equal(selectionWeight(d.selection, 4, 4), 255)
  assert.equal(selectionWeight(d.selection, 8, 6), 0)
  assert.equal(selectionWeight(d.selection, 31, 18), 255)
  sub(d, { ...match, x: 9 })
  assert.deepEqual(d.selection, { x: 7, y: 0, width: 20, height: 17 })
  const s = { x: 9, y: 1, width: 17, height: 12 }
  edit(d, { op: 'bucket', id: 1, x: 9, y: 6, selection: s, color: '#ffff00', tolerance: 32 })
  const p = sampleColors(d, [
    { x: 8, y: 6 },
    { x: 10, y: 6 },
    { x: 26, y: 6 },
  ]).map((z) => z.pixelColor.channels)
  assert.deepEqual(p, [
    [12345, 43000, 50000],
    [65535, 65535, 0],
    [12345, 43000, 50000],
  ])
})

test('invalid sampling parameters fail without dirtying the source', () => {
  const d = open(save(create(40, 20, '#123456', { depth: 16 })))
  for (const bad of [
    { colorMatch: 'screen' },
    { tolerance: 256 },
    { sampleSize: 0 },
    { sampleSize: 102 },
    { merged: 'yes' },
    { contiguous: 0 },
    { antialias: 'false' },
  ]) {
    assert.throws(() => sub(d, bad))
    assert.throws(() => edit(d, { op: 'bucket', id: 1, x: 3, y: 3, color: '#ffffff', ...bad }))
  }
  assert.deepEqual(save(d), d.original)
})

for (const mode of ['RGB', 'Grayscale']) {
  test(mode + ' 8-bit low-alpha sampling, eraser, brush and clear keep hidden color without a matte', () => {
    const d = create(40, 20, null, { mode })
    const channels = mode === 'Grayscale' ? [143] : [127, 83, 23]
    const sample = { mode, depth: 8, channels }
    const raw = new Uint8ClampedArray(40 * 20 * 4)
    for (let i = 0; i < raw.length; i += 4)
      raw.set([channels[0], channels[1] ?? 143, channels[2] ?? 143, i % 160 < 80 ? 1 : 255], i)
    d.layers[0].canvas = pixelsToCanvas({ width: 40, height: 20, data: raw })
    const e = open(save(d))
    const [color] = sampleColors(e, [{ x: 3, y: 2 }])
    assert.deepEqual(color.pixelColor, sample)
    const source = layerFrame(e.layers[0], 8).data.slice()
    for (const operation of [
      { op: 'bucket', x: 33, y: 5, colorMatch: 'channels', tolerance: 0, blendMode: 'clear' },
      { op: 'clear' },
      { op: 'stroke', erase: true, size: 13, points: [[33, 5]], brush: { shape: 'pencil' } },
    ]) {
      const f = open(save(d))
      edit(f, { ...operation, id: 1, selection: region(20) })
      const after = verifySaved(f, save(f))
      const data = layerFrame(after.layers[0], 8).data
      assert.equal(data[4 * (5 * 40 + 33) + 3], 0)
      for (let i = 0; i < data.length; i++) if (i % 4 !== 3 || i % 160 < 80) assert.equal(data[i], source[i])
      edit(after, {
        op: 'stroke',
        id: 1,
        color: color.pixelColor,
        size: 9,
        points: [[33, 5]],
        brush: { shape: 'pencil' },
      })
      assert.deepEqual(sampleColors(open(save(after)), [{ x: 33, y: 5 }])[0].pixelColor, sample)
    }
  })
}
