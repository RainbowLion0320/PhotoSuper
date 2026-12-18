import '../cli/engine.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createDocument, applyOperation, renderDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { renderTile } from '../core/compositor.js'
import { frameCoverage, strokeCoverage } from '../core/style-distance.js'

test('legacy inward vector coverage retains the low and high partial-edge transitions', () => {
  const steps = [3, 9, 36, 45, 51, 93, 120, 174, 222, 249]
  function paint(level, legacy, reversed) {
    const line = Float32Array.of(1, 1, 1, level / 255, 0, 0)
    const plane = strokeCoverage(reversed ? line.reverse() : line, 6, 1, -2, false, null, legacy)
    return Math.round(255 * (1 - plane[reversed ? 4 : 1]))
  }
  for (const reversed of [false, true]) {
    assert.deepEqual(steps.map(x => paint(x, false, reversed)), steps.map(x => 255 - x))
    assert.deepEqual(steps.map(x => paint(x, true, reversed)), [252, 246, 219, 210, 205, 163, 136, 82, 34, 7])
  }
})

function rectangle(fill = '#808080', background = fill) {
  const d = createDocument(256, 256, background)
  const id = applyOperation(d, { op: 'rect', x: 48, y: 48, width: 160, height: 160, color: fill })
  const add = (fx) => applyOperation(d, { op: 'effect', id, ...fx })
  const sample = (x, y = 128) => Array.from(renderDocument(d).getContext('2d').getImageData(x, y, 1, 1).data)
  return { d, id, add, sample }
}
function close(bytes, expected, epsilon = 1) {
  assert.equal(bytes.length, expected.length)
  for (const [i, v] of expected.entries())
    assert.ok(Math.abs(bytes[i] - v) <= epsilon, 'channel ' + i + ': ' + bytes[i] + ' vs ' + v)
}

test('native bevel lighting follows both specular and shadow edges and survives PSD serialization', () => {
  for (const [style, expected] of [
    [{ altitude: 85, size: 64 }, [83, 84, 93, 102, 103, 255, 255, 114, 106, 99, 99]],
    [{ altitude: 75, size: 64 }, [67, 68, 78, 90, 91, 138, 195, 126, 121, 115, 115]],
    [{ strength: 0.1 }, [106, 107, 117, 127, 128, 128, 128, 128, 138, 148, 149]],
    [{ technique: 'chisel soft' }, [0, 20, 20, 20, 72, 128, 128, 211, 211, 211, 233]],
    [{ technique: 'chisel hard' }, [20, 20, 20, 20, 72, 128, 128, 211, 211, 211, 211]],
    [{ technique: 'smooth' }, [0, 0, 20, 123, 128, 128, 128, 132, 211, 245, 246]],
  ]) {
    const { d, add } = rectangle()
    add({
      kind: 'bevel',
      size: 24,
      bevelStyle: 'inner bevel',
      strength: 1,
      technique: 'smooth',
      angle: 0,
      altitude: 30,
      useGlobalLight: false,
      highlightOpacity: 1,
      shadowOpacity: 1,
      highlightColor: '#ffffff',
      shadowColor: '#000000',
      highlightBlendMode: 'normal',
      shadowBlendMode: 'normal',
      ...style,
    })
    for (const doc of [d, verifySaved(d, saveDocument(d))]) {
      const rgb = renderDocument({ ...doc, recompose: true })
        .getContext('2d')
        .getImageData(0, 128, 256, 1).data
      close(
        [48, 49, 60, 71, 72, 144, 148, 184, 195, 206, 207].map((x) => rgb[x * 4]),
        expected,
      )
    }
  }
})

test('odd emboss extents on a tight type stencil use the signed legacy bounds only in CC 2017', () => {
  const { d, id, add } = rectangle()
  add({
    kind: 'bevel', bevelStyle: 'emboss', size: 41, angle: 90, altitude: 30, strength: 1,
    technique: 'smooth', useGlobalLight: false, highlightOpacity: 1, shadowOpacity: 1,
    highlightColor: '#ffffff', shadowColor: '#000000',
  })
  const layer = d.layers.find((l) => l.id === id)
  const red = (doc, y) => Math.round(renderTile(doc, { x: 128, y, w: 1, h: 1 })[0] * 255)
  const legacy = { ...d, versionInfo: { readerName: 'Adobe Photoshop CC 2017' } }
  const upper = red(d, 27)
  assert.ok(upper > 128)
  assert.equal(red(legacy, 27), upper)
  layer.text = { antiAlias: 'smooth', text: 'I' }
  assert.equal(red(legacy, 27), 128)
  assert.equal(red(d, 27), upper)
  assert.equal(red(legacy, 28), red(d, 28))
  assert.ok(red(legacy, 228) < 128)
  assert.equal(red(legacy, 228), red(d, 228))
})

test('half-opacity strokes can replace or overprint shadow, fill and lower frames', () => {
  for (const position of ['center', 'outside', 'inside']) {
    const { d, add, sample } = rectangle('#ff0000', '#ffffff')
    add({
      kind: 'dropShadow',
      color: '#000000',
      blendMode: 'normal',
      angle: 180,
      distance: 24,
      opacity: 1,
      size: 0,
    })
    const stroke = { kind: 'stroke', position, color: '#0000ff', size: 10, opacity: 0.5 }
    const inner = position === 'inside',
      x = inner ? 205 : 210
    add({ ...stroke, overprint: false })
    close(sample(x), [127, 127, 255, 255])
    add({ ...stroke, overprint: true })
    close(sample(x), inner ? [127, 0, 128, 255] : [0, 0, 128, 255])
    d.layers.at(-1).opacity = 128 / 255
    close(sample(x), inner ? [223, 127, 159, 255] : [127, 127, 159, 255])
  }
  const { sample, add } = rectangle('#ff0000', '#ffffff')
  add({
    kind: 'stroke',
    color: '#80ff80',
    position: 'outside',
    size: 7,
    blendMode: 'multiply',
    opacity: 1,
    overprint: false,
  })
  add({ kind: 'stroke', index: 1, color: '#ff6600', position: 'outside', size: 15, opacity: 1 })
  close(sample(210), [128, 255, 128, 255])
  add({ kind: 'stroke', overprint: true })
  close(sample(210), [128, 102, 0, 255])
})

test('frame expansion follows the 5x5 mask on diagonals and retains the opacity of a seed', () => {
  const plane = new Float32Array(24 * 25)
  plane[12 * 24 + 10] = 1
  const dst = frameCoverage(plane, 24, 25, 6)
  close(
    [0, 1, 2, 3, 4].map((j) => Math.round(dst[(12 + j) * 24 + 16] * 255)),
    [255, 195, 135, 75, 0],
  )
  plane[12 * 24 + 10] = 0.375
  const q = frameCoverage(plane, 24, 25, 3)
  assert.equal(q[12 * 24 + 13], 0.375)
  assert.equal(q[12 * 24 + 12], 1)
  assert.deepEqual(frameCoverage(new Float32Array(16), 4, 4, 8), new Float32Array(16))
})

test('gradient frame uses half-opaque bounds and does not shift with tile crops', () => {
  for (const edge of [127, 128]) {
    const { d, add } = rectangle('#ff0000', '#ff8000')
    const c = d.layers.at(-1).canvas.getContext('2d')
    const data = c.getImageData(0, 0, 160, 160)
    for (let x = 0; x < 160; x++) {
      data.data[4 * x + 3] = edge
      data.data[(159 * 160 + x) * 4 + 3] = edge
    }
    c.putImageData(data, 0, 0)
    add({
      kind: 'stroke',
      position: 'outside',
      size: 3,
      style: 'linear',
      angle: 90,
      gradient: { name: 'Gray', stops: [{ color: '#000000' }, { color: '#ffffff' }] },
    })
    const col = renderTile(d, { x: 46, y: 52, w: 1, h: 148 })
    const y0 = edge === 127 ? 46 : 45
    for (let i = 0; i < 148; i++) {
      const value = Math.round(255 * (1 - (i + 52 - y0) / (256 - 2 * y0)))
      close([Math.round(col[i * 4] * 255)], [value])
    }
  }
})
