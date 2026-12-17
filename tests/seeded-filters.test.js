import '../cli/engine.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { runFilter } from '../core/smart-filter.js'
import { cloudField } from '../core/filter-texture.js'
import { displayFilterColors } from '../core/filter-resources.js'

function coordinateHash(w, h, type, filter, group) {
  const rgba = new Float32Array(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const blue = (x * 73 + y * 89 + ((x * y) % 47)) & 255
      rgba.set([x / 255, y / 255, blue / 255, 1], 4 * (y * w + x))
    }
  const result = runFilter(
    rgba,
    w,
    h,
    { type, filter, backgroundColor: { r: 255, g: 255, b: 255 } },
    { depth: 8, mode: 'RGB' },
  )
  const bytes = Buffer.alloc(w * h * 3)
  for (let i = 0, j = 0; i < result.length; i++) if (i % 4 !== 3) bytes[j++] = Math.round(result[i] * 255)
  if (group) group.update(bytes)
  else return createHash('sha256').update(bytes).digest('hex')
}

test('tiles keep the grout, next-row offset and clipped last tile on non-square sources', () => {
  for (const [w, h, numberOfTiles, randomSeed, maximumOffset, expected] of [
    [256, 256, 10, 1, 10, '705478bdb6eeab2e4140db2256e821d68cef5fe2b7a501133f6b2cf38785825b'],
    [256, 256, 10, 1, 50, 'ef401013bb3b1aa1c1d2fa5a4cd4f66436f18aeabd4d7964cb509bd8e5b8f206'],
    [123, 216, 4, 77, 40, '767ebd2ba0dcd0ace2a8a9082dcaf5942c0d2d3955a713facfe3bb92e414570b'],
    [85, 71, 12, 32, 35, '9a33397a72b7ad7d4b220afebae0bbca0655dbb1b75a8e0ebd8ddcde03157fab'],
    [255, 113, 9, 2260991, 27, '3b61d2fa356a64a9dfde697742e55a058f0dbadb19f34f177b722fc80a883ad9'],
  ])
    assert.equal(
      coordinateHash(w, h, 'tiles', {
        numberOfTiles,
        randomSeed,
        maximumOffset,
        fillEmptyAreaWith: 'inverse image',
      }),
      expected,
    )
})

test('crystallize honors both centers in each cell, quantized ties and a partial last row', () => {
  for (const [w, h, cellSize, randomSeed, expected] of [
    [256, 256, 3, 1, 'd4f400ca77987f2fb3c6c38f6f929407ea91aa0e5a2810de3bd5026a67649562'],
    [256, 256, 5, 1688914328, '6a018b3bacf64703543b17fe8889f372485c12a99ef3308351217b4ff79e99c9'],
    [256, 256, 16, 1, 'ce02117d2e4f3b693c6d1b986be387ba909942779c0d234fae818dbc1cf7a21f'],
    [256, 256, 32, 1, '7bf02f24677bccbf0334dfb25bb0290d5164fabcec53476a3488739109a2b12a'],
    [256, 256, 300, 1, '226e13f3a9bcfd9aca8b8caabf911c7345f572ab39d408945f4dba0fc9ef4c7d'],
    [43, 34, 7, 0, '88b88d4fe9d18bc8fe7b1c1af8a07190f9edcfb4c9699877530c8fce41fa24d0'],
  ])
    assert.equal(coordinateHash(w, h, 'crystallize', { cellSize, randomSeed }), expected)
})

test('pointillize uses the saved seed for color as well as geometry', () => {
  for (const [cellSize, randomSeed, expected] of [
    [3, 1688914291, 'e94fde06e93f6fc8fc756b55d8c4d6c414fa8ef3fed75d433f54e0aff21b40d2'],
    [5, 1, '03d9fb7a6fdf82b36ec6b28a61a8d85d46c04b4c63864e2a937fe9efcd046b97'],
    [16, 1, '319d4c864404a57b0eaa6cdfff609cb1ea9d81c7fa0ed6a3a95bdc2d203c28d9'],
    [32, 1, 'cb230699552e1fa91bea3da3e547b58de6b9b130a7fffb7c7474d2bc949caa26'],
  ])
    assert.equal(coordinateHash(256, 256, 'pointillize', { cellSize, randomSeed }), expected)
})

test('transparent neighbors cannot add white fringes to crystallize', () => {
  const src = new Float32Array(37 * 61 * 4)
  for (let i = 0; i < 37 * 61; i++)
    src.set(i % 37 > 20 && i % 37 < 35 ? [1, 1, 1, 0] : [0.2, 0.4, 1, (1 + (i % 8)) / 8], i * 4)
  for (const cellSize of [3, 5, 11, 50, 300]) {
    const dst = runFilter(
      src,
      37,
      61,
      { type: 'crystallize', filter: { randomSeed: 85, cellSize } },
      { depth: 8, mode: 'RGB' },
    )
    for (let i = 0; i < src.length; i += 4) {
      assert.equal(dst[i + 3], src[i + 3])
      if (dst[i + 3]) assert.deepEqual(dst.subarray(i, i + 3), src.subarray(i, i + 3))
    }
  }
})

test('ten mezzotint screens match native ramp planes including the smoothing at the left boundary', () => {
  const hash = createHash('sha256')
  for (const type of [
    'fine dots',
    'medium dots',
    'grainy dots',
    'coarse dots',
    'short lines',
    'medium lines',
    'long lines',
    'short strokes',
    'medium strokes',
    'long strokes',
  ])
    coordinateHash(256, 256, 'mezzotint', { randomSeed: 1, type }, hash)
  assert.equal(hash.digest('hex'), '974301659e0cdc887b0c5ed61fdbf8842f16fbe610eff6adabd88bed5ac0dc13')
})

test('cloud subdivision wraps complete blocks before cropping to the canvas', () => {
  for (const [w, h, seed, digest] of [
    [63, 63, 1, '246cb99d9aca42348755f4e789e275c3790ef64cb1e8b22d517bd72b03ad8f07'],
    [257, 256, 1, '681356a05f756e15371a0c24e908fb850dae15b4ccc7d49ed45be8d4c126304f'],
    [300, 300, 1, 'c2b3ac7368ce59abe45458f1bceb20738659d9efb018d6f65229e525cd0e3c63'],
    [255, 255, 1, '6a9d872772bf77ba0b24690ec42487eca4d8f2021dd59c9a7930897d87e15497'],
    [256, 256, 308003, 'bdbad7d91ca4c5b224d288740b24dff04115efd9353a54729aae4fe20a44bf1e'],
    [1664, 1536, 3123, '99c15ca58282772dedd64874e9ad7a27072a62036dea364537cdb8bc57a8f38b'],
  ]) {
    const { data, stride } = cloudField(w, h, seed)
    const hash = createHash('sha256')
    for (let y = 0; y < h; y++) hash.update(data.subarray(y * stride, y * stride + w))
    assert.equal(hash.digest('hex'), digest)
  }
})

test('fibers keep the saved seed, row edges and 16-bit palette when the input changes', () => {
  for (const [depth, w, h, randomSeed, variance, strength, digest] of [
    [8, 123, 216, 14839, 18, 52, '06e4a24beb53a02ef624dd4b011fc338905f3fd960c41a73489d27c7f43e136a'],
    [16, 491, 387, 264797, 44, 26, '38d4063d4edefbeeab14cfcb652023138a3c7d401f0e824c58198c9d3e5d1735'],
    [8, 123, 216, 389776, 57, 45, 'bb2ee208be309c200e55dc03eb889e99213c4b1c7dabc0564b1b4c5ca9b73d18'],
    [16, 491, 387, 2264461, 60, 10, 'dedc4f49b26610bd172620b67da22e4b7c651f59dfbcdd03a856fbc7fc582d58'],
  ]) {
    const src = new Float32Array(w * h * 4).fill(0.375)
    const result = runFilter(
      src,
      w,
      h,
      {
        type: 'fibers',
        filter: { variance, strength, randomSeed },
        foregroundColor: { r: 233, g: 48, b: 48 },
        backgroundColor: { r: 255, g: 255, b: 255 },
      },
      { depth, mode: 'RGB' },
    )
    const bytes = Buffer.alloc((w * h * 3 * depth) / 8)
    for (let i = 0, j = 0; i < result.length; i++) {
      if (i % 4 === 3) assert.equal(result[i], 1)
      else if (depth === 16) bytes.writeUInt16BE(Math.round(32768 * result[i]), 2 * j++)
      else bytes[j++] = Math.round(result[i] * 255)
    }
    assert.equal(createHash('sha256').update(bytes).digest('hex'), digest)
  }
})

test('CS6 fibers retain the smart object alpha at transparent and translucent pixels', () => {
  const src = Float32Array.of(1, 1, 1, 0, 1, 1, 1, 0.5, 0, 0, 0, 1)
  const f = {
    type: 'fibers',
    filter: { randomSeed: 1, variance: 8, strength: 12 },
    foregroundColor: { r: 0, g: 0, b: 0 },
    backgroundColor: { r: 255, g: 255, b: 255 },
  }
  const result = runFilter(src, 3, 1, f, {
    depth: 8,
    mode: 'RGB',
    versionInfo: { readerName: 'Adobe Photoshop CS6' },
  })
  assert.deepEqual([result[3], result[7], result[11]], [0, 0.5, 1])
})

test('process-ink filter swatches are displayed using a profile without overwriting the source', () => {
  const original = { foregroundColor: { c: 223, m: 77, y: 0, k: 0 }, backgroundColor: { r: 0, g: 128, b: 0 } }
  const { foregroundColor, backgroundColor } = displayFilterColors({ mode: 'RGB' }, original)
  assert.equal(foregroundColor.r, 0)
  assert.ok(Math.abs(foregroundColor.g - 141) < 1)
  assert.ok(Math.abs(foregroundColor.b - 208) < 1)
  assert.equal(backgroundColor, original.backgroundColor)
  assert.deepEqual(original.foregroundColor, { c: 223, m: 77, y: 0, k: 0 })
})

// Photoshop 27.4 smart filters on generated 256 x 256 neutral inputs.
// Hash RGB working levels, in channel order, with big-endian 16-bit words.
const cases = [
  [8, 'uniform', 1, 25, false, 'b92e35d9fd2f4de192e451ae0761555f648af658930e09b28744b49aeef90717'],
  [8, 'gaussian', 909937, 12.5, false, 'a5b1778469b21edf69da457055c180163ee37e022f77c42c617f4cb7e84b2f85'],
  [16, 'uniform', 1, 25, true, '113c5d2f0dc6b492e1ad60399a22732ed49ec1dfe917dd51ff05a302d511ec0d'],
  [16, 'gaussian', 1, 25, false, 'be0a64004c7f173a37f27eab4182d5568cd5d095611a6f2638244d3e72d373ce'],
  [8, 'uniform', 7, 3.1, false, 'de3d29981562d63cd20a4bb7f41ccf09616e586547a26577fabea8621affe333'],
  [16, 'uniform', 8, 0.1, false, '356c1070c9b7da703b8a9a8618481c546611c4fafd3493fc93a20146a4895ffc'],
]
test('seeded smart noise matches independent Photoshop working levels', () => {
  for (const [depth, distribution, randomSeed, percent, monochromatic, expected] of cases) {
    const high = depth === 16,
      max = high ? 32768 : 255
    const src = new Float32Array(256 * 256 * 4).fill(high ? 0.5 : 128 / 255)
    for (let i = 3; i < src.length; i += 4) src[i] = 1
    const dst = runFilter(
      src,
      256,
      256,
      { type: 'add noise', filter: { distribution, randomSeed, amount: percent / 100, monochromatic } },
      { depth, mode: 'RGB' },
    )
    const bytes = Buffer.alloc((256 * 256 * 3 * depth) / 8)
    for (let j = 0, i = 0; i < dst.length; i++) {
      if (i % 4 === 3) {
        assert.equal(dst[i], 1)
        continue
      }
      const val = Math.round(Math.min(1, Math.max(0, dst[i])) * max)
      if (high) bytes.writeUInt16BE(val, 2 * j)
      else bytes[j] = val
      j++
    }
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected)
  }
})
test('wave uses a seeded shared period and independent phases, including more than one generator', () => {
  const src = new Float32Array(256 * 256 * 4)
  for (let i = 0; i < 256 * 256; i++) src.set([(i % 256) / 255, (i >> 8) / 255, 0, 1], i * 4)
  const doc = { depth: 8, mode: 'RGB' }
  for (const [type, randomSeed, numberOfGenerators, lo, hi, a, b, values] of [
    ['sine', 313619, 5, 10, 120, 5, 35, [95, 93, 92, 91, 89, 88, 87, 86, 102, 100, 99, 98, 97, 96, 95, 95]],
    ['square', 313619, 3, 10, 120, 5, 35, Array(16).fill(194)],
    [
      'triangle',
      1,
      1,
      63,
      64,
      10,
      11,
      [124, 124, 125, 125, 125, 125, 126, 126, 124, 124, 125, 125, 125, 125, 126, 126],
    ],
  ]) {
    const filter = {
      type,
      randomSeed,
      numberOfGenerators,
      scale: { x: 100, y: 100 },
      wavelength: { min: lo, max: hi },
      amplitude: { min: a, max: b },
      undefinedAreas: 'repeat edge pixels',
    }
    const dst = runFilter(src, 256, 256, { type: 'wave', filter }, doc)
    for (let i = 0; i < 16; i++)
      assert.equal(
        Math.round(dst[i < 8 ? (i * 256 + 128) * 4 : (128 * 256 + i - 8) * 4 + 1] * 255),
        values[i],
        type,
      )
  }
})
test('wave samples in associated alpha and wraps rather than painting black fringes', () => {
  const src = new Float32Array(7 * 3 * 4)
  for (let i = 0; i < 21; i++) src.set(i % 3 ? [1, 0.25, 0.5, 0.5] : [0, 0, 0, 0], 4 * i)
  const filter = {
    type: 'sine',
    randomSeed: 42,
    numberOfGenerators: 17,
    scale: { x: 42, y: 86 },
    wavelength: { min: 3, max: 10 },
    amplitude: { min: 1, max: 5 },
    undefinedAreas: 'wrap around',
  }
  const dst = runFilter(src, 7, 3, { type: 'wave', filter }, { depth: 8 })
  assert.ok(dst.some((v, i) => i % 4 === 3 && v > 0.1 && v < 0.5))
  for (let i = 0; i < dst.length; i += 4) if (dst[i + 3]) assert.equal(dst[i], 1)
})
