import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { filePathMask, makeGeometry, transformPaths } from '../core/paths.js'
import { vectorCoverage } from '../core/vector-raster.js'
import { pathPlane } from '../core/planes.js'
import { largeIndex } from '../core/large-index.js'
import { byteSource } from '../core/large-source.js'
import { writePsd } from 'ag-psd'
import { strokeBoundaries } from '../core/vector-outlines.js'
import { strokePlane } from '../core/vector-stroke.js'
import { independentContours } from '../core/vector-rings.js'
import { traceDashCurve } from '../core/vector-measure.js'
import {
  createDocument as create,
  applyOperation as edit,
  openDocument as open,
  saveDocument as save,
} from '../core/document.js'
import { shapeTile } from '../core/shape-paint.js'

const box = { x: 0, y: 0, w: 320, h: 192 }
const path = (points) => ({ knots: points.map(([x, y]) => ({ points: [x, y, x, y, x, y] })) })
const rectangle = (x, y, w, h) =>
  path([
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ])
const bytes = (a) => Array.from(a, (v) => Math.round(v * 255))

test('CS3 through CS5 snap control points before computing 85-step path coverage', async () => {
  const d = { width: 80, height: 110 }
  const shape = { kind: 'ellipse', x: 13, y: 9, width: 43, height: 76 }
  const mask = filePathMask(makeGeometry(d, shape).vectorMask, d)
  const original = structuredClone(mask)
  const area = { x: 0, y: 0, w: 80, h: 110 }
  const modern = bytes(pathPlane(mask, area))
  for (const generation of ['CS3', 'CS4', 'CS5', 'CS6']) {
    const versionInfo = { hasRealMergedData: true, readerName: 'Adobe Photoshop ' + generation,
      writerName: 'PhotoSuper test', fileVersion: 1 }
    const data = new Uint8Array(writePsd({ ...d, imageResources: { versionInfo } }))
    const index = await largeIndex(byteSource(data))
    assert.equal(index.versionInfo.readerName, versionInfo.readerName)
    const plane = bytes(pathPlane(mask, area, index))
    if (generation === 'CS6') {
      assert.deepEqual(plane, modern)
      continue
    }
    assert.ok(plane.every((v) => v % 3 === 0))
    const top = [3, 78, 144, 204, 231, 255, 231, 204, 144, 78, 3]
    assert.deepEqual(plane.slice(749, 760), top)
    assert.deepEqual(bytes(pathPlane(mask, { x: 29, y: 9, w: 11, h: 1 }, index)), top)
  }
  assert.deepEqual(mask, original)
})

test('edge coverage matches the full 8-bit planes after a Photoshop path redraw', () => {
  // Alpha only, no color management. Reference planes are Photoshop 27.4's
  // re-render of vector-coverage.js flat-fill, zero padded to document size.
  const d = create(box.w, box.h, '#855513')
  for (const [shape, digest] of [
    [
      { kind: 'ellipse', x: 28, y: 32, width: 116, height: 116 },
      '70d0073e4ec503f05897331b10bcd477727d6a094e6c9a39eb955e53fbf6304c',
    ],
    [
      {
        kind: 'path',
        paths: [
          {
            knots: [
              [28, 32],
              [200, 50],
              [225, 176],
              [86, 134],
            ],
          },
        ],
      },
      'b6480390d2a0855776d8bed839b5b072ea0fd448ebc89c08096c71c840d0d92d',
    ],
    [
      { kind: 'rectangle', x: 31.073, y: 40.772, width: 168.227, height: 80.736 },
      '39bee0c7a3b1816fdd19fb945304c001215a2cdb137429e47e2ebd7e65c607ec',
    ],
    [
      {
        kind: 'path',
        paths: [
          {
            knots: [
              [66, 52, 66, 52, 20, 24],
              [298, 87, 237.33, 55, 234, 5],
              [85, 168, 130, 124, 80, 140],
            ],
          },
        ],
      },
      '01fe6a76189beaa82917b6d04b38963f2fa147755ab2545889b92fefceb78dec',
    ],
  ]) {
    edit(d, { op: 'shape', color: '#000000', strokeWidth: 0, ...shape })
    const mask = d.layers.at(-1).vectorMask
    const original = structuredClone(mask.paths)
    const paths = filePathMask(mask, d).paths
    const alpha = Uint8Array.from(vectorCoverage(paths, box), (v) => Math.round(v * 255))
    assert.equal(createHash('sha256').update(alpha).digest('hex'), digest)
    assert.deepEqual(mask.paths, original)
  }
})

test('Photoshop partial pixels at vertical, horizontal, diagonal and shared edges', () => {
  const sub = vectorCoverage([rectangle(20 + Math.SQRT2 / 100 + 0.25, 32.25, 124.33, 78.125)], box)
  const diag = vectorCoverage(
    [
      path([
        [28, 32],
        [200, 50],
        [225, 176],
        [86, 134],
      ]),
    ],
    box,
  )
  const samples = (a, pts) => bytes(pts.map(([x, y]) => a[y * box.w + x]))
  // Channel bytes from flat-sub/sub-4 and flat-fill/line, after a Photoshop save.
  assert.deepEqual(
    samples(sub, [
      [20, 32],
      [21, 32],
      [20, 33],
      [144, 110],
      [144, 109],
    ]),
    [132, 187, 180, 60, 150],
  )
  const pts = [
    [28, 32],
    [29, 32],
    [134, 43],
    [109, 40],
    [200, 50],
    [115, 143],
    [224, 175],
  ]
  samples(diag, pts).forEach((v, i) => assert.ok(Math.abs(v - [170, 214, 217, 119, 25, 2, 192][i]) <= 1))
  const a = rectangle(0, 0, 0.5, 1),
    b = rectangle(0.5, 0, 0.5, 1)
  for (const [op, expected] of [
    ['combine', 255],
    ['exclude', 255],
    ['intersect', 0],
    ['subtract', 135],
  ]) {
    const plane = vectorCoverage([a, { ...b, operation: op }], { x: 0, y: 0, w: 1, h: 1 })
    assert.deepEqual(bytes(plane), [expected])
  }
})

test('Closing self-intersections does not leak the back of a dash through sharp tips', () => {
  for (const [shape, pts] of [
    [
      {
        kind: 'path',
        paths: [
          {
            knots: [
              [38, 28],
              [254, 154],
              [254, 28],
              [38, 154],
            ],
          },
        ],
      },
      [
        [249, 28, 0],
        [37, 151, 0],
        [254, 152, 0],
        [235, 148, 55],
      ],
    ],
    [
      { kind: 'star', x: 38, y: 28, width: 149, height: 96 },
      [
        [44, 59, 0],
        [180, 64, 1],
        [181, 65, 0],
      ],
    ],
  ]) {
    const d = create(320, 192)
    edit(d, {
      op: 'shape',
      ...shape,
      color: '#000000',
      strokeColor: '#ffffff',
      strokeWidth: 5,
      dashes: [13, 6],
      position: 'outside',
    })
    const rgba = shapeTile(d, d.layers.at(-1), box)
    for (const [x, y, v] of pts) assert.ok(Math.abs(255 * rgba[(y * box.w + x) * 4 + 3] - v) <= 2.01)
  }
})

test('Tile seams do not change fill, rounded caps or overlapping subpixel strokes', () => {
  const d = create(320, 192)
  const id = edit(d, {
    op: 'shape',
    kind: 'ellipse',
    x: 8.5,
    y: 24.125,
    width: 232.75,
    height: 126.375,
    color: '#aa3311',
    strokeColor: '#ffeebb',
    strokeWidth: 1.3,
    dashes: [0, 4],
    cap: 'round',
    position: 'center',
  })
  edit(d, {
    op: 'editShape',
    id,
    append: true,
    operation: 'subtract',
    kind: 'rectangle',
    x: 126.125,
    y: 20,
    width: 20,
    height: 70,
  })
  const l = d.layers.at(-1)
  const all = shapeTile(d, l, box)
  for (let y = 0; y < box.h; y += 71)
    for (let x = 0; x < box.w; x += 93) {
      const w = Math.min(93, box.w - x),
        h = Math.min(71, box.h - y)
      const tile = shapeTile(d, l, { x, y, w, h })
      for (let r = 0; r < h; r++) {
        const base = ((y + r) * box.w + x) * 4
        assert.deepEqual(tile.subarray(r * w * 4, (r + 1) * w * 4), all.subarray(base, base + w * 4))
      }
    }
})
test('The boundary cache follows in-place anchor edits, path order and boolean changes', () => {
  const p = rectangle(1, 2, 10, 30),
    q = { ...rectangle(5, 1, 12, 30), operation: 'combine' }
  const first = strokeBoundaries([p, q], false)
  assert.strictEqual(strokeBoundaries([p, q], false), first)
  p.knots[0].points.fill(0)
  const second = strokeBoundaries([p, q], false)
  assert.notDeepEqual(second, first)
  q.operation = 'subtract'
  const third = strokeBoundaries([p, q], false)
  assert.notDeepEqual(third, second)
  assert.notDeepEqual(strokeBoundaries([p], false), third)
  assert.notDeepEqual(strokeBoundaries([p, q], true), third)
})
test('Oversized or nonfinite raster operations fall back before allocating large masks', () => {
  const rect = rectangle(0, 0, 1, 1)
  assert.equal(vectorCoverage([rect], { x: 0, y: 0, w: 1e8, h: 1e8 }), null)
  assert.equal(vectorCoverage([{ coords: [0, 0, 1, NaN, 4, 8] }], box), null)
  assert.equal(vectorCoverage(new Array(5000).fill({ ...rect, operation: 'combine' }), box), null)
})

test('Native dash positions survive extrema, sharp turns, later lines and tiled drawing', () => {
  function paint([x, y, a, b, c, d, u, v], rect, width = 4) {
    const knots = [
      [x, y, x, y, a, b],
      [c, d, u, v, u, v],
      [416, v, 416, v, 416, v],
    ].map((points) => ({ points }))
    const style = { lineAlignment: 'center', lineCapType: 'butt', lineJoinType: 'miter', miterLimit: 4 }
    const plane = strokePlane([{ open: true, knots }], rect, width / 2, style, [13, 6], 0, true)
    assert.ok(plane)
    return (px, py) => Math.round(255 * plane[(py - rect.y) * rect.w + px - rect.x])
  }
  // Sample the alpha plane recomposed by Photoshop 27.4, well past the curve.
  for (const [points, x, a, width] of [
    [[8, 10, 8, 60, 168, 60, 168, 60], 313, 165],
    [[66, 52, 20, 24, 298, 87, 237.33, 55], 315, 105],
    [[148, 107, 262, 48, 159, 118, 266, 10], 311, 105],
    [[256, 10, 107, 57, 15, 32, 88, 23], 312, 30, 11],
  ]) {
    const y = points[7] - 1
    const all = paint(points, { x: 0, y: 0, w: 432, h: 186 }, width)
    const tail = paint(points, { x: 310, y: y - 1, w: 80, h: 8 }, width)
    for (const step of [0, 19, 38, 57]) {
      assert.equal(all(x + step, y), tail(x + step, y))
      assert.ok(Math.abs(tail(x + step, y) - a) <= 15)
    }
  }
  const t = 52 / 60
  const back = paint([10, 84, 10 + 250 * t, 84, 10 + 175 * (1 - t), 84, 185, 84], box)
  assert.ok(Math.abs(back(118, 83) - 203) <= 4)
  assert.equal(back(119, 83), 255)
})
test('Cubic dash distance is reversible, finite at a zero derivative and independent of drawing steps', () => {
  const a = [148, 107, 262, 48, 159, 118, 266, 10]
  const b = [266, 10, 159, 118, 262, 48, 148, 107]
  for (const curve of [a, b, new Array(8).fill(0)])
    for (const limit of [4, 25, 128, 512]) {
      let sum = 0
      const dist = traceDashCurve(
        (x, y, step) => {
          assert.ok(Number.isFinite(x + y + step) && step >= 0)
          sum += step
        },
        ...curve,
        limit,
      )
      assert.ok(Math.abs(sum - dist) < 1e-9)
      assert.ok(Math.abs(dist - (curve[0] ? 157.589 : 0)) < 0.006)
    }
  let n = 0
  assert.equal(
    traceDashCurve(() => ++n < 3, ...a),
    null,
  )
  assert.equal(n, 3)
  assert.equal(
    traceDashCurve(() => assert.fail('nonfinite control point'), NaN, ...a.slice(1)),
    null,
  )
})

test('Inset dashes retreat to the last drawable edge when the offset folds or collapses', () => {
  // Two tangent quarter circles on a horizontal bar. Sample the white
  // stroke in the original 27.4 image with the dash ending at the tip.
  for (const [r, cap] of [
    [2, 'square'],
    [2, 'round'],
    [5, 'butt'],
    [8, 'butt'],
  ]) {
    const h = r * 0.5522847498307936
    const pts = [
      [150, 64 + r],
      [40 + r, 64 + r, 40 + r, 64 + r, 40 + r - h, 64 + r],
      [40, 64 + h, 40, 64, 40, 64 - h],
      [40 + r - h, 64 - r, 40 + r, 64 - r, 40 + r, 64 - r],
      [150, 64 - r],
    ]
    const knots = pts.map((p) => ({ points: p.length === 2 ? [...p, ...p, ...p] : p }))
    const paths = [{ knots }]
    const b = { x: 0, y: 0, w: 172, h: 124 },
      fill = vectorCoverage(paths, b)
    const dashes = [110 - r + (Math.PI * r) / 2, 40]
    const plane = strokePlane(
      paths,
      b,
      5,
      { lineCapType: cap, lineAlignment: 'inside' },
      dashes,
      0,
      false,
      fill,
    )
    const value = (x, y) => Math.round(255 * plane[y * b.w + x] * fill[y * b.w + x])
    if (r === 8) assert.ok(value(41, 64) > 235)
    else {
      assert.ok(value(41, 64) <= 3)
      assert.equal(value(40 + r, 64), 255)
    }
  }
})

test('Solid inner and outer strokes match Photoshop on ellipses and independent corner radii', () => {
  // Photoshop 27.4 flat-inside and flat-outside. Hash just the white
  // outline contribution so a solid fill cannot hide a missing inset.
  for (const [shape, inside, outside] of [
    [
      { kind: 'ellipse', width: 116, height: 116 },
      '80ed3e609ba6af6f9b439189cd789a77aa58bdea4c08aa5cb9698aaf0f3df6b7',
      'c7f8a620367aeb8027db61b6fe42dfee13021bfb0f3562dbeaead7693e1fccc8',
    ],
    [
      { kind: 'rectangle', width: 252, height: 120, radius: [16, 16, 54, 16] },
      'a4c0b1ba82daf2230680710e374cca35c86da020db547ce96fc7625b896c2e91',
      '87191451012db99fa14b5cddd4e2f9b7b7ae6a3d08b8ff588f34ea186512f619',
    ],
  ]) {
    for (const [position, expected] of [
      ['inside', inside],
      ['outside', outside],
    ]) {
      const d = create(box.w, box.h)
      edit(d, {
        op: 'shape',
        ...shape,
        x: 28,
        y: 32,
        color: '#000000',
        strokeColor: '#ffffff',
        strokeWidth: 3,
        position,
      })
      const layer = d.layers.at(-1)
      const snapshot = structuredClone(layer.vectorMask.paths)
      const rgba = shapeTile(d, layer, box)
      const plane = new Uint8Array(box.w * box.h)
      for (let i = 0; i < plane.length; i++) plane[i] = Math.round(255 * rgba[4 * i] * rgba[4 * i + 3])
      assert.equal(createHash('sha256').update(plane).digest('hex'), expected)
      assert.deepEqual(layer.vectorMask.paths, snapshot)
    }
  }
})

test('Dash endpoints and inside edges follow curved corners across tile boundaries', () => {
  const d = create(box.w, box.h)
  edit(d, {
    op: 'shape',
    kind: 'rectangle',
    x: 28,
    y: 32,
    width: 252,
    height: 120,
    radius: [16, 16, 54, 16],
    color: '#000000',
    strokeColor: '#ffffff',
    strokeWidth: 3,
    position: 'inside',
    dashes: [13, 6],
  })
  const layer = d.layers.at(-1)
  const snapshot = structuredClone(layer.vectorMask.paths)
  const rgba = shapeTile(d, layer, box)
  // Photoshop 27.4 flat-dash/round. Check alpha and the white contribution
  // separately so both the start of the stroke and the void are covered.
  for (const [x, y, alpha, white] of [
    [41, 34, 255, 51],
    [39, 35, 255, 210],
    [272, 37, 255, 163],
    [30, 45, 255, 114],
    [276, 99, 255, 13],
    [272, 118, 255, 79],
    [266, 133, 177, 177],
  ]) {
    const i = 4 * (y * box.w + x)
    assert.equal(Math.round(rgba[i + 3] * 255), alpha)
    assert.equal(Math.round(rgba[i] * rgba[i + 3] * 255), white)
  }
  for (const x of [248, 266]) {
    const b = { x, y: 31, w: 18, h: 124 }
    const part = shapeTile(d, layer, b)
    for (let j = 0; j < b.h; j++) {
      const i = ((b.y + j) * box.w + b.x) * 4
      assert.deepEqual(part.subarray(j * 4 * b.w, (j + 1) * 4 * b.w), rgba.subarray(i, i + 4 * b.w))
    }
  }
  assert.deepEqual(layer.vectorMask.paths, snapshot)
})

test('Wide insets and narrow rims keep the clipped stroke', () => {
  const path = (x, y, size) => {
    const d = create(120, 120)
    edit(d, { op: 'shape', kind: 'ellipse', x, y, width: size, height: size })
    return d.layers.at(-1).vectorMask.paths[0]
  }
  const outer = path(10, 10, 100)
  const check = (paths, radius) => {
    const b = { x: 0, y: 0, w: 120, h: 120 }
    const plane = strokePlane(
      paths,
      b,
      radius,
      { lineAlignment: 'inside', lineCapType: 'butt' },
      [13, 6],
      0,
      false,
      vectorCoverage(paths, b),
    )
    assert.ok(plane)
    return !!plane.silhouette
  }
  assert.equal(check([outer], 3), true)
  assert.equal(check([outer], 55), false)
  assert.equal(check([outer, { ...path(46, 46, 28), operation: 'subtract' }], 3), true)
  assert.equal(check([outer, { ...path(46, 12, 28), operation: 'subtract' }], 3), false)
})

test('A hollow circular frame keeps both editable contours and the host alpha at either alignment', () => {
  const b = { x: 0, y: 0, w: 312, h: 192 }
  // Photoshop 27.4 rebuilt the complete only-3 layer of vector-rings.
  for (const [position, digest] of [
    ['inside', 'e868d8b4c0eb70fce2a6bb96e2d087c42b6c526e376c0a239c0f0ef06160b267'],
    ['outside', '2d141ae7f1cd5918757f4d14cca846e7e64baba003a5ba979cafd978b728d7f2'],
  ]) {
    const d = create(b.w, b.h)
    const id = edit(d, {
      op: 'shape',
      kind: 'ellipse',
      x: 107,
      y: 22,
      width: 140,
      height: 140,
      fillEnabled: false,
      strokeWidth: 3,
      strokeColor: '#ffffff',
      position,
    })
    edit(d, {
      op: 'editShape',
      id,
      append: true,
      operation: 'subtract',
      kind: 'ellipse',
      x: 147,
      y: 62,
      width: 60,
      height: 60,
    })
    const layer = d.layers.at(-1)
    const snapshot = structuredClone(layer.vectorMask.paths)
    const rgba = shapeTile(d, layer, b)
    const plane = Uint8Array.from({ length: b.w * b.h }, (_, i) => Math.round(255 * rgba[4 * i + 3]))
    assert.equal(createHash('sha256').update(plane).digest('hex'), digest)
    assert.deepEqual(layer.vectorMask.paths, snapshot)
  }
})

test('Separate curved outlines require clear space between all islands and holes', () => {
  const disk = (x, y, size, operation = 'combine') => {
    const d = create(360, 160)
    edit(d, { op: 'shape', kind: 'ellipse', x, y, width: size, height: size })
    return { ...d.layers.at(-1).vectorMask.paths[0], operation }
  }
  const left = disk(10, 10, 140)
  const right = disk(170, 10, 140)
  const cut = disk(58, 66, 22, 'subtract')
  const other = disk(98, 66, 22, 'subtract')
  const second = disk(230, 60, 30, 'subtract')
  const separated = [left, right, cut, other, second]
  assert.equal(independentContours(separated, 3), true)
  const flipped = structuredClone(separated)
  for (const { knots } of flipped) {
    knots.reverse()
    for (const { points: p } of knots) [p[0], p[1], p[4], p[5]] = [p[4], p[5], p[0], p[1]]
  }
  assert.equal(independentContours(flipped, 3), true)
  for (const paths of [
    [left, { ...right, operation: 'intersect' }],
    [left, { ...cut, operation: undefined }],
    [left, { ...cut, operation: 'exclude' }],
    [left, second],
    [cut, left],
    [left, disk(152, 10, 140)],
    [left, cut, disk(82, 66, 22, 'subtract')],
    [left, disk(17, 17, 22, 'subtract')],
    [left, disk(32, 70, 5, 'subtract')],
    [left, rectangle(200, 20, 30, 30)],
  ]) {
    assert.equal(independentContours(paths, 3), false)
  }
})

test('A centered outline follows the shoulders of fractional rounded corners', () => {
  const b = { x: 0, y: 0, w: 312, h: 192 }
  const d = create(b.w, b.h)
  const id = edit(d, {
    op: 'shape',
    kind: 'rectangle',
    x: 25.25,
    y: 39.5,
    width: 116,
    height: 106,
    radius: 24,
    strokeWidth: 1,
    strokeColor: '#ffffff',
    position: 'center',
    fillEnabled: false,
  })
  edit(d, {
    op: 'editShape',
    id,
    append: true,
    operation: 'subtract',
    kind: 'rectangle',
    x: 47,
    y: 63,
    width: 53,
    height: 52,
    radius: 15,
  })
  const layer = d.layers.at(-1)
  const rgba = shapeTile(d, layer, b)
  const plane = Uint8Array.from({ length: b.w * b.h }, (_, i) => Math.round(255 * rgba[4 * i + 3]))
  // Independent alpha readback of center-bent only-1 in Photoshop 27.4.
  assert.equal(
    createHash('sha256').update(plane).digest('hex'),
    'fba230445c118097b495e16e56d6581535641430955d71d3655629b459519529',
  )
})

test('Dash redraw keeps the outgoing tangent at a rounded PSD extremum and splits long offsets', () => {
  // Photoshop 27.4 rebuilt arc-224-224 d2.25-3 and arc-185-185 d2.25-9.
  // The 224px radius has an apparent root at t=0.9999999999999998
  // between two cubics after reading the 8.24 mask coordinates.
  for (const [r, length, offset, hash] of [
    [224, 9, -2, 'b1ea615c552f9126dd9a805b819ee512e4e1b075d42fbea596c9f2297d6dcadb'],
    [185, (Math.PI * 185) / 2 + 0.5, 0, 'dc2d657446e6baab9ddcf541976abf2b1dcd3fb55afb7de75d1f4528b30d63eb'],
  ]) {
    const size = 2 * r + 24
    const d = create(size, size)
    edit(d, {
      op: 'shape',
      kind: 'ellipse',
      x: 12,
      y: 12,
      width: 2 * r,
      height: 2 * r,
      fillEnabled: false,
      strokeWidth: 2.25,
      strokeColor: '#ffffff',
      position: 'inside',
      dashes: [length, 2048],
      dashOffset: offset,
    })
    const reopened = open(save(d))
    for (const source of [d, reopened]) {
      const layer = source.layers.at(-1)
      const before = structuredClone(layer.vectorMask.paths)
      const rgba = shapeTile(source, layer, { x: 0, y: 0, w: size, h: size })
      const opacity = Uint8Array.from({ length: size * size }, (_, i) => Math.round(rgba[i * 4 + 3] * 255))
      assert.equal(createHash('sha256').update(opacity).digest('hex'), hash)
      assert.deepEqual(layer.vectorMask.paths, before)
    }
  }
})

test('A partial inset dash follows the outer rim up to a smooth anchor, preserving the mask', () => {
  // Raw alpha samples read independently from Photoshop 27.4 resaves of
  // arc-13-13 / d3-0, arc-130-130 / d3-8 and arc-160-120 / d7-8.
  for (const [rx, ry, width, first, samples] of [
    [13, 13, 3, 13, [[20, 37, 50]]],
    [130, 130, 3, null, [[12, 147, 225], [44, 227, 219], [78, 255, 115], [107, 267, 96]]],
    [160, 120, 7, null, [[12, 142, 99], [52, 211, 195], [93, 236, 150], [113, 243, 185]]],
  ]) {
    const w = 2 * rx + 24, h = 2 * ry + 24
    const d = create(w, h, '#237972')
    edit(d, {
      op: 'shape', kind: 'ellipse', x: 12, y: 12, width: rx * 2, height: ry * 2,
      strokeWidth: width, fillEnabled: false, color: '#000000', strokeColor: '#ffffff',
      position: 'inside', dashes: [first ?? ((rx + ry) * Math.PI) / 4 - 1, 2048],
    })
    for (const copy of [d, open(save(d)), open(save(d, { psb: true }))]) {
      const layer = copy.layers[1]
      const paths = structuredClone(layer.vectorMask.paths)
      const full = shapeTile(copy, layer, { x: 0, y: 0, w, h })
      for (const [x, y, value] of samples) {
        const alpha = full[4 * (y * w + x) + 3]
        assert.equal(Math.round(alpha * 255), value)
        assert.equal(shapeTile(copy, layer, { x, y, w: 1, h: 1 })[3], alpha)
      }
      assert.deepEqual(layer.vectorMask.paths, paths)
      assert.equal(paths[0].knots.length, 4)
    }
  }
})

test('Rotated circular strokes cross both axes on a single smooth edge', () => {
  const b = { x: 0, y: 0, w: 208, h: 208 }
  const d = create(208, 208)
  const shape = { kind: 'ellipse', x: -48, y: -48, width: 96, height: 96 }
  const angle = (29 * Math.PI) / 180
  const c = Math.cos(angle),
    s = Math.sin(angle)
  const [p] = transformPaths(makeGeometry(d, shape).vectorMask.paths, [c, s, -s, c, 104.347, 104.726])
  edit(d, {
    op: 'shape',
    kind: 'path',
    paths: [{ knots: p.knots.map((k) => k.points) }],
    color: '#000000',
    strokeColor: '#ffffff',
    position: 'outside',
    strokeWidth: 3,
  })
  const layer = d.layers.at(-1),
    before = structuredClone(layer.vectorMask.paths)
  const rgba = shapeTile(d, layer, b)
  // Photoshop 27.4, outside-3, rotate-2. Check both sides of the rotated path.
  for (const [x, y, n] of [
    [69, 67, 120],
    [142, 138, 135],
  ]) {
    const pixel = rgba[(y * b.w + x) * 4 + 3]
    assert.equal(Math.round(pixel * 255), n)
    const snippet = shapeTile(d, layer, { x, y, w: 1, h: 1 })
    assert.equal(snippet[3], pixel)
  }
  assert.deepEqual(layer.vectorMask.paths, before)
})
