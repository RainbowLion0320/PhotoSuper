import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import '../cli/engine.js'
import { convertVersion } from '../core/psd-version.js'
import { saveDocument, createDocument, openDocument, flatten, applyOperation } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD, replaceGlobalBlocks } from '../core/preserve.js'
import { tagData } from '../core/descriptor-bytes.js'
import { be16, be32, signature, view } from '../core/resources.js'
import { concatBytes as join } from '../core/channel-bytes.js'
import { compositePlanes, unpackRows } from '../core/merged.js'
import { layerBytes } from '../core/pixel-preservation.js'

test('Saving to the other version keeps nested PSBs, descriptors and the working history intact', () => {
  for (const name of ['embedded.psd', 'path-type.psb', 'layers.psd']) {
    const source = readFileSync('validation/photoshop/cases/' + name)
    const d = openDocument(source),
      s = scanPSD(source),
      psb = !d.psb
    const copy = saveDocument(d, { psb })
    assert.equal(verifySaved(d, copy).psb, psb)
    assert.equal(d.psb, !psb)
    assert.ok(!d.dirty)
    assert.ok(source.equals(saveDocument(d)))
    const b = scanPSD(copy)
    for (const [i, k] of s.globalBlocks.entries()) {
      if (k.key === 'Lr16' || k.key === 'Lr32' || k.key === 'Layr') continue
      const m = b.globalBlocks[i]
      assert.ok(source.subarray(k.data, k.end).equals(copy.subarray(m.data, m.end)))
    }
    const id = flatten(d.layers).at(-1).id
    applyOperation(d, { op: 'set', id, name: '交换 🔁' })
    const checked = verifySaved(d, saveDocument(d, { psb }))
    assert.equal(flatten(checked.layers).at(-1).name, '交换 🔁')
    assert.equal(checked.psb, psb)
    assert.equal(scanPSD(saveDocument(d)).psb, !psb)
  }
})

test('All native depths keep masks, odd unknown records, row payloads and composite tails on a return trip', () => {
  for (const depth of [8, 16, 32]) {
    const d = createDocument(16, 17, '#12abb3', { depth })
    const id = applyOperation(d, { op: 'rect', x: 1, y: 1, width: 12, height: 11, color: '#590881' })
    applyOperation(d, { op: 'mask', id, x: 4, y: 3, width: 5, height: 7 })
    const extensions = new Map(
      ['T3st', 'lnk3', 'extn', 'artd', 'FELS'].map((k) => [
        k,
        tagData(k, signature('8BIM8B64foo'), { global: true }),
      ]),
    )
    const bytes = replaceGlobalBlocks(saveDocument(d), extensions)
    const source = Buffer.concat([Buffer.of(0), bytes, Buffer.of(22, 74, 128, 6)]).subarray(1)
    const converted = convertVersion(source, true),
      a = scanPSD(source),
      b = scanPSD(converted)
    assert.equal(a.depth, depth)
    assert.equal(b.depth, depth)
    for (const blk of b.globalBlocks.filter((k) => extensions.has(k.key))) {
      assert.equal(blk.large, blk.key !== 'T3st')
      assert.deepEqual(converted.subarray(blk.data, blk.end), signature('8BIM8B64foo'))
    }
    assert.ok(source.equals(convertVersion(converted, false)))
    assert.deepEqual([...compositePlanes(converted, b).trailing], [22, 74, 128, 6])
    assert.ok(b.records.some((r) => r.channels.some((c) => c.id === -2)))
    for (const [i, r] of a.records.entries()) {
      for (const [j, c] of r.channels.entries()) {
        if (c.id < 0 || c.length <= 2) continue
        const w = r.right - r.left,
          h = r.bottom - r.top
        const old = layerBytes(source, c, w, h, depth, false)
        const after = layerBytes(converted, b.records[i].channels[j], w, h, depth, true)
        assert.deepEqual([...old], [...after])
      }
    }
  }
})

function widePSB(width, rows, data) {
  return join([
    signature('8BPS'),
    be16(2),
    new Uint8Array(6),
    be16(1),
    be32(rows),
    be32(width),
    be16(32),
    be16(1),
    be32(0),
    be32(0),
    be32(0),
    be32(0),
    be16(1),
    data,
  ])
}

test('A PSB RLE row longer than 65535 bytes gets a lossless raw channel in PSD', () => {
  const n = 18000
  const payload = new Uint8Array(n * 4 + n / 32 + 1)
  let pos = 0
  for (let i = 0; i < n * 4; i += 128) {
    const len = Math.min(n * 4 - i, 128)
    payload[pos++] = len - 1
    for (let j = 0; j < len; j++) payload[pos++] = (i + j) & 255
  }
  const psb = widePSB(n, 1, join([be32(pos), payload.subarray(0, pos), be16(0x1234)]))
  const merged = compositePlanes(psb, scanPSD(psb))
  const result = convertVersion(psb, false)
  const got = compositePlanes(result, scanPSD(result))
  assert.equal(got.codec, 0)
  assert.deepEqual(got.list[0].payload, unpackRows(merged.list[0], n * 4, 1, true))
  assert.deepEqual(got.trailing, be16(0x1234))
  const c = scanPSD(psb).composite
  view(psb).setUint32(c + 2, 0x01000000)
  assert.throws(() => convertVersion(psb, false), /通道范围/)
  assert.throws(() => convertVersion(widePSB(30001, 1, be32(0)), false), /30000/)
})

test('Multiple native layer streams each have their own versioned records', () => {
  const first = saveDocument(createDocument(10, 11, '#441166'))
  const s = scanPSD(first)
  const layer = first.subarray(s.recordStart, s.recordEnd)
  const input = replaceGlobalBlocks(first, new Map([['Layr', tagData('Layr', layer, { global: true })]]))
  const converted = convertVersion(input, true)
  assert.equal(scanPSD(converted).ambiguous, true)
  assert.deepEqual(convertVersion(converted, false), input)
})

test('Copying through a PSB and back retains carried records on a second paste', () => {
  const src = openDocument(saveDocument(createDocument(20, 30, '#dc1916', { depth: 16 })))
  const t = openDocument(saveDocument(createDocument(20, 30, '#000000', { depth: 16, psb: true })))
  const f = createDocument(20, 30, null, { depth: 16 })
  for (const [a, b] of [
    [src, t],
    [t, f],
  ]) {
    const clip = {}
    const id = a.layers.at(-1).id
    applyOperation(a, { op: 'copy', id }, clip)
    applyOperation(b, { op: 'paste', mode: 'inPlace' }, clip)
    assert.equal(b.layers.at(-1).carried.record.psb, !!b.psb)
    verifySaved(b, saveDocument(b))
  }
})
