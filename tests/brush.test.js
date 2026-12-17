import test from 'node:test'
import assert from 'node:assert/strict'
import { initializeCanvas } from 'ag-psd'
import { createCanvas } from '@napi-rs/canvas'
import {
  applyOperation as op,
  createDocument,
  locate,
  openDocument,
  saveDocument,
  renderDocument,
} from '../core/document.js'
import { brushField } from '../core/brush-field.js'
import { inkStroke } from '../core/ink.js'
import { userMask } from '../core/user-mask.js'
import { plateSamples } from '../core/channels.js'
import { selectionWeight } from '../core/selection-mask.js'

initializeCanvas(createCanvas)
const pixel = (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data]
const layer = (d, id) => locate(d, id).l
const again = (d) => openDocument(saveDocument(d))
const rgba = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data
const stroke = (d, id, o) =>
  op(d, { op: 'stroke', id, color: '#fd7829', size: 20, points: [[44.5, 35.5]], brush: {}, ...o })
const paper = { width: 256, height: 83 }
const plane = (points, brush = {}, size = 20) => brushField(paper, { points, brush, size }).run().plane()

test('A seeded brush is invariant to event density and replay. Incremental previews use the same tiles.', () => {
  const pts = [
    [8, 40],
    [248, 40],
  ]
  const dense = Array.from({ length: 241 }, (_, i) => [8 + i, 40])
  const brush = {
    hardness: 0.4,
    spacing: 0.17,
    sizeJitter: 0.4,
    angleJitter: 0.2,
    scatter: 0.72,
    bothAxes: true,
    roundness: 0.4,
    grain: 0.5,
    count: 2,
    opacity: 0.64,
    flow: 0.42,
    colorJitter: 0.7,
    hueJitter: 0.62,
    seed: 21,
  }
  const a = plane(pts, brush),
    b = plane(dense, brush)
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, plane(pts, { ...brush, seed: 5 }))
  const direct = createCanvas(256, 83),
    live = createCanvas(256, 83)
  const o = { points: dense, brush, size: 20, color: '#3881bc' }
  inkStroke(paper, o).paint(direct.getContext('2d'))
  const stream = inkStroke(paper, o)
  for (const [i, p] of dense.entries()) {
    stream.add(p)
    if (!(i % 18)) stream.draw(live.getContext('2d'), 0, 0, true)
  }
  stream.finish()
  stream.draw(live.getContext('2d'), 0, 0, true)
  assert.deepEqual(rgba(live), rgba(direct))
  const peak = Math.max(...a)
  assert.ok(peak > 130 && peak <= Math.round(255 * 0.64))
  assert.equal(Math.max(...plane(pts, { opacity: 0.64 })), Math.round(255 * 0.64))
})
test('Stylus pressure, tip rotation, hardness, spacing, buildup and symmetry change actual impression coverage', () => {
  const one = [[20.5, 38.5, 0.5, 20, 45, 90, 1]],
    center = 38 * 256 + 20
  const low = plane(one, { pressureSize: true, minSize: 0, pressureOpacity: true })
  assert.equal(low[center], 128)
  assert.equal(low[center + 6], 0)
  const oval = plane(one, { angleControl: 'twist', roundness: 0.25 })
  assert.equal(oval[center + 6], 0)
  assert.equal(oval[center + 6 * 256], 255)
  const soft = plane(one, { hardness: 0 })
  assert.ok(soft[center] > soft[center + 4] && soft[center + 4] > soft[center + 7] && soft[center + 7] > 0)
  const v = plane(one, { symmetry: 'vertical', spacing: 0.1 })
  assert.equal(v[38 * 256 + 235], 255)
  const sparse = plane(
    [
      [20.5, 38.5],
      [120.5, 38.5],
    ],
    { spacing: 2 },
  )
  assert.equal(sparse[center + 20], 0)
  assert.equal(sparse[center + 40], 255)
  const spray = { airbrush: true, flow: 0.2, opacity: 0.5 }
  assert.equal(plane(one, spray)[center], 26)
  const built = plane([...one, [20.5, 38.5, 0.5, 20, 45, 90, 601]], spray)
  assert.ok(built[center] >= 120 && built[center] <= 128)
})
test('Sampled tips, flip, texture, pencil and grain respect orientation even under reflections', () => {
  const tip = { width: 4, height: 2, data: btoa(String.fromCharCode(255, 255, 0, 0, 255, 255, 0, 0)) }
  const points = [[14, 20]]
  const a = plane(points, { shape: 'sampled', tip, symmetry: 'vertical' }, 8)
  assert.equal(a[20 * 256 + 11], 255)
  assert.equal(a[20 * 256 + 16], 0)
  assert.equal(a[20 * 256 + 244], 255)
  assert.equal(a[20 * 256 + 239], 0)
  assert.equal(plane(points, { shape: 'sampled', tip, flipX: true }, 8)[20 * 256 + 11], 0)
  const line = plane(
    [
      [1, 4],
      [240, 4],
    ],
    { shape: 'pencil' },
    1,
  )
  assert.equal(
    line.reduce((a, v) => a + v, 0),
    255 * 240,
  )
  const texture = plane(points, { grain: 1, texture: tip }, 8)
  assert.equal(texture[20 * 256 + 12], 255)
  assert.equal(texture[20 * 256 + 14], 0)
})
test('Paint, mask, alpha channel and quick mask share pressure, coverage, selection and undo-safe bounds', () => {
  const d = createDocument(128, 96)
  const id = op(d, { op: 'layer', name: 'Pressure' })
  const o = {
    points: [
      [14.5, 18.5, 0.5],
      [108.5, 68.5, 1],
    ],
    brush: {
      pressureSize: true,
      pressureFlow: true,
      flow: 0.4,
      smoothing: 0.2,
      hardness: 0.37,
      spacing: 0.12,
      opacity: 0.82,
    },
    size: 31,
  }
  stroke(d, id, o)
  const c = layer(d, id).canvas
  const alpha = Uint8Array.from(rgba(c).filter((_, i) => i % 4 === 3))
  op(d, { op: 'mask', id, x: 0, y: 0, width: d.width, height: d.height })
  op(d, { op: 'maskStroke', id, value: 0, ...o })
  const m = userMask(layer(d, id)).canvas
  op(d, { op: 'channel', action: 'add', name: 'Pressure', value: 0 })
  op(d, { op: 'channel', action: 'stroke', index: 0, value: 255, ...o })
  const saved = again(d)
  op(d, { op: 'select', kind: 'brush', mode: 'replace', ...o })
  const channel = plateSamples(saved, 0)
  const gray = rgba(m)
  for (let i = 0; i < alpha.length; i++) {
    assert.ok(Math.abs(255 - gray[i * 4] - alpha[i]) <= 1)
    assert.equal(channel[i], alpha[i])
    assert.equal(selectionWeight(d.selection, i % d.width, Math.floor(i / d.width)), alpha[i])
  }
  const before = rgba(c)
  stroke(d, id, { ...o, erase: true })
  const after = rgba(layer(d, id).canvas)
  assert.notDeepEqual(before, after)
  assert.deepEqual(rgba(c), before)
  for (let i = 0; i < alpha.length; i++) if (!alpha[i]) assert.equal(before[4 * i + 3], after[4 * i + 3])
})
test('Blend painting, clear, behind, alpha locks, soft selections and invalid inputs are transactional', () => {
  const d = createDocument(70, 60, '#808080'),
    id = d.layers[0].id
  const x = 44,
    y = 35
  const at = () => pixel(renderDocument(d), x, y)
  stroke(d, id, { color: '#808080', brush: { blendMode: 'multiply' } })
  assert.deepEqual(at(), [64, 64, 64, 255])
  stroke(d, id, { brush: { blendMode: 'behind' } })
  assert.deepEqual(at(), [64, 64, 64, 255])
  stroke(d, id, {
    brush: { blendMode: 'clear' },
    selection: { x, y, width: 1, height: 1, mask: new Uint8Array([128]) },
  })
  assert.equal(at()[3], 127)
  op(d, { op: 'layerOptions', id, protect: { transparency: true } })
  stroke(d, id, { brush: { opacity: 0.8 } })
  assert.equal(at()[3], 127)
  const current = saveDocument(d)
  for (const p of [
    { brush: { shape: 'unknown' } },
    { brush: { shape: 'sampled' } },
    { points: [[1, 2, -1]] },
    { brush: { spacing: 0 } },
    { brush: { blendMode: 'clear' } },
    { brush: { sample: '1' } },
    { brush: { center: [20] } },
    { brush: { tip: { width: 64, height: 32, data: '!!!!' } } },
  ])
    assert.throws(() => stroke(d, id, p))
  assert.deepEqual(saveDocument(d), current)
})

import {
  captureTip,
  checkLibrary,
  defaultPresets,
  writeBrushPack,
  readBrushPack,
} from '../core/brush-presets.js'
import { be16, be32 } from '../core/resources.js'
import { concatBytes } from '../core/channel-bytes.js'
test('ABR v1 and v2 preserve computed settings and named sampled alpha planes. Selection coverage attenuates captured tips.', () => {
  const old = concatBytes([
    be16(1),
    be16(1),
    be16(1),
    be32(14),
    be32(0),
    be16(18),
    be16(45),
    be16(73),
    be16(-30),
    be16(35),
  ])
  const [computed] = readBrushPack(old).presets
  assert.equal(computed.size, 45)
  assert.equal(computed.brush.roundness, 0.73)
  assert.equal(computed.brush.hardness, 0.35)
  assert.equal(computed.brush.spacing, 0.18)
  assert.equal(computed.brush.angle, -30)
  const c = createCanvas(2, 2),
    g = c.getContext('2d')
  g.fillStyle = '#000000'
  g.fillRect(0, 0, 2, 2)
  g.fillStyle = '#ffffff'
  g.fillRect(0, 1, 1, 1)
  const tip = captureTip(c, { x: 0, y: 0, width: 2, height: 2, mask: new Uint8Array([255, 128, 255, 0]) })
  assert.deepEqual(
    [...atob(tip.data)].map((c) => c.charCodeAt(0)),
    [255, 128, 0, 0],
  )
  const data = writeBrushPack([
    ...defaultPresets,
    { name: '心形 ✨', size: 2, brush: { shape: 'sampled', tip, spacing: 0.24 } },
  ])
  const { presets, warnings } = readBrushPack(data)
  assert.deepEqual(warnings, [])
  assert.equal(presets.length, defaultPresets.length + 1)
  const last = presets.at(-1)
  assert.equal(last.name, '心形 ✨')
  assert.equal(last.brush.spacing, 0.24)
  assert.deepEqual(last.brush.tip, tip)
  assert.throws(() => readBrushPack(data.slice(0, 36)))
  assert.throws(() => checkLibrary([{ name: '', size: 50, brush: {} }]))
})
