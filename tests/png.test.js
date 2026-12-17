import test from 'node:test'
import assert from 'node:assert/strict'
import { initializeCanvas } from 'ag-psd'
import { createCanvas } from '@napi-rs/canvas'
import { deflate } from 'pako'
import crc32 from 'pako/lib/zlib/crc32.js'
import { applyOperation as act, createDocument, imageDocument, openDocument, saveDocument } from '../core/document.js'
import { pngCanvas } from '../core/png-input.js'
import { encodePng, decodePng } from '../core/png-pixels.js'
import { pngOutput } from '../core/png-output.js'
import { embedProfile, imageProfile } from '../core/color-export.js'
import { profileOf, sameProfile } from '../core/color-profile.js'
import { attachData, straightData } from '../core/precision.js'
import { verifySaved } from '../core/audit.js'

initializeCanvas(createCanvas)
function fixture(depth, gray = false) {
  const width = 137, height = 73
  const C = depth === 8 ? Uint8ClampedArray : Uint16Array
  const max = 2 ** depth - 1
  const data = new C(width * height * 4)
  let state = 9912
  for (let i = 0; i < data.length; i += 4) {
    for (let j = 0; j < 4; j++) data[i + j] = (state = state * 16807 % 2147483647) & max
    if (i < 12) data[i + 3] = i / 4
    if (gray) data[i + 1] = data[i + 2] = data[i]
  }
  return { width, height, data }
}
for (const depth of [8, 16]) for (const gray of [false, true]) {
  test('static PNG preserves ICC, hidden colors, transparent edges and a local paint · ' + depth + '/' + gray, () => {
    const frame = fixture(depth, gray)
    const profile = profileOf(gray ? 'sgray' : 'srgb')
    const raw = encodePng(frame, { gray, resolution: 300 })
    const bytes = embedProfile(raw, profile, frame.width, frame.height)
    const d = imageDocument(pngCanvas(bytes), 'Edge')
    assert.equal(d.mode, gray ? 'Grayscale' : 'RGB')
    assert.equal(d.depth, depth)
    assert.ok(Math.abs(d.resolution - 300) < 0.02)
    assert.ok(sameProfile(d.profile, profile))
    const first = saveDocument(d)
    const opened = verifySaved(d, first)
    assert.ok(sameProfile(opened.profile, profile))
    assert.deepEqual(straightData(opened.layers[0].canvas).data, frame.data)
    const original = pngOutput(opened, { colorSpace: 'document', depth }).bytes
    assert.ok(sameProfile(imageProfile(original), profile))
    assert.deepEqual(decodePng(original).data, frame.data)

    const { width, height } = d
    act(d, { op: 'fill', id: 1, color: '#ffffff', selection: { x: width - 1, y: height - 1, width: 1, height: 1 } })
    const saved = verifySaved(d, saveDocument(d))
    const copy = decodePng(pngOutput(saved, { depth, colorSpace: 'untagged' }).bytes)
    const expected = frame.data.slice()
    expected.fill(2 ** depth - 1, expected.length - 4)
    assert.deepEqual(copy.data, expected)
    assert.equal(copy.mode, d.mode)
    const small = pngOutput(d, { depth, width: 72, height: 37 })
    assert.equal(decodePng(small.bytes).data.length, 72 * 37 * 4)
    assert.ok(sameProfile(imageProfile(small.bytes), profileOf('srgb')))
  })
}
test('16-bit PNG compositing keeps samples below the display step and no export mutates the document', () => {
  const f = fixture(16)
  f.data.fill(0)
  f.data.set([1009, 301, 114, 65000, 1010, 302, 115, 65000])
  const d = imageDocument(pngCanvas(encodePng(f)))
  act(d, { op: 'rect', color: '#aabbee', x: 10, y: 0, width: 9, height: 5 })
  const result = decodePng(pngOutput(d, { depth: 16 }).bytes)
  assert.deepEqual(result.data.slice(0, 8), f.data.slice(0, 8))
  assert.deepEqual([...result.data.slice(40, 44)], [43690, 48059, 61166, 65535])
  assert.deepEqual(straightData(d.layers[0].canvas).data, f.data)
  const hdr = createDocument(8, 1, null, { depth: 32 })
  const data = new Float32Array(32)
  data.set([0.5, 0.25, 1.5, 0.5, 0.501, 0.251, -0.5, 0.25])
  attachData(hdr.layers[0].canvas, { width: 8, height: 1, data })
  const final = decodePng(pngOutput(hdr, { depth: 16 }).bytes)
  assert.equal(final.data[3], 32768)
  assert.equal(final.data[7], 16384)
  assert.equal(final.data[2], 65535)
  assert.equal(final.data[6], 0)
  assert.ok(final.data[0] < final.data[4])
  assert.equal(data[2], 1.5)
})

test('checks PNG CRC, inflated size, declared dimensions, filter and stream ending', () => {
  const original = encodePng(fixture(8))
  assert.throws(() => decodePng(original.slice(0, -1)), /不完整/)
  const changed = original.slice()
  changed[20] ^= 1
  assert.throws(() => decodePng(changed), /校验/)
  function chunk(name, data = new Uint8Array()) {
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length)
    out.write(name, 4)
    out.set(data, 8)
    out.writeUInt32BE(crc32(0, out, 4 + data.length, 4) >>> 0, out.length - 4)
    return out
  }
  const tiny = (scan, invalid) => {
    const header = Buffer.alloc(13)
    header.writeUInt32BE(invalid ? 16385 : 1)
    header.writeUInt32BE(1, 4)
    header[8] = 8
    header[9] = 6
    return Buffer.concat([original.subarray(0, 8), chunk('IHDR', header), chunk('IDAT', deflate(scan)), chunk('IEND')])
  }
  assert.throws(() => decodePng(tiny(new Uint8Array(6))), /超出/)
  assert.throws(() => decodePng(tiny(new Uint8Array(3))), /不完整/)
  assert.throws(() => decodePng(tiny(new Uint8Array(5), true)), /16384/)
  assert.throws(() => decodePng(tiny(Uint8Array.of(5, 1, 2, 3, 4))), /滤波/)
})
