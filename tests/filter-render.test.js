import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import { runFilter } from '../core/smart-filter.js'
import { filterItem } from '../core/filter-catalog.js'
import { straightData } from '../core/precision.js'
import {
  createDocument,
  openDocument,
  saveDocument,
  locate,
  applyOperation as act,
  renderDocument,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'

function frame(w, h, fn) {
  const pixels = new Float32Array(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g = r, b = r, a = 1] = fn(x, y)
      pixels.set([r, g, b, a], 4 * (y * w + x))
    }
  return pixels
}
function filter(w, h, fn, kind, params, mode = 'RGB') {
  const src = frame(w, h, fn)
  const dst = runFilter(src, w, h, filterItem({ kind, params }), { mode, depth: 8 })
  assert.ok(dst.every(Number.isFinite), kind)
  return dst
}
const close = (a, b, epsilon = 1e-6) => assert.ok(Math.abs(a - b) < epsilon, `${a} != ${b}`)
test('Contour levels distinguish the two sides at equality; relief uses symmetric half-height taps', () => {
  const input = (x) => [[0, 126 / 255, 128 / 255, 1][x]]
  for (const [edge, expected] of [
    ['upper', [1, 0, 1, 1]],
    ['lower', [1, 1, 0, 1]],
  ]) {
    const p = filter(4, 1, input, 'trace contour', { edge, level: 128 })
    assert.deepEqual([...p.filter((_, i) => i % 4 === 0)], expected)
  }
  const uniform = filter(5, 3, () => [0.2, 0.7, 0.4, 0.5], 'emboss', { angle: -45, height: 3, amount: 130 })
  for (let i = 0; i < uniform.length; i++) close(uniform[i], i % 4 === 3 ? 0.5 : 128 / 255)
  const edge = filter(3, 1, (x) => (x === 0 ? [0.7, 0, 0, 0] : [0.6]), 'emboss', {
    angle: 0,
    height: 2,
    amount: 100,
  })
  close(edge[4], 0.6)
  assert.equal(edge[3], 0)
})
test('Shear anchors project to scan lines, including the two-point and tiny-image cases', () => {
  const p = filter(128, 32, (x) => [x / 128], 'shear', {
    points: [
      [0, 1],
      [12, 64],
      [0, 128],
    ],
  })
  close(p[64 * 4], 0.5)
  close(p[(16 * 128 + 64) * 4], 52 / 128)
  filter(3, 1, (x) => [x / 3], 'shear', {
    points: [
      [0, 1],
      [12, 64],
      [0, 128],
    ],
  })
  const straight = filter(25, 33, (x, y) => [x / 25, y / 33], 'shear', {
    points: [
      [0, 1],
      [0, 128],
    ],
  })
  assert.deepEqual(
    straight,
    frame(25, 33, (x, y) => [x / 25, y / 33]),
  )
})
test('Medium ripple tiles in two dimensions. Pond ridges translate both coordinates together', () => {
  const fn = (x, y) => [x / 220, y / 220, 0.5]
  const ripple = filter(220, 220, fn, 'ripple', { amount: 100, size: 'medium' })
  const pos = (x, y) => (y * 220 + x) * 4
  for (const [x, y] of [
    [10, 19],
    [38, 64],
    [84, 26],
  ]) {
    const k = pos(x, y)
    for (const j of [pos(x + 99, y), pos(x, y + 99)])
      for (let c = 0; c < 2; c++) {
        close(
          ripple[k + c] - ripple[j + c],
          (k - j) / 4 === -99 ? (c === 0 ? -99 / 220 : 0) : c === 1 ? -99 / 220 : 0,
        )
      }
  }
  assert.deepEqual(filter(17, 20, fn, 'ripple', { amount: 0 }), frame(17, 20, fn))
  const pond = filter(220, 220, fn, 'zigzag', { amount: 10, ridges: 1, style: 'pond ripples' })
  const k = pos(110, 165)
  close(pond[k], 120 / 220)
  close(pond[k + 1], 175 / 220)
  close(pond[pos(0, 0)], 0)
  close(pond[pos(110, 110)], 0.5)
})
test('Halftone uses a central screen with integrated dot coverage and mode-specific angles', () => {
  const flat = () => [220 / 255, 220 / 255, 220 / 255, 0.75]
  const params = { radius: 8, angle1: 90, angle2: 0, angle3: 45, angle4: 0 }
  const gray = filter(96, 96, flat, 'color halftone', params, 'Grayscale')
  const center = 4 * (48 * 96 + 48)
  assert.equal(gray[center], 0)
  assert.equal(gray[center + 3], 0.75)
  let ink = 0
  for (let j = 42; j < 54; j++) for (let i = 42; i < 54; i++) ink += 1 - gray[4 * (j * 96 + i)]
  close(ink, (128 * 35) / 255, 0.001)
  assert.deepEqual(gray, filter(96, 96, flat, 'color halftone', { ...params, angle4: 73 }, 'Grayscale'))
  const rgb = filter(96, 96, flat, 'color halftone', params)
  assert.notEqual(rgb[center + 4 * 11], rgb[center + 4 * 11 + 2])
  for (const [w, h] of [
    [1, 501],
    [501, 1],
    [1, 1],
    [21, 27],
  ]) {
    const empty = filter(w, h, () => [1], 'color halftone', params)
    assert.ok(empty.every((v) => v === 1))
    filter(w, h, () => [0, 0, 0, 0], 'color halftone', params)
  }
})

function imported(kind = 'clouds', selection) {
  const src = createDocument(31, 25, '#1a4f82')
  const d = createDocument(31, 25)
  const id = act(d, {
    op: 'placeSmart',
    canvas: renderDocument(src),
    data: saveDocument(src),
    filename: 'Filter.psd',
  })
  act(d, { op: 'smartFilter', kind, id, selection })
  // Stand in for an independent plug-in with a deliberately different
  // renderer. The PSD stores its layer composite independently of the input.
  const l = locate(d, id).l
  const ctx = l.canvas.getContext('2d')
  const original = ctx.getImageData(0, 0, 31, 25)
  for (let i = 0; i < original.data.length; i += 4) original.data.set([240, 91, 52, 255], i)
  const bitmap = renderDocument(src)
  bitmap.getContext('2d').putImageData(original, 0, 0)
  l.canvas = bitmap
  l.left = 0
  l.top = 0
  const bytes = saveDocument(d)
  return { doc: openDocument(bytes), id, bytes }
}
const at = (doc, id, x = 4, y = 5) => {
  const l = locate(doc, id).l
  return [...l.canvas.getContext('2d').getImageData(x - l.left, y - l.top, 1, 1).data]
}
test('Native imported effect is reused through masks, fade, new stages, movement and visibility', () => {
  const { doc, id, bytes } = imported()
  const orig = [240, 91, 52, 255]
  const original = locate(doc, id).l
  assert.deepEqual(at(doc, id), orig)
  assert.ok(straightData(original.canvas))
  const change = (action, options) => act(doc, { op: 'smartFilter', id, action, ...options })
  change('stack', { enabled: false })
  assert.deepEqual(at(doc, id), [26, 79, 130, 255])
  change('stack', { enabled: true, maskLinked: true })
  assert.equal(locate(doc, id).l.canvas, original.canvas)
  const saved = saveDocument(doc)
  const raw = (data) => {
    const r = scanPSD(data).records[original.source]
    return Buffer.from(data.subarray(r.dataStart, r.dataEnd))
  }
  assert.deepEqual(raw(saved), raw(bytes))
  change('update', { index: 0, opacity: 0.5 })
  assert.deepEqual(at(doc, id), [133, 85, 91, 255])
  change('update', { index: 0, opacity: 1 })
  change('add', { kind: 'invert' })
  assert.deepEqual(at(doc, id), [15, 164, 203, 255])
  change('remove', { index: 0 })
  act(doc, { op: 'filterMask', id, action: 'fill', value: 0, selection: { x: 0, y: 0, width: 8, height: 9 } })
  assert.deepEqual(at(doc, id), [26, 79, 130, 255])
  assert.deepEqual(at(doc, id, 20, 16), orig)
  act(doc, { op: 'move', id, x: 2, y: 1 })
  act(doc, { op: 'filterMask', id, action: 'showAll' })
  assert.deepEqual(at(doc, id, 2, 1), orig)
  assert.equal(locate(doc, id).l.left, 2)
  change('update', { index: 0, params: { randomSeed: 9238 } })
  assert.notDeepEqual(at(doc, id), orig)
  verifySaved(doc, saveDocument(doc))
})
test('Partial masks preserve unchanged and reduced regions of an imported result while revealing the input', () => {
  const { doc, id } = imported('invert', { x: 0, y: 0, width: 14, height: 25 })
  act(doc, {
    op: 'filterMask',
    action: 'fill',
    id,
    selection: { x: 8, y: 0, width: 12, height: 25 },
    value: 255,
  })
  assert.deepEqual(at(doc, id, 5, 5), [240, 91, 52, 255])
  assert.deepEqual(at(doc, id, 18, 5), [229, 176, 125, 255])
  act(doc, {
    op: 'filterMask',
    action: 'fill',
    id,
    selection: { x: 0, y: 0, width: 6, height: 25 },
    value: 0,
  })
  assert.deepEqual(at(doc, id, 3, 5), [26, 79, 130, 255])
  assert.deepEqual(at(doc, id, 12, 5), [240, 91, 52, 255])
  verifySaved(doc, saveDocument(doc))
})
test('Find Edges uses a white matte and leaves alpha intact', () => {
  const white = filter(9, 3, (x) => [1, 1, 1, x < 5 ? 0 : 1], 'find edges')
  assert.ok(white.filter((_, i) => i % 4 !== 3).every((v) => v === 1))
  const black = filter(9, 3, (x) => [0, 0, 0, x < 5 ? 0 : 1], 'find edges')
  assert.equal(black[20], 0)
  assert.equal(black[24], 1)
  assert.equal(black[19], 0)
})
test('De-interlace retains the requested field and interpolates with four retained lines', () => {
  const fn = (_, y) => [[1, 0.2, 1, 0.6, 1, 0.8, 1, 0.1, 1][y]]
  const odd = filter(1, 9, fn, 'de-interlace', { eliminate: 'odd lines', newFieldsBy: 'interpolation' })
  close(odd[4 * 4], 0.6 * (0.6 + 0.8) - 0.1 * (0.2 + 0.1))
  for (let i = 1; i < 9; i += 2) close(odd[i * 4], fn(0, i)[0])
  for (const eliminate of ['odd lines', 'even lines']) {
    const dup = filter(1, 8, (_, y) => [y / 8], 'de-interlace', { eliminate, newFieldsBy: 'duplication' })
    for (let i = 0; i < 8; i++) close(dup[4 * i], (i - (i % 2) + (eliminate === 'odd lines' ? 1 : 0)) / 8)
  }
})
test('Fading an already masked filter on reopen does not apply its mask twice', () => {
  const { doc, id } = imported('invert', { x: 0, y: 0, width: 14, height: 25 })
  act(doc, { op: 'smartFilter', action: 'update', id, index: 0, opacity: 0.5 })
  assert.deepEqual(at(doc, id), [133, 85, 91, 255])
  assert.deepEqual(at(doc, id, 20, 9), [133, 85, 91, 255])
})
