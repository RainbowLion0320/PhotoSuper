import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { createCanvas } from '@napi-rs/canvas'
import { initializeCanvas, readPsd, writePsd } from 'ag-psd'
import { adjustmentPoints, adjustComposite, curveLUT, makeAdjustment } from '../core/adjustments.js'
import { scanPSD } from '../core/preserve.js'

initializeCanvas(createCanvas)
const control = [
  [0, 20],
  [64, 80],
  [128, 200],
  [192, 220],
  [255, 254],
]
const pixel = (c, x = 0, y = 0) => [...c.getContext('2d').getImageData(x, y, 1, 1).data]

test('curves validate 8-bit point pairs and isolate editor state from PSD descriptors', () => {
  const coords = [
    [0, 0],
    [180, 210],
    [255, 255],
  ]
  const adjustment = makeAdjustment('curves', coords)
  assert.deepEqual(adjustment.channels[0][1], { input: 180, output: 210 })
  coords[1][0] = 90
  const editable = adjustmentPoints(adjustment)
  assert.equal(editable[1][0], 180)
  editable[1][1] = 0
  assert.equal(adjustment.channels[0][1].output, 210)
  assert.deepEqual(makeAdjustment('invert'), { type: 'invert' })
  assert.deepEqual(adjustmentPoints(makeAdjustment('curves')), [
    [0, 0],
    [255, 255],
  ])
  const limit = Array.from({ length: 19 }, (_, i) => [i, 255 - i])
  assert.deepEqual(adjustmentPoints(makeAdjustment('curves', limit)), limit)
  assert.throws(() => makeAdjustment('levels'), /类型/)
  for (const bad of [
    null,
    [],
    [[0, 0]],
    [
      [0, 0],
      [0, 255],
    ],
    [
      [255, 0],
      [0, 0],
    ],
    [
      [-1, 0],
      [255, 255],
    ],
    [
      [0, 0],
      [255, 256],
    ],
    [
      [0, 0],
      [1.5, 12],
    ],
    [
      [0, NaN],
      [1, 12],
    ],
    [
      [0, 0],
      [1, null],
    ],
    [
      [1, 2],
      [2, 3, 4],
    ],
    [[0, 0], 'wrong'],
    [...limit, [255, 255]],
  ]) {
    assert.throws(() => makeAdjustment('curves', bad), /控制点/)
    assert.throws(() => curveLUT(bad), /控制点/)
  }
})

test('master curves interpolate smoothly, clip to the byte range and extend endpoint outputs', () => {
  const identity = curveLUT([
    [0, 0],
    [255, 255],
  ])
  const reverse = curveLUT([
    [0, 255],
    [255, 0],
  ])
  for (let i = 0; i < 256; i++) {
    assert.equal(identity[i], i)
    assert.equal(reverse[i], 255 - i)
  }
  const clipped = curveLUT([
    [30, 12],
    [230, 232],
  ])
  assert.equal(clipped[0], 12)
  assert.equal(clipped[130], 122)
  assert.equal(clipped[255], 232)
  const wave = curveLUT([
    [0, 0],
    [100, 100],
    [200, 0],
  ])
  assert.equal(wave[50], 69)
  assert.equal(wave[100], 100)
  assert.equal(wave[150], 69)
  assert.equal(wave[201], 0)
  const over = curveLUT([
    [0, 0],
    [5, 255],
    [250, 255],
    [255, 0],
  ])
  assert.equal(over[125], 255)
  const under = curveLUT([
    [0, 255],
    [5, 0],
    [250, 0],
    [255, 255],
  ])
  assert.equal(under[125], 0)
  const lut = curveLUT(control)
  for (const [input, output] of control) assert.equal(lut[input], output)
})

test('unsupported imported curve types remain untouched instead of losing additional channels', () => {
  const c = createCanvas(2, 2)
  const g = c.getContext('2d')
  g.fillStyle = '#12ac45'
  g.fillRect(0, 0, 2, 2)
  const master = makeAdjustment('curves', control).channels[0]
  assert.deepEqual(adjustmentPoints({ type: 'curves', channels: [master, [], [], []] }), control)
  for (const other of [
    undefined,
    { type: 'levels' },
    { type: 'curves', values: [[0, 1]] },
    { type: 'curves', channels: [master, [], master] },
    { type: 'curves', channels: [master], values: [] },
    { type: 'curves', channels: [[null, null]] },
    { type: 'curves', channels: [[], master] },
  ]) {
    assert.equal(adjustmentPoints(other), null)
    assert.equal(adjustComposite(c, other), false)
    assert.deepEqual(pixel(c), [18, 172, 69, 255])
  }
})

test('live RGB adjustment applies layer opacity and retains transparent and translucent alpha', () => {
  const c = createCanvas(3, 1)
  const g = c.getContext('2d')
  g.fillStyle = '#4080c0'
  g.fillRect(0, 0, 1, 1)
  g.fillStyle = '#00ff0080'
  g.fillRect(1, 0, 1, 1)
  const invert = makeAdjustment('invert')
  const curve = makeAdjustment('curves', control)
  assert.equal(adjustComposite(c, curve, 0), true)
  assert.deepEqual(pixel(c), [64, 128, 192, 255])
  adjustComposite(c, curve, 0.5)
  assert.deepEqual(pixel(c), [72, 164, 206, 255])
  adjustComposite(c, invert)
  assert.deepEqual(pixel(c), [183, 91, 49, 255])
  assert.equal(pixel(c, 1)[3], 128)
  assert.deepEqual(pixel(c, 2), [0, 0, 0, 0])
  adjustComposite(c, invert, 0.5)
  assert.deepEqual(pixel(c), [128, 128, 128, 255])
  for (const opacity of [NaN, -1, 2, null]) {
    assert.throws(() => adjustComposite(c, invert, opacity), /不透明度/)
  }
})

test('adjustment processes the last partial row band exactly once on larger images', () => {
  const c = createCanvas(1024, 1025)
  const g = c.getContext('2d')
  g.fillStyle = '#ff0000'
  g.fillRect(0, 0, c.width, c.height)
  adjustComposite(c, makeAdjustment('invert'))
  for (const y of [0, 1023, 1024]) assert.deepEqual(pixel(c, 1023, y), [0, 255, 255, 255])
})

function adjustmentFile() {
  const input = createCanvas(16, 10)
  const g = input.getContext('2d')
  g.fillStyle = '#4080c0'
  g.fillRect(0, 0, 16, 10)
  const canvas = createCanvas(16, 10)
  canvas.getContext('2d').drawImage(input, 0, 0)
  const curves = makeAdjustment('curves', control)
  const invert = makeAdjustment('invert')
  adjustComposite(canvas, curves)
  adjustComposite(canvas, invert)
  return new Uint8Array(
    writePsd(
      {
        width: 16,
        height: 10,
        canvas,
        children: [
          { name: '原图', id: 10, canvas: input },
          { name: '曲线', id: 11, adjustment: curves },
          { name: '反相', id: 12, adjustment: invert },
        ],
      },
      { noBackground: true },
    ),
  )
}

test('PSD stores real curv and nvrt adjustment layers, original pixels and a separate adjusted composite', () => {
  const raw = adjustmentFile()
  const { records } = scanPSD(raw)
  assert.ok(records[1].keys.includes('curv'))
  assert.ok(records[2].keys.includes('nvrt'))
  const d = readPsd(raw, { useImageData: true })
  const [base, curve, invert] = d.children
  assert.deepEqual(adjustmentPoints(curve.adjustment), control)
  assert.deepEqual(invert.adjustment, { type: 'invert' })
  assert.equal(curve.imageData, undefined)
  assert.equal(invert.imageData, undefined)
  assert.deepEqual([...base.imageData.data.slice(0, 4)], [64, 128, 192, 255])
  assert.deepEqual([...d.imageData.data.slice(0, 4)], [175, 55, 35, 255])
})

// Optional independent decoder check. Pass a Python interpreter with psd-tools
// installed through PHOTOSUPER_PSD_PYTHON. The PSD is piped directly over stdin.
const python = process.env.PHOTOSUPER_PSD_PYTHON
if (python)
  test('psd-tools independently reads the two adjustment records and the duplicated Crv marker', () => {
    const result = spawnSync(
      python,
      [
        '-c',
        `
from psd_tools import PSDImage
import io, sys
d = PSDImage.open(io.BytesIO(sys.stdin.buffer.read()))
assert [(l.kind, l.layer_id) for l in d] == [('pixel', 10), ('curves', 11), ('invert', 12)]
curve = d[1].data
assert not curve.is_map and curve.count_map == 1
points = [(20, 0), (80, 64), (200, 128), (220, 192), (254, 255)]
assert curve.data == [points]
assert curve.extra[0].channel_id == 0 and curve.extra[0].points == points
assert d[0].topil(apply_icc=False).getpixel((0, 0))[:3] == (64, 128, 192)
assert d.topil(apply_icc=False).getpixel((0, 0))[:3] == (175, 55, 35)
`,
      ],
      { input: adjustmentFile(), encoding: 'utf8', env: { ...process.env, PYTHONOPTIMIZE: '0' } },
    )
    assert.equal(result.status, 0, result.error?.message || result.stderr)
  })

test('editor can reopen and change the composite curve twice without flattening, mutating history or touching base channels', async () => {
  const {
    createDocument,
    saveDocument,
    openDocument,
    snapshot,
    renderDocument,
    applyOperation,
    inspectDocument,
  } = await import('../core/document.js')
  const baseBytes = saveDocument(createDocument(12, 16, '#4080c0'))
  const doc = openDocument(baseBytes)
  const id = applyOperation(doc, { op: 'adjustment', kind: 'curves', points: control })
  const inverse = applyOperation(doc, { op: 'adjustment', kind: 'invert' })
  assert.deepEqual(pixel(renderDocument(doc)), [175, 55, 35, 255])
  const first = saveDocument(doc)
  const live = openDocument(first)
  const history = snapshot(live)
  assert.deepEqual(inspectDocument(live).layers[1].points, control)
  assert.equal(inspectDocument(live).layers[0].adjustment, 'invert')
  const replacement = [
    [0, 0],
    [255, 255],
  ]
  applyOperation(live, { op: 'editCurves', id, points: replacement })
  assert.deepEqual(pixel(renderDocument(live)), [191, 127, 63, 255])
  applyOperation(live, { op: 'set', id: inverse, visible: false })
  assert.deepEqual(pixel(renderDocument(live)), [64, 128, 192, 255])
  assert.deepEqual(pixel(renderDocument(history)), [175, 55, 35, 255])
  assert.deepEqual(saveDocument(history), first)
  const second = saveDocument(live)
  const secondDoc = openDocument(second)
  assert.deepEqual(inspectDocument(secondDoc).layers[1].points, replacement)
  assert.equal(inspectDocument(secondDoc).layers[0].visible, false)
  applyOperation(secondDoc, { op: 'editCurves', id, points: control })
  assert.throws(() => applyOperation(secondDoc, { op: 'editCurves', id: inverse, points: control }), /曲线/)
  const third = saveDocument(secondDoc)
  assert.deepEqual(pixel(renderDocument(openDocument(third))), [80, 200, 220, 255])
  const channels = (bytes) => {
    const layer = scanPSD(bytes).records[0]
    return bytes.slice(layer.dataStart, layer.dataEnd)
  }
  for (const raw of [first, second, third]) {
    assert.deepEqual(channels(raw), channels(baseBytes))
    assert.deepEqual(
      scanPSD(raw).records.map((r) => r.id),
      [1, id, inverse],
    )
  }
})

test('editor protects a per-channel Photoshop curve and preserves its record when adding an adjustment', async () => {
  const { openDocument, saveDocument, applyOperation } = await import('../core/document.js')
  const points = makeAdjustment('curves', control).channels[0]
  const raw = new Uint8Array(
    writePsd(
      {
        width: 2,
        height: 2,
        canvas: createCanvas(2, 2),
        children: [
          { name: 'base', id: 1, canvas: createCanvas(2, 2) },
          { name: 'RGB + red', id: 2, adjustment: { type: 'curves', channels: [points, points] } },
        ],
      },
      { noBackground: true },
    ),
  )
  const doc = openDocument(raw)
  assert.throws(() => applyOperation(doc, { op: 'editCurves', id: 2, points: control }), /曲线/)
  applyOperation(doc, { op: 'adjustment', kind: 'invert' })
  const output = saveDocument(doc)
  const old = scanPSD(raw).records[1],
    next = scanPSD(output).records[1]
  assert.deepEqual(output.slice(next.start, next.end), raw.slice(old.start, old.end))
})
