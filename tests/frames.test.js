import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { unzipSync } from 'fflate'
import '../cli/engine.js'
import {
  createDocument,
  saveDocument,
  openDocument,
  applyOperation as edit,
  locate,
  inspectDocument,
  renderDocument,
  snapshot,
} from '../core/document.js'
import { verifySaved, structureDifferences } from '../core/audit.js'
import { frameItems, sequence } from '../core/frames.js'
import { animate, animatedDocument, renderFrame, frameSheet } from '../core/animation-io.js'
import { exportGroup } from '../core/bulk-export.js'
import { scanPSD } from '../core/preserve.js'
import { replaceResources, signature, resources } from '../core/resources.js'
import { metadataEntries } from '../core/layer-metadata.js'
import { frameResources } from '../core/frame-record.js'

const layer = (d, id = 2) => locate(d, id).l
const pixel = (c, x = 5, y = 7) => [...c.getContext('2d').getImageData(x, y, 1, 1).data]
const frame = (d, action, o = {}) => edit(d, { op: 'frame', action, ...o })
const jump = (d, index) => frame(d, 'apply', { index })
const reopen = (d) => verifySaved(d, saveDocument(d))
const meta = (b, id, key) => {
  const r = scanPSD(b).records.find((v) => v.id === id)
  const table = r.blocks.find((t) => t.key === 'shmd')
  return metadataEntries(b, table).find((e) => e.key === key)
}
const decode = async (b) => {
  const img = await loadImage(b)
  const c = createCanvas(img.width, img.height)
  c.getContext('2d').drawImage(img, 0, 0)
  return c
}
function sample(psb = false) {
  const d = createDocument(68, 32, null, { psb, depth: psb ? 16 : 8 })
  const id = edit(d, { op: 'rect', x: 2, y: 4, width: 20, height: 20, color: '#33aaee' })
  frame(d, 'create', { delay: 0.13, repeats: 3 })
  frame(d, 'duplicate', { delay: 0.42 })
  edit(d, { op: 'move', id, x: 42, y: 4 })
  edit(d, { op: 'set', id, opacity: 0.6 })
  return d
}
test('Native frame state is keyed by ID across in-between insertion, reorder and removal', () => {
  for (const psb of [true, false]) {
    let d = reopen(sample(psb))
    const old = snapshot(d)
    frame(d, 'tween', { index: 0, count: 3 })
    assert.equal(frameItems(old).length, 2)
    assert.deepEqual(sequence(d).frames, [1, 3, 4, 5, 2])
    d = reopen(d)
    for (const i of [4, 2, 1, 3, 0]) {
      jump(d, i)
      d = reopen(d)
      assert.equal(layer(d).left, 2 + i * 10)
      assert.ok(Math.abs(layer(d).opacity - (1 - i / 10)) < 0.005)
    }
    frame(d, 'reverse')
    assert.equal(sequence(d).activeFrame, 4)
    frame(d, 'reorder', { index: 4, to: 1 })
    assert.equal(sequence(d).activeFrame, 1)
    frame(d, 'delete', { index: 1 })
    assert.equal(layer(d).left, 32)
    d = reopen(d)
    assert.deepEqual(sequence(d).frames, [2, 5, 4, 3])
    frame(d, 'clear')
    assert.equal(reopen(d).animation, undefined)
  }
})
test('Animated GIF and PNG keep timing, loop count and transparent disposal. APNG retains fractional alpha', async () => {
  const d = reopen(sample())
  for (const format of ['gif', 'apng']) {
    const old = saveDocument(d)
    const out = await animate(d, { format })
    assert.equal(out.duration, 0.55)
    const q = await animatedDocument(out.bytes, 'test', decode)
    const saved = reopen(q)
    const info = inspectDocument(saved).animation
    assert.equal(info.repeats, 3)
    assert.deepEqual(
      info.frames.map((f) => f.delay),
      [0.13, 0.42],
    )
    const a = renderFrame(saved, 0),
      b = renderFrame(saved, 1)
    assert.equal(pixel(a)[3], 255)
    assert.equal(pixel(a, 47, 7)[3], 0)
    assert.equal(pixel(b)[3], 0)
    assert.equal(pixel(b, 47, 7)[3], format === 'gif' ? 255 : 153)
    assert.deepEqual(saveDocument(d), old)
    if (format === 'apng') {
      out.bytes[76] ^= 1
      await assert.rejects(animatedDocument(out.bytes, 'broken', decode))
    }
  }
  for (const repeats of [0, 1, 3]) {
    const { bytes } = await animate(d, { repeats, format: 'gif', colors: 4 })
    assert.equal(sequence(await animatedDocument(bytes, 'demo', decode)).repeats, repeats)
  }
})
test('Frames made from layers, unify flags and propagation adjust the intended records', () => {
  let d = createDocument(50, 40, '#ff0000')
  const id = edit(d, { op: 'rect', x: 1, y: 2, width: 32, height: 18, color: '#004488' })
  frame(d, 'fromLayers')
  assert.deepEqual(pixel(renderFrame(d, 0)), [255, 0, 0, 255])
  assert.deepEqual(pixel(renderFrame(d, 1)), [0, 68, 136, 255])
  frame(d, 'unify', { ids: [id], unifyLayerPosition: true })
  edit(d, { op: 'move', id, x: 9, y: 3 })
  jump(d, 1)
  assert.equal(layer(d).left, 9)
  assert.ok(!layer(d).hidden)
  frame(d, 'unify', { ids: [id], unifyLayerPosition: false, unifyLayerVisibility: true })
  jump(d, 0)
  assert.ok(!layer(d).hidden)
  frame(d, 'unify', { ids: [id], propagateFrameOne: true })
  edit(d, { op: 'set', id, opacity: 0.5 })
  edit(d, { op: 'move', id, x: 2, y: 1 })
  jump(d, 1)
  assert.equal(layer(d).left, 2)
  assert.equal(layer(d).opacity, 0.5)
  frame(d, 'show', { ids: [id], all: true, visible: false })
  d = reopen(d)
  assert.ok(layer(d).hidden && layer(d).frameStates[1].enabled === false)
  assert.equal(layer(d).animationFrameFlags.propagateFrameOne, true)
})
test('Changing delay or play count preserves layer animation and unrelated plugin data', () => {
  const src = saveDocument(createDocument(52, 40, '#cc1122'))
  const plug = signature('testOpaqueBlock')
  const b = replaceResources(
    src,
    scanPSD(src),
    new Map([
      [4000, plug],
      [4002, plug],
    ]),
  )
  let doc = openDocument(b)
  frame(doc, 'create')
  frame(doc, 'duplicate')
  const full = saveDocument(doc),
    r = frameResources(full, scanPSD(full))
  assert.equal(r.mani.id, 4001)
  assert.equal(r.mfri.id, 4003)
  const tail = r.mani.payload
  tail[tail.length - 2] = 93
  doc = openDocument(full)
  frame(doc, 'loop', { repeats: 7 })
  frame(doc, 'timing', { indices: [0, 1], delay: 0.17, dispose: 'dispose' })
  const next = saveDocument(doc),
    scan = scanPSD(next)
  const rr = frameResources(next, scan)
  assert.equal(rr.mani.payload.at(-2), 93)
  const after = verifySaved(doc, next)
  assert.deepEqual(meta(full, 1, 'mlst').raw, meta(next, 1, 'mlst').raw)
  for (const row of resources(next, scan).filter((t) => [4000, 4002].includes(t.id)))
    assert.deepEqual(row.payload, plug)
  assert.equal(sequence(after).repeats, 7)
  assert.deepEqual(
    frameItems(after).map((f) => f.delay),
    [0.17, 0.17],
  )
})
test('Comp and animation records can coexist on a layer and both track canvas transforms', () => {
  let d = sample()
  edit(d, { op: 'comp', action: 'add', name: 'Layout' })
  let b = saveDocument(d)
  d = verifySaved(d, b)
  frame(d, 'unify', { ids: [2], unifyLayerStyle: true })
  let c = saveDocument(d)
  assert.deepEqual(meta(b, 2, 'cmls').raw, meta(c, 2, 'cmls').raw)
  d = verifySaved(d, c)
  edit(d, { op: 'imageSize', width: 136, height: 64 })
  d = reopen(d)
  jump(d, 0)
  assert.equal(layer(d).left, 4)
  assert.equal(layer(d).compStates[1].offset.x, 80)
  d = reopen(d)
  edit(d, { op: 'comp', action: 'apply', index: 0 })
  assert.equal(layer(d).left, 84)
  assert.equal(layer(d).frameStates[1].offset.x, 0)
  assert.equal(layer(d).frameStates[2].offset.x, 0)
  frame(d, 'clear')
  c = saveDocument(d)
  d = verifySaved(d, c)
  assert.ok(meta(c, 2, 'cmls'))
  assert.ok(!meta(c, 2, 'mlst') && !meta(c, 2, 'mdyn'))
})
test('Animation supports selective timing, batch image/PSD exports and isolated frame previews', async () => {
  const d = sample()
  const before = snapshot(d)
  const sheet = frameSheet(d)
  assert.ok(sheet.width > 1000)
  const png = await exportGroup(d, { group: 'frames', format: 'png' }, (c) => c.toBuffer('image/png'))
  const files = Object.values(unzipSync(png.bytes))
  assert.equal(files.length, 2)
  assert.equal(pixel(await decode(files[0]))[3], 255)
  assert.equal(pixel(await decode(files[1]))[3], 0)
  const psd = await exportGroup(d, { group: 'frames', format: 'psd' })
  assert.deepEqual(
    Object.values(unzipSync(psd.bytes)).map((b) => sequence(openDocument(b)).activeFrame),
    [0, 1],
  )
  assert.equal(sequence(d).activeFrame, 1)
  assert.equal(structureDifferences(before, d).issues.length, 0)
  assert.deepEqual(pixel(renderDocument(before)), pixel(renderDocument(d)))
  frame(d, 'timing', { index: 1, delay: 1.5 })
  assert.ok(structureDifferences(before, d).issues.some((v) => v.field === 'delay'))
})
test('Invalid frame edits have no side effects and control the upper limits of animation expansion', () => {
  const d = reopen(sample()),
    old = d.layers
  assert.throws(() => jump(d, -1))
  assert.throws(() => frame(d, 'reorder', { index: 0, to: 33 }))
  assert.throws(() => frame(d, 'tween', { index: 1, count: 4 }))
  assert.throws(() => frame(d, 'tween', { index: 0, count: 1200 }))
  assert.throws(() => frame(d, 'unify', { ids: [999] }))
  assert.throws(() => frame(d, 'timing', { delay: -1 }))
  assert.throws(() => frame(d, 'create'))
  assert.equal(old, d.layers)
  assert.equal(sequence(d).activeFrame, 1)
})
