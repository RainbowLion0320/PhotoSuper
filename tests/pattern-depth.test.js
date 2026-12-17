import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  surface,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { attachData } from '../core/precision.js'
import { documentPatterns } from '../core/pattern-tool.js'
import { makePattern, readPAT, writePAT } from '../core/pattern-library.js'
import { tiledPattern } from '../core/pattern-sample.js'
const reopen = (d) => verifySaved(d, save(d))
const size = 24
const tile = (depth, name = '织物') => {
  const Type = depth === 16 ? Uint16Array : depth === 32 ? Float32Array : Uint8Array
  const values =
    depth === 16 ? [1, 16385, 29999, 27435] : depth === 32 ? [-0.5, 1 / 3, 4.8, 0.7] : [1, 29, 73, 162]
  return makePattern(
    3,
    2,
    Type.from({ length: size }, (_, i) => values[i % 4]),
    name,
  )
}
for (const bits of [16, 32]) {
  test('define ' + bits + ' bit PAT from a shifted layer without quantizing the selection', () => {
    const d = create(10, 10, null, { depth: bits })
    const l = d.layers[0],
      data =
        bits === 16
          ? new Uint16Array([1, 32769, 65535, 65535, 9, 10, 11, 65535, 12345, 38621, 65534, 16004])
          : new Float32Array([-0.81, 1 / 3, 3.8, 1, 0, 0, 0, 1, 5.8, 0.87, -0.2, 0.3])
    Object.assign(l, { canvas: surface(3, 1), left: 2, top: 4, right: 5, bottom: 5 })
    attachData(l.canvas, { data, width: 3, height: 1 })
    edit(d, {
      op: 'pattern',
      action: 'define',
      id: l.id,
      name: '局部',
      selection: { x: 1, y: 4, width: 5, height: 1 },
    })
    const a = documentPatterns(d)[0]
    const expected = bits === 16 ? Uint16Array.from(data, (x) => Math.round((x * 32768) / 65535)) : data
    assert.equal(a.depth, bits)
    assert.deepEqual(a.pattern.samples.slice(4, 16), expected)
    assert.ok(!a.pattern.samples.slice(0, 4).some(Boolean) && !a.pattern.samples.slice(16).some(Boolean))
    const bytes = writePAT([a])
    assert.deepEqual(readPAT(bytes).entries[0].pattern.samples, a.pattern.samples)
    assert.deepEqual(writePAT(documentPatterns(reopen(d))), bytes)
  })
}
for (const depth of [8, 16, 32])
  for (const bits of [8, 16, 32]) {
    test(
      'editable ' + bits + ' bit pattern into ' + depth + ' bit PSD and PSB preserves other references',
      () => {
        const entry = tile(bits),
          bytes = writePAT([entry])
        for (const psb of [false, true]) {
          let d = create(20, 22, '#000000', { depth, psb })
          edit(d, { op: 'pattern', action: 'import', bytes })
          const orig = entry.pattern.id
          const make = () =>
            edit(d, { op: 'patternLayer', patternId: orig, scale: 1.75, angle: 20, x: 3, y: -2 })
          const id = make(),
            other = make()
          d = reopen(d)
          const active = d.activePattern
          const change = (target, fields) => edit(d, { op: 'patternLayer', id: target, ...fields })
          const fill = (id) => d.layers.find((l) => l.id === id).vectorFill
          change(id, { name: '保留原件', opacity: 0.91 })
          change(id, { scale: 1.75, angle: 20, x: 3, y: -2, linked: true })
          assert.equal(d.patterns.length, 1)
          change(id, { angle: -34 })
          assert.equal(d.activePattern, active)
          assert.equal(fill(other).id, orig)
          const newId = fill(id).id
          assert.equal(newId === orig, bits === depth)
          d = reopen(d)
          const rows = documentPatterns(d)
          assert.deepEqual(writePAT(rows.filter((r) => r.pattern.id === orig)), bytes)
          const e = rows.find((r) => r.pattern.id === newId)
          assert.equal(e.depth, depth)
          if (bits === 32 && depth !== 32) {
            const a = e.pattern.samples || e.pattern.data
            assert.equal(a[0], 0)
            assert.equal(a[2], depth === 8 ? 255 : 32768)
          }
          change(other, { x: 4 })
          change(id, { linked: false })
          assert.equal(fill(other).id, newId)
          assert.equal(fill(id).id, newId)
          assert.equal(reopen(d).patterns.length, bits === depth ? 1 : 2)
        }
      },
    )
  }
test('a cross-document layer clip preserves full HDR samples and the original PAT', () => {
  const bytes = writePAT([tile(32)])
  const src = create(23, 15, '#111111', { depth: 32 })
  edit(src, { op: 'pattern', action: 'import', bytes })
  const id = edit(src, { op: 'patternLayer', patternId: '@last' })
  const dest = create(23, 15, '#333333', { depth: 16, psb: true }),
    session = {}
  edit(reopen(src), { op: 'copy', ids: [id] }, session)
  edit(dest, { op: 'paste', mode: 'inPlace' }, session)
  assert.deepEqual(writePAT(documentPatterns(reopen(dest))), bytes)
})
test('the 45 degree tile boundary agrees with Photoshop both near and away from the origin', () => {
  for (const depth of [8, 32]) {
    const data = depth === 8 ? new Uint8Array(25 * 26 * 4) : new Float32Array(25 * 26 * 4)
    for (let y = 0; y < 26; y++)
      for (let x = 0; x < 25; x++) {
        const rgba = [
          (x * 65 + y * 223 + x * y * 7) % 257,
          (215 * x + 31 * y + 43 * x * y) % 257,
          (x * 101 + y * 157 + 177 * x * y) % 257,
          256,
        ]
        data.set(
          rgba.map((v) => (depth === 8 ? Math.round((v * 255) / 256) : v / 256)),
          4 * (y * 25 + x),
        )
      }
    const sample = tiledPattern(makePattern(25, 26, data, 'Diagonal').pattern, 0.63, 45, 6, 9, depth)
    const expected =
      depth === 8
        ? [
            [144, 125, 60],
            [187, 167, 142],
            [156, 110, 179],
          ]
        : [
            [144.6683, 100.799836, 70.265784],
            [177.944467, 127.392618, 159.954727],
            [141.66184, 116.745331, 153.739188],
          ]
    for (const [i, [x, y]] of [
      [15, 0],
      [6, 9],
      [117, 120],
    ].entries()) {
      const px = sample(x, y, [])
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(px[k] - expected[i][k]) <= (depth === 8 ? 1 : 1e-3))
    }
  }
})
test('reject non-finite PAT colors, unbounded coverage and invalid Photoshop words', () => {
  for (const [idx, v] of [
    [1, NaN],
    [1, Infinity],
    [3, -0.3],
    [3, 1.1],
  ]) {
    const data = new Float32Array(size)
    data[idx] = v
    assert.throws(() => makePattern(3, 2, data, 'Invalid'), /浮点/)
  }
  assert.throws(() => makePattern(3, 2, new Uint16Array(size).fill(65535), 'Invalid'), /16 位/)
})

test('quarter turns round in tile space before adding rotation padding', () => {
  const data = new Uint8Array(25 * 26 * 4)
  for (let y = 0; y < 26; y++)
    for (let x = 0; x < 25; x++)
      data.set(
        [(x * 39 + y * 91) % 256, (x * 9 + y * 53) % 256, ((x * 117) ^ (y * 113)) % 256, 255],
        (y * 25 + x) * 4,
      )
  const p = makePattern(25, 26, data, 'Grid').pattern
  const checks = [
    [180, 42, 685, 157, 18, 117],
    [270, 1, 685, 150, 116, 192],
    [-90, 50, 686, 80, 131, 156],
    [360, 75, 740, 200, 205, 117],
  ]
  for (const [angle, x, y, ...expected] of checks) {
    const v = tiledPattern(p, 2.5, angle, 6, 694, 8)(x, y, [])
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(v[k] - expected[k]) <= 1)
  }
})

test('merged capture reads native HDR tiles across a tile boundary', () => {
  const d = create(521, 5, null, { depth: 32 })
  const data = new Float32Array(521 * 5 * 4)
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 521; x++)
      data.set([-0.235 + x / 3000, y * 0.000302, 2 + x / 300, 0.75], 4 * (y * 521 + x))
  attachData(d.layers[0].canvas, { width: 521, height: 5, data })
  edit(d, { op: 'pattern', action: 'define', selection: { x: 2, y: 1, width: 519, height: 3 } })
  const [entry] = documentPatterns(d)
  const out = entry.pattern.samples
  for (let y = 0; y < 3; y++)
    for (const x of [0, 13, 511, 512, 518]) {
      const i = 4 * ((y + 1) * 521 + x + 2),
        j = 4 * (y * 519 + x)
      for (let k = 0; k < 4; k++) assert.ok(Math.abs(data[i + k] - out[j + k]) < 1e-6)
    }
  assert.deepEqual(readPAT(writePAT([entry])).entries[0].pattern.samples, out)
})
test('merged 16-bit capture distinguishes two values with the same screen byte', () => {
  const d = create(2, 1, null, { depth: 16 })
  attachData(d.layers[0].canvas, {
    width: 2,
    height: 1,
    data: Uint16Array.of(26311, 30000, 371, 65535, 26321, 30003, 376, 65535),
  })
  edit(d, { op: 'pattern', action: 'define' })
  const p = d.patterns[0]
  assert.equal(p.data[0], p.data[4])
  assert.equal(p.samples[0], Math.round((26311 * 32768) / 65535))
  assert.equal(p.samples[4], Math.round((26321 * 32768) / 65535))
})
