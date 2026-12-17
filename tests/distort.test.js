import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  applyOperation as edit,
  createDocument,
  saveDocument,
  locate,
  renderDocument,
  snapshot,
  surface,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { smartDifference } from '../core/smart-record.js'
import {
  newMesh,
  writeMesh,
  readMesh,
  meshPoint,
  resizeMesh,
  applyMesh,
  scaledMesh,
} from '../core/liquify-mesh.js'
import { liquidState, paintLiquify, liquidTools } from '../core/liquify-brush.js'
import { liquidBounds, mapData, distortFilter } from '../core/distort.js'

const open = (d) => verifySaved(d, saveDocument(d))
const input = () => createDocument(100, 80, '#374958')
const make = () => {
  const d = input()
  const g = d.layers[0].canvas.getContext('2d')
  g.fillStyle = '#eb440f'
  g.fillRect(20, 20, 30, 36)
  return d
}
const move = {
  tool: 'forward',
  size: 54,
  strength: 1,
  points: [
    [40, 40],
    [62, 35],
  ],
}
const mesh = () => newMesh(100, 80)
const measure = (m, x, y) => {
  const p = []
  meshPoint(m)(x, y, p)
  return p
}
const data = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data
const rgb = (d) => data(renderDocument(d))
const item = (d, id, i = 0) => locate(d, id).l.placedLayer.filter.list[i]

test('LqMe RLE retains all holes, odd sizes, bounds and floats. Legacy raw and compressed cells are readable', () => {
  for (const [w, h] of [
    [1, 1],
    [2, 7],
    [32, 28],
    [117, 119],
    [120, 117],
    [1000, 5],
  ]) {
    const a = newMesh(w, h, [1, 2, h - 1, w - 1])
    const raw = a.values
    for (let i = 0; i < raw.length; i += 2) if (i % 4 || i % 9 === 0) raw[i] = Math.sin(i) * 3.46
    const bytes = writeMesh(a)
    const r = readMesh(bytes)
    assert.deepEqual(r.values, raw)
    assert.deepEqual(r.bounds, a.bounds)
    assert.deepEqual(writeMesh(r), bytes)
    for (const version of [2, 3]) {
      const content = version === 2 ? new Uint8Array(raw.buffer) : bytes.subarray(64)
      const older = Uint8Array.from([...bytes.subarray(0, 24), ...content])
      older[3] = version
      assert.deepEqual(readMesh(older).values, raw)
    }
  }
})
test('A constant mesh moves the correct direction, scales in cell units, samples transparent edges and passes HDR values', () => {
  const m = newMesh(8, 8)
  m.values.set([0.5, 0, 0.5, 0, 0.5, 0, 0.5, 0])
  const src = { width: 8, height: 8, data: new Float32Array(256) }
  src.data.set([2.18, -0.45, 0.16, 1], 12)
  const out = applyMesh(src, m)
  assert.deepEqual(out.data.slice(4, 8), src.data.slice(12, 16))
  assert.deepEqual(measure(m, 0, 0), [2, 0])
  assert.deepEqual(measure(resizeMesh(m, 16, 4), 1, 1), [5, 1])
  assert.deepEqual(measure(scaledMesh(m, -1), 0, 0), [-2, 0])
  assert.deepEqual(measure(scaledMesh(m, 0), 3, 4), [3, 4])
  const c = surface(9, 11)
  c.getContext('2d').fillRect(2, 1, 6, 4)
  assert.deepEqual(liquidBounds({ canvas: c, left: -2, top: 3 }, { x: -5, y: -1 }), [5, 5, 9, 11])
})
test('Every liquid tool has a deterministic finite response. Continuous points, mask toggles and pressure zero', () => {
  const s = liquidState(mesh())
  paintLiquify(s, [move])
  const [x, y] = measure(s.mesh, 61.5, 35.5)
  assert.ok(x < 45 && y > 38)
  const check = (tool, reverse = false) =>
    paintLiquify(liquidState(mesh()), [{ ...move, tool, reverse, points: [[50, 40]] }])
  const spin = check('twirl'),
    back = check('twirl', true)
  assert.ok(measure(spin, 60, 40)[1] < 40 && measure(back, 60, 40)[1] > 40)
  assert.ok(measure(check('bloat'), 60, 40)[0] < 60 && measure(check('pucker'), 60, 40)[0] > 60)
  assert.ok(measure(paintLiquify(liquidState(mesh()), [{ ...move, tool: 'pushLeft' }]), 62, 35)[1] > 35)
  const locked = liquidState(mesh())
  paintLiquify(locked, [{ action: 'all' }, move])
  assert.ok(!locked.mesh.values.some(Boolean))
  paintLiquify(locked, [
    { action: 'invert' },
    {
      ...move,
      points: [
        [40, 40, 0],
        [62, 35, 0],
      ],
    },
  ])
  assert.ok(!locked.mesh.values.some(Boolean))
  paintLiquify(locked, [{ ...move, tool: 'freeze' }])
  assert.ok(locked.frozen.some(Boolean))
  paintLiquify(locked, [{ ...move, tool: 'thaw' }])
  assert.equal(locked.frozen[9 * 25 + 10], 0)
  paintLiquify(locked, [{ action: 'none' }, move])
  assert.deepEqual(locked.mesh.values, s.mesh.values)
  for (const tool of Object.keys(liquidTools)) {
    const a = paintLiquify(liquidState(s.mesh), [{ ...move, tool }])
    assert.ok(a.values.every(Number.isFinite))
    if (!['freeze', 'thaw'].includes(tool)) assert.notDeepEqual(a.values, s.mesh.values, tool)
  }
  paintLiquify(locked, [{ action: 'reset' }])
  assert.deepEqual(locked.mesh.values, mesh().values)
})
test('Smart projection, mask freeze and edits survive save, reload, a second edit and duplication', () => {
  const d = make()
  edit(d, { op: 'select', kind: 'rectangle', x: 0, y: 0, width: 42, height: 80 })
  edit(d, { op: 'saveSelection', name: 'freeze' })
  edit(d, { op: 'select', kind: 'none' })
  const id = edit(d, { op: 'convertSmart', id: 1 })
  edit(d, { op: 'smartFilter', id, kind: 'liquify', liquify: { freezeChannel: 0, strokes: [move] } })
  const a = open(d)
  const m = item(a, id).filter.liquifyMesh
  assert.ok(m.length > 128)
  const first = readMesh(m)
  assert.equal(first.values[2 * (9 * 25 + 8)], 0)
  assert.ok(first.values[2 * (9 * 25 + 14)] < 0)
  edit(a, { op: 'smartFilter', id, action: 'duplicate', index: 0 })
  edit(a, { op: 'smartFilter', id, action: 'update', index: 0, liquify: { amount: 0.5 } })
  const b = open(a)
  assert.deepEqual(item(b, id, 1).filter.liquifyMesh, m)
  assert.deepEqual(
    readMesh(item(b, id).filter.liquifyMesh).values,
    first.values.map((v) => v * 0.5),
  )
  const p = locate(b, id).l.placedLayer
  const bad = structuredClone(p)
  bad.filter.list[1].filter.liquifyMesh[67] ^= 1
  assert.match(smartDifference(p, bad), /liquifyMesh/)
  const redo = open(b)
  edit(redo, { op: 'smartFilter', id, action: 'update', index: 0, liquify: { reset: true } })
  assert.ok(!readMesh(item(open(redo), id).filter.liquifyMesh).values.some(Boolean))
})
test('Stroke and mesh paths give the same selection-bounded result. Invalid data and invalid operations are atomic', () => {
  const a = open(make()),
    b = snapshot(a)
  const o = { op: 'pixelFilter', id: 1, kind: 'liquify', selection: { x: 40, y: 0, width: 20, height: 80 } }
  const m = paintLiquify(liquidState(mesh()), [move])
  const bytes = writeMesh(m)
  edit(a, { ...o, liquify: { strokes: [move] } })
  edit(b, { ...o, meshData: bytes })
  assert.deepEqual(rgb(a), rgb(open(b)))
  const before = rgb(make()),
    after = rgb(a)
  assert.notDeepEqual(after, before)
  for (let i = 0; i < before.length; i++) if ((i >> 2) % 100 >= 60) assert.equal(after[i], before[i])
  const snapshotBytes = saveDocument(b)
  const bad = bytes.slice()
  bad.fill(255, 64, 68)
  for (const patch of [
    { meshData: bytes.slice(0, -1) },
    { meshData: bad },
    { meshData: Uint8Array.from([...bytes, 0]) },
    { kind: 'displace' },
    { kind: 'invert', liquify: {} },
    { liquify: { strokes: [{ ...move, tool: 'unknown' }] } },
    { liquify: { strokes: [{ ...move, size: -1 }] } },
    { liquify: { strokes: [{ ...move, points: [[1, 1, 2]] }] } },
    { liquify: { amount: Infinity } },
  ]) {
    assert.throws(() => edit(b, { ...o, ...patch }))
    assert.deepEqual(saveDocument(b), snapshotBytes)
  }
})
test('Displace uses red for X and green for Y with neutral 128. Tile, fit, repeat and wrap are distinct', () => {
  const source = new Float32Array(4 * 4 * 3)
  for (let i = 0; i < 12; i++) source.set([i, i, i, 1], 4 * i)
  const p = surface(2, 1),
    g = p.getContext('2d')
  g.fillStyle = '#818000'
  g.fillRect(0, 0, 1, 1)
  g.fillStyle = '#807f00'
  g.fillRect(1, 0, 1, 1)
  const displacement = mapData(p, 'test.psd')
  const f = {
    type: 'displace',
    displacement,
    filter: {
      horizontalScale: 100,
      verticalScale: 100,
      displacementMap: 'tile',
      undefinedAreas: 'wrap around',
    },
  }
  const red = () => [...distortFilter(source, 4, 3, f).filter((_, i) => !(i % 4))]
  assert.deepEqual(red(), [1, 9, 3, 11, 5, 1, 7, 3, 9, 5, 11, 7])
  f.filter.undefinedAreas = 'repeat edge pixels'
  assert.deepEqual(red().slice(0, 4), [1, 1, 3, 3])
  f.filter.displacementMap = 'stretch to fit'
  assert.deepEqual(red().slice(4, 8), [5, 4.75, 3.25, 3])
  g.fillStyle = '#808080'
  g.fillRect(0, 0, 2, 1)
  f.displacement = mapData(p, 'gray.psd')
  assert.deepEqual(distortFilter(source, 4, 3, f), source)
})
test('An external plate must be supplied again after saving. Relinking updates the file descriptor and keeps the pre-filter canvas', () => {
  const d = make(),
    id = edit(d, { op: 'convertSmart', id: 1 })
  const map = mapData(d.layers[0].canvas, '偏移.psd')
  edit(d, { op: 'smartFilter', id, kind: 'displace', displacement: map })
  const first = open(d)
  const op = { op: 'smartFilter', id, action: 'update', index: 0, params: { horizontalScale: 31 } }
  const saved = saveDocument(first)
  assert.throws(() => edit(first, op), /外部置换图/)
  assert.deepEqual(saved, saveDocument(first))
  edit(first, { ...op, displacement: { ...map, name: '下一版.psd' } })
  const result = open(first)
  assert.equal(item(result, id).filter.displacementFile.path, '下一版.psd')
  assert.equal(item(result, id).filter.horizontalScale, 31)
  assert.notDeepEqual(rgb(d), rgb(result))
})
