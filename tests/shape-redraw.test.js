import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { applyOperation, createDocument, openDocument, saveDocument, surface } from '../core/document.js'
import { shapeInfo } from '../core/shape-edit.js'
import { shapeView } from '../core/shape-redraw.js'
import { compareDocument, verifySaved, structureDifferences } from '../core/audit.js'
import { staleShape } from './stale-shape.js'
import { convertDashes } from '../app/stroke-panel.js'
import { scanPSD } from '../core/preserve.js'
import { originalPlane } from '../core/channels.js'

const box = {
  op: 'shape',
  kind: 'rectangle',
  x: 20.4375,
  y: 21.25,
  width: 84.75,
  height: 83.5,
  color: '#b94747',
}
const bytes = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data
const redraw = (d) => compareDocument(d, { kind: 'shapes', tolerance: 0 })

test('Shape audit compares regular layers, including user masks, to a copy without compatibility bitmaps', () => {
  for (const psb of [false, true]) {
    const d = openDocument(staleShape(psb))
    const old = saveDocument(d),
      l = d.layers.at(-1),
      c = l.canvas,
      source = bytes(c)
    const { a, b, shapes, metrics } = redraw(d)
    assert.equal(compareDocument(d).metrics.max, 0)
    assert.deepEqual(shapes, { layers: 2, visible: 1, cached: 2 })
    assert.equal(metrics.max, 255)
    assert.ok(metrics.changed > 32)
    assert.deepEqual([...bytes(a).slice(0, 4)], [255, 0, 0, 255])
    assert.deepEqual([...bytes(b).slice(0, 4)], [0, 0, 0, 0])
    assert.equal(l.canvas, c)
    assert.deepEqual(bytes(c), source)
    assert.deepEqual(saveDocument(d), old)
    assert.equal(shapeView(d).view.layers.at(-1).canvas, undefined)
    l.mask = { defaultColor: 0, left: 0, top: 0, canvas: surface(64, 64) }
    assert.equal(redraw(d).metrics.max, 0)
    l.hidden = true
    assert.throws(() => redraw(d), /已隐藏/)
    d.layers[0].hidden = true
    assert.throws(() => redraw(d), /已隐藏/)
    d.missingLayers = true
    assert.throws(() => redraw(d), /缺少图层/)
  }
  assert.throws(() => redraw(createDocument(24, 24, null)), /没有形状/)
})

test('Redraw keeps only phase settings for the original paint and original bitmap', () => {
  const doc = createDocument(96, 96, null)
  applyOperation(doc, box)
  const l = doc.layers.at(-1)
  const hint = { canvas: l.canvas, fill: l.vectorFill, phases: [12, 4, 6] }
  l.gradientPhase = hint
  l.mask = { fromVectorData: true, canvas: l.canvas }
  const read = () => shapeView(doc).view.layers.at(-1)
  const copy = read()
  assert.equal(copy.canvas, undefined)
  assert.equal(copy.mask.canvas, undefined)
  assert.equal(copy.gradientPhase.canvas, undefined)
  assert.equal(copy.gradientPhase.redraw, true)
  assert.equal(l.gradientPhase, hint)
  assert.equal(l.mask.canvas, l.canvas)
  l.vectorFill = { ...l.vectorFill }
  assert.equal(read().gradientPhase, undefined)
  l.vectorFill = hint.fill
  l.canvas = surface(96, 96)
  assert.equal(read().gradientPhase, undefined)
})

test('Pixel alignment changes drawing only, and is editable after PSD and PSB round trips', () => {
  for (const psb of [false, true]) {
    const d = createDocument(128, 128, null)
    applyOperation(d, box)
    const original = verifySaved(d, saveDocument(d, { psb }))
    const l = original.layers.at(-1),
      id = l.id
    const raw = structuredClone(l.vectorMask.paths)
    const before = bytes(redraw(original).a)
    const toggle = (alignPixels) => applyOperation(original, { op: 'editShape', id, alignPixels })
    toggle(true)
    const next = verifySaved(original, saveDocument(original, { psb }))
    const n = next.layers.at(-1)
    assert.equal(shapeInfo(next, n).alignPixels, true)
    assert.deepEqual(n.vectorMask.paths, raw)
    const { a, metrics } = redraw(next)
    assert.equal(metrics.max, 0)
    const alpha = bytes(a).filter((_, i) => i % 4 === 3)
    assert.equal(alpha.filter((x) => x === 255).length, 85 * 84)
    assert.equal(alpha[21 * 128 + 20], 255)
    assert.ok(before.some((x, i) => i % 4 === 3 && x > 0 && x < 255))
    toggle(false)
    const off = verifySaved(original, saveDocument(original, { psb }))
    assert.equal(shapeInfo(off, off.layers.at(-1)).alignPixels, false)
    assert.deepEqual(off.layers.at(-1).vectorMask.paths, raw)
    assert.deepEqual(bytes(redraw(off).a), before)
    assert.ok(structureDifferences(off, next).count)
    assert.throws(() => toggle('yes'), /布尔/)
  }
})

test('Dash units are editable and tracked independently of offset and document resolution', () => {
  for (const resolution of [72, 144, 300])
    for (const psb of [false, true]) {
      const d = createDocument(128, 128, null, { resolution })
      const id = applyOperation(d, {
        ...box,
        strokeWidth: 3,
        strokeColor: '#ffffff',
        dashes: [4, 2],
        dashUnit: 'width',
        dashOffset: 2,
      })
      const edit = (o) => applyOperation(d, { op: 'editShape', id, ...o })
      const check = (pattern, unit = 'width') => {
        const t = verifySaved(d, saveDocument(d, { psb }))
        const l = t.layers.at(-1),
          info = shapeInfo(t, l)
        assert.equal(info.dashUnit, unit)
        assert.deepEqual(info.dashPreview.pattern, pattern)
        assert.equal(info.dashOffset, 2)
        assert.deepEqual(info.dashes, [4, 2])
        assert.deepEqual(
          l.vectorStroke.lineDashSet.map((t) => t.units),
          Array(2).fill(unit === 'width' ? 'None' : 'Pixels'),
        )
        assert.equal(redraw(t).metrics.max, 0)
      }
      check([12, 6])
      edit({ strokeWidth: 6 })
      check([24, 12])
      edit({ dashes: [4, 2] })
      check([4, 2], 'pixels')
      edit({ strokeWidth: 2 })
      check([4, 2], 'pixels')
      assert.throws(() => edit({ dashUnit: 'width' }), /同时/)
      assert.throws(() => edit({ dashUnit: 'pt', dashes: [1, 2] }), /无效/)
      const s = d.layers.at(-1).vectorStroke
      s.lineWidth = { units: 'Points', value: 3 }
      s.lineDashSet = [
        { units: 'None', value: 4 },
        { units: 'Points', value: 2 },
      ]
      assert.deepEqual(
        shapeInfo(d, d.layers.at(-1)).dashes,
        [12, 2].map((n) => n * (d.resolution / 72)),
      )
    }
  assert.deepEqual(convertDashes([12, 6], 3, 'width'), [4, 2])
  assert.deepEqual(convertDashes([4, 2], 3, 'pixels'), [12, 6])
  assert.deepEqual(convertDashes([4, 2], 0, 'width'), [4, 2])
})

// The two samples in each row are read directly from Photoshop 27.4's
// composite planes in tests/vector-stroke-modes.js. Preserve the PSD mode
// but do not use it to blend the two paints a second time.
test('Stroke modes, native gray values and high depth opacity survive editable round trips', () => {
  for (const [mode, depth, edge, fill] of [
    ['RGB', 8, [221, 166, 142, 153], [35, 142, 202, 255]],
    ['RGB', 16, [56899, 42559, 36545, 39321], [8996, 36493, 51913, 65535]],
    [
      'RGB',
      32,
      [0.7477253675460815, 0.48697805404663086, 0.43169915676116943, 0.600006103515625],
      [0.012663722038269043, 0.2758328318595886, 0.5989418029785156, 1],
    ],
    ['Grayscale', 8, [161, 153], [98, 255]],
    ['Grayscale', 16, [41277, 39321], [25080, 65535]],
  ]) {
    let doc = createDocument(64, 64, null, { mode, depth })
    applyOperation(doc, {
      op: 'shape',
      kind: 'rectangle',
      x: 12,
      y: 12,
      width: 40,
      height: 40,
      strokeWidth: 8,
      strokeColor: '#c76a43',
      color: '#238eca',
      strokeOpacity: 0.6,
      strokeMode: 'multiply',
      position: 'center',
    })
    for (const [psb, strokeMode] of [
      [false, 'multiply'],
      [true, 'difference'],
    ]) {
      const layer = doc.layers.at(-1)
      applyOperation(doc, { op: 'editShape', id: layer.id, strokeMode })
      const data = saveDocument(doc, { psb })
      doc = verifySaved(doc, data)
      const l = doc.layers.at(-1)
      assert.equal(shapeInfo(doc, l).strokeMode, strokeMode)
      assert.equal(l.vectorStroke.opacity, 0.6)
      if (mode === 'Grayscale')
        for (const c of [l.vectorFill.color, l.vectorStroke.content.color]) {
          assert.ok(Number.isFinite(c.k))
          assert.equal(c.r, undefined)
        }
      const scan = scanPSD(data)
      assert.equal(scan.channels, edge.length)
      for (const [ch, value] of edge.entries()) {
        const plane = originalPlane(data, scan, ch)
        assert.equal(plane[12 * 64 + 18], value)
        assert.equal(plane[25 * 64 + 18], fill[ch])
      }
    }
  }
})
