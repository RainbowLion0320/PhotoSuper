import '../cli/engine.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { runFilter } from '../core/smart-filter.js'
import { filterItem } from '../core/filter-catalog.js'
import { operationGuide } from '../cli/operation-guide.js'

function coords(w, h) {
  const src = new Float32Array(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const b = (x * 73 + y * 89 + ((x * y) % 47)) & 255
      src.set([x / 255, y / 255, b / 255, 1], 4 * (y * w + x))
    }
  return src
}

function render(src, w, params, depth = 8) {
  return runFilter(src, w, src.length / (4 * w), filterItem({ kind: 'extrude', params }), {
    mode: 'RGB',
    depth,
  })
}
const bytes = (out) => Uint8Array.from(out, (x) => Math.round(x * 255))

test('extrude sizes remain integer Photoshop fields in the same range used by the editors', () => {
  for (const op of ['smartFilter', 'pixelFilter']) {
    const help = operationGuide({ op, kind: '凸出' })
    assert.equal(help.params.size.unit, 'px')
    assert.match(help.compatibility, /8 位 RGB/)
    assert.match(help.usage, /随机/)
    const item = filterItem({ kind: 'extrude', params: { size: 255, depth: 1, randomSeed: 0 } })
    assert.equal(item.filter.size, 255)
    assert.equal(item.filter.randomSeed, 0)
  }
  for (const params of [
    { size: 1 },
    { size: 256 },
    { depth: 0 },
    { depth: 256 },
    { randomSeed: -1 },
    { depthMode: 'other' },
  ])
    assert.throws(() => filterItem({ kind: 'extrude', params }))
})

test('projected source, shaded sides, solid caps and pyramid tips match Photoshop controls', () => {
  const w = 240,
    src = coords(w, 192)
  const opts = { size: 24, depth: 30, randomSeed: 1 }
  // RGB samples from the Photoshop 27.4 coordinate image, across both sides of the center line.
  for (const [params, rgb] of [
    [
      {},
      [
        10, 96, 78, 32, 96, 145, 30, 93, 112, 30, 93, 112, 54, 96, 212, 84, 96, 111, 115, 96, 85, 149, 96,
        237,
      ],
    ],
    [
      { solidFrontFaces: true },
      [
        11, 107, 128, 35, 107, 128, 35, 107, 128, 30, 93, 112, 59, 107, 131, 83, 107, 126, 107, 107, 128, 155,
        107, 123,
      ],
    ],
    [
      { type: 'pyramids' },
      [
        12, 120, 144, 12, 120, 144, 43, 133, 159, 43, 133, 159, 60, 110, 134, 110, 141, 167, 139, 139, 167,
        195, 135, 155,
      ],
    ],
  ]) {
    const a = bytes(render(src, w, { ...opts, ...params }))
    const row = [1, 18, 36, 42, 52, 75, 110, 152].flatMap((x) => {
      const i = 4 * (w * 96 + x)
      return Array.from(a.subarray(i, i + 3))
    })
    assert.deepEqual(row, rgb)
  }
  assert.deepEqual(src, coords(w, 192))
})

test('masked incomplete cells preserve coverage, omit hidden colors and ignore inactive options', () => {
  const w = 47,
    a = coords(w, 39),
    b = a.slice()
  for (let i = 0; i < a.length; i += 4) {
    a[i + 3] = b[i + 3] = ((i / 4) % 5) / 4
    if (!a[i + 3]) b.fill(1, i, i + 3)
  }
  const base = { size: 7, depth: 130, type: 'pyramids', maskIncompleteBlocks: true, depthMode: 'level-based' }
  for (const depth of [8, 16, 32]) {
    const v = render(a, w, base, depth),
      q = render(b, w, { ...base, randomSeed: 0, solidFrontFaces: true }, depth)
    for (let i = 0; i < v.length; i += 4) {
      assert.equal(v[i + 3], a[i + 3])
      assert.equal(q[i + 3], b[i + 3])
      if (v[i + 3]) for (let c = 0; c < 3; c++) assert.equal(v[i + c], q[i + c])
    }
  }
})

test('overlap culling preserves the uncropped back-to-front reference on dense grids', () => {
  // Reference hashes from the full renderer with all projected sides painted.
  for (const [w, h, size, depth, seed, pyramid, solidFrontFaces, expected] of [
    [160, 124, 2, 255, 1, false, false, '3279f0fe87434167a0d29102bdd8f757c99c67471a503c52c5be5d764bf1fe7f'],
    [150, 108, 3, 190, 77, true, false, '894248d349dfcffbed1d1c0002fb17bcc77512d9899092744c1477ee1dc911e4'],
    [141, 199, 4, 150, -1, false, true, '503c2748fbab056054fdab5178ebf4e1a5170b55b4537e2251d6ce21bde6af79'],
    [123, 163, 2, 80, -1, false, false, 'fe3cf17eb9bbd1077d4eb17c2468b29fe266ba0d92d4c5c1683bd8a5419ccc44'],
  ]) {
    const a = render(coords(w, h), w, {
      size,
      depth,
      randomSeed: seed < 0 ? 1 : seed,
      depthMode: seed < 0 ? 'level-based' : 'random',
      type: pyramid ? 'pyramids' : 'blocks',
      solidFrontFaces,
    })
    assert.equal(createHash('sha256').update(bytes(a)).digest('hex'), expected)
  }
})
