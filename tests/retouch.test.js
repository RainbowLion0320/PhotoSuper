import test from 'node:test'
import assert from 'node:assert/strict'
import { initializeCanvas } from 'ag-psd'
import { createCanvas } from '@napi-rs/canvas'
import {
  applyOperation as op,
  createDocument,
  locate,
  saveDocument,
  openDocument,
  renderDocument,
  snapshot,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { retouchKinds, sourceReader } from '../core/retouch-source.js'

initializeCanvas(createCanvas)
const l = (d, id) => locate(d, id).l
const px = (c, x, y) => [...c.getContext('2d').getImageData(x, y, 1, 1).data]
const at = (d, x, y) => px(renderDocument(d), x, y)
const raw = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data
const redraw = (d) => {
  const bytes = saveDocument(d)
  verifySaved(d, bytes)
  return openDocument(bytes)
}
const paint = (d, id, kind, o = {}) => op(d, { op: 'retouch', id, kind, size: 16, points: [[32, 25]], ...o })
const draw = (d, color, x, y, w, h) => {
  const g = d.layers[0].canvas.getContext('2d')
  g.fillStyle = color
  g.fillRect(x, y, w, h)
}
test('Clone overlapping the source never recursively copies the stroke. Scale, rotation, reflection and interpolation have a fixed origin.', () => {
  const d = createDocument(300, 68, '#224477'),
    id = d.layers[0].id,
    c = d.layers[0].canvas
  for (let i = 0; i < 29; i++) draw(d, 'rgb(' + i * 8 + ',10,90)', i * 10, 0, 10, 68)
  const before = raw(c),
    tilted = snapshot(d)
  const p = sourceReader(d.layers[0])
  assert.deepEqual(p.sample(129.5, 3), [100, 10, 90, 1])
  paint(d, id, 'clone', {
    points: [
      [48, 33],
      [264, 33],
    ],
    source: [20, 33],
  })
  const out = redraw(d)
  for (let x = 48; x < 264; x++) assert.deepEqual(px(l(out, id).canvas, x, 33), px(c, x - 28, 33))
  assert.deepEqual(raw(c), before)
  paint(tilted, id, 'clone', {
    size: 42,
    points: [[60, 32]],
    source: [115, 30],
    angle: 90,
    flipX: true,
    scaleX: 0.5,
  })
  assert.deepEqual(at(tilted, 60, 44), px(c, 91, 30))
  assert.deepEqual(at(tilted, 60, 20), px(c, 139, 30))
})
test('Current-and-below clone isolates new pixels below a covering layer without touching the original', () => {
  const d = createDocument(96, 64, '#7dadf3'),
    first = d.layers[0].id
  draw(d, '#ff754a', 4, 6, 22, 18)
  const edit = op(d, { op: 'layer', name: 'Retouch' })
  op(d, { op: 'rect', name: 'cover', x: 0, y: 0, width: 54, height: 54, color: '#000000' })
  const bytes = raw(l(d, first).canvas)
  const source = [12, 14]
  paint(d, edit, 'clone', { points: [[70, 25]], source, sample: 'below' })
  paint(d, edit, 'clone', { points: [[70, 45]], source, sample: 'all' })
  const after = redraw(d)
  assert.deepEqual(at(after, 70, 25), [255, 117, 74, 255])
  assert.deepEqual(at(after, 70, 45), [0, 0, 0, 255])
  assert.deepEqual(raw(l(after, first).canvas), bytes)
})
test('Healing transfers high-frequency detail while matching the destination color cast', () => {
  const d = createDocument(180, 120, '#b0a090')
  draw(d, '#282828', 8, 31, 54, 60)
  draw(d, '#464646', 31, 54, 4, 4)
  draw(d, '#ff0011', 119, 54, 4, 4)
  const id = op(d, { op: 'layer', name: 'Healing' })
  paint(d, id, 'heal', { sample: 'below', size: 27, points: [[120, 55]], source: [32, 55], diffusion: 6 })
  assert.deepEqual(at(d, 120, 55), [206, 190, 174, 255])
  assert.deepEqual(at(d, 128, 56), [176, 160, 144, 255])
  assert.deepEqual(at(d, 32, 55), [70, 70, 70, 255])
  assert.deepEqual(at(redraw(d), 120, 55), [206, 190, 174, 255])
})
test('Spot healing and texture removal rebuild a damaged ramp and reject a blank source', () => {
  const d = createDocument(160, 84, '#999999')
  for (let x = 0; x < 160; x++)
    draw(d, 'rgb(' + (x + 20) + ',' + (x + 50) + ',' + (x + 90) + ')', x, 0, 1, 84)
  draw(d, '#ef1f01', 77, 36, 9, 10)
  for (const kind of ['spotHeal', 'remove']) {
    const work = snapshot(d)
    const id = op(work, { op: 'layer', name: kind })
    assert.throws(() => paint(work, id, kind))
    paint(work, id, kind, { size: 32, sample: 'all', points: [[81, 40]], colorAdapt: 1 })
    const out = redraw(work)
    for (let x = 77; x < 86; x++) {
      const rgb = px(l(out, id).canvas, x, 40)
      assert.equal(rgb[3], 255)
      assert.ok(Math.abs(rgb[0] - x - 20) < 5, kind + ' at ' + x + ': ' + rgb)
      assert.ok(Math.abs(rgb[2] - x - 90) < 5)
    }
  }
})
test('Dodge, burn, blur, sharpen, saturation and red eye apply a local correction without changing alpha', () => {
  const base = createDocument(80, 54, '#567188'),
    id = base.layers[0].id
  draw(base, '#df3625', 31, 23, 3, 3)
  const center = at(base, 32, 25),
    chroma = (c) => Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3))
  const run = (kind, o) => {
    const d = snapshot(base)
    paint(d, id, kind, o)
    assert.deepEqual(at(d, 2, 3), [86, 113, 136, 255])
    return at(d, 32, 25)
  }
  assert.ok(run('dodge')[0] > center[0])
  assert.ok(run('burn')[1] < center[1])
  assert.ok(run('blur')[0] < center[0])
  assert.ok(run('sharpen')[0] > center[0])
  assert.ok(chroma(run('sponge')) < chroma(center))
  assert.ok(chroma(run('sponge', { saturate: true, vibrance: false })) > chroma(center))
  assert.equal(chroma(run('redEye')), 0)
  const faded = createDocument(80, 54)
  draw(faded, 'rgba(120,60,30,.5)', 0, 0, 80, 54)
  const alpha = at(faded, 32, 25)[3]
  paint(faded, faded.layers[0].id, 'dodge')
  assert.equal(at(faded, 32, 25)[3], alpha)
})
test('Smudge carries paint across an edge and mixer pickup dilutes loaded pigment', () => {
  const d = createDocument(100, 32, '#000000')
  draw(d, '#ffffff', 0, 0, 47, 32)
  const id = d.layers[0].id,
    o = {
      points: [
        [15, 16],
        [84, 16],
      ],
      size: 16,
      brush: { spacing: 0.125 },
      strength: 0.8,
      color: '#ff0000',
    }
  const wet = snapshot(d)
  paint(d, id, 'smudge', o)
  const a = at(d, 48, 16)[0],
    b = at(d, 76, 16)[0]
  assert.ok(a > 150 && b > 20 && a > b)
  paint(wet, id, 'mixer', o)
  const c = at(wet, 52, 16)
  assert.ok(c[0] > c[1] && c[1] > 30 && c[1] === c[2])
  const finger = createDocument(100, 32, '#000000')
  paint(finger, id, 'smudge', { ...o, fingerPainting: true })
  assert.ok(at(finger, 15, 16)[0] > 30)
})
test('Replacement and background eraser respect tolerance, connected components, foreground protection and selection', () => {
  const d = createDocument(96, 64, '#f02020'),
    id = d.layers[0].id
  draw(d, '#2020f0', 36, 4, 2, 52)
  const bg = snapshot(d)
  paint(d, id, 'replaceColor', { color: '#00ff00', size: 30, tolerance: 4, contiguous: true })
  assert.ok(at(d, 32, 25)[1] > at(d, 32, 25)[0])
  assert.deepEqual(at(d, 39, 25), [240, 32, 32, 255])
  paint(bg, id, 'backgroundErase', {
    tolerance: 4,
    size: 30,
    selection: { x: 0, y: 0, width: 38, height: 64 },
  })
  assert.equal(at(bg, 32, 25)[3], 0)
  assert.deepEqual(at(bg, 37, 25), [32, 32, 240, 255])
  assert.equal(at(bg, 39, 25)[3], 255)
  paint(bg, id, 'backgroundErase', { points: [[56, 25]], color: '#f02020', protectForeground: true })
  assert.equal(at(bg, 56, 25)[3], 255)
})
test('History paint restores transparency and color. Every retouch tool survives PSD and PSB serialization.', () => {
  const d = createDocument(100, 72, '#90b4ff', { psb: true }),
    id = d.layers[0].id
  draw(d, '#ffffff', 10, 5, 28, 18)
  const copy = op(d, { op: 'layer', name: 'clear' })
  const state = snapshot(d)
  paint(d, id, 'history', { sourceId: copy })
  assert.equal(at(d, 32, 25)[3], 0)
  for (const kind of retouchKinds) {
    const target = snapshot(state)
    const o = {
      size: 12,
      points: [
        [48, 33],
        [60, 35],
      ],
      source: [21, 13],
      brush: { pressureSize: true, hardness: 0.58 },
      color: '#766522',
    }
    if (/history/i.test(kind)) o.sourceId = id
    paint(target, id, kind, o)
    const read = redraw(target)
    assert.deepEqual(at(read, 52, 34), at(target, 52, 34), kind)
  }
  const old = saveDocument(state)
  for (const [k, opts] of [
    ['heal', {}],
    ['clone', { source: [1] }],
    ['sponge', { strength: 4 }],
    ['history', {}],
    ['blur', { radius: -1 }],
    ['clone', { sample: 'bad' }],
    ['noSuchTool', {}],
  ]) {
    assert.throws(() => paint(state, id, k, opts))
  }
  assert.deepEqual(saveDocument(state), old)
})
