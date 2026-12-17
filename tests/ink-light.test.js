import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { inkLight } from '../core/ink-light.js'

// Small independent tables for the v2 LUT reader. The input is gray,
// controlled only by K, with a selectable media black. The reverse CLUT
// exposes the three PCS coordinates directly. No system ICC is required.
function synthetic(light, response = (x) => x) {
  const input = Buffer.alloc(52 + 16 + 16 * 6 + 12)
  input.write('mft2')
  input.set([4, 3, 2], 8)
  input.writeUInt16BE(2, 48)
  input.writeUInt16BE(2, 50)
  for (let i = 0; i < 4; i++) input.writeUInt16BE(65535, 54 + 4 * i)
  for (let i = 0; i < 16; i++) {
    const p = 68 + i * 6
    input.writeUInt16BE(i & 1 ? light : 65280, p)
    input.writeUInt16BE(32768, p + 2)
    input.writeUInt16BE(32768, p + 4)
  }
  for (let i = 0; i < 3; i++) input.writeUInt16BE(65535, 166 + 4 * i)
  const output = Buffer.alloc(48 + 768 + 32 + 1024)
  output.write('mft1')
  output.set([3, 4, 2], 8)
  for (let i = 0; i < 768; i++) output[48 + i] = i & 255
  for (let i = 0; i < 8; i++) {
    output.set([i & 4 ? 255 : 0, i & 2 ? 255 : 0, i & 1 ? 255 : 0, 255], 816 + 4 * i)
  }
  for (let i = 0; i < 1024; i++) output[848 + i] = i < 256 ? response(i) : i & 255
  const header = Buffer.alloc(168)
  const bytes = Buffer.concat([header, input, output])
  bytes.writeUInt32BE(bytes.length)
  bytes.writeUInt32BE(3, 128)
  for (const [i, k] of ['A2B1', 'B2A1', 'B2A0'].entries()) {
    const off = 132 + i * 12
    bytes.write(k, off)
    bytes.writeUInt32BE(168 + (i ? input.length : 0), off + 4)
    bytes.writeUInt32BE(i ? output.length : input.length, off + 8)
  }
  return {
    mode: 'CMYK',
    profile: { mode: 'CMYK', version: '2.4', pcs: 'Lab', canInput: true, canOutput: true, bytes },
  }
}

test('neutral PCS separates shadow coordinates with and without a media black', () => {
  for (const light of [0, 5219, 8800]) {
    const press = inkLight(synthetic(light))
    const paper = [0.96422, 1, 0.82521]
    const y = (l) => (l <= 0.08 ? (l * 2700) / 24389 : ((l + 0.16) / 1.16) ** 3)
    const black = y(Math.round((light * 32768) / 65280) / 32768)
    const swatchBlack = y(light / 65280)
    const mid = y((1 + light / 65280) * 0.5)
    for (const [decode, base] of [
      [press.decode, black],
      [press.decodeSwatch, swatchBlack],
    ]) {
      const o = decode(0, 0, 0, 0.5, [])
      for (let i = 0; i < 3; i++) assert.ok(Math.abs(o[i] / paper[i] - (mid - base) / (1 - base)) < 1e-12)
    }
    const zero = Math.round(black * 262144) / 262144
    const n = light ? 1024 : 1536
    const xyz = [0.011, 0.0125, 0.00956]
    const [x, y1, z] = xyz.map((v) => {
      const p = n * (zero + v * (1 - zero))
      const ratio = p % 1
      return (1 - ratio) * Math.cbrt(Math.floor(p) / n) + ratio * Math.cbrt(Math.ceil(p) / n)
    })
    const target = [1.16 * y1 - 0.16, 0.5 + ((x - y1) * 500) / 256, 0.5 + ((y1 - z) * 200) / 256, 1]
    const out = press.separateXYZ(...xyz.map((v, i) => v * paper[i]), [])
    for (let i = 0; i < 4; i++) assert.ok(Math.abs(1 - out[i] - target[i]) < 1e-11)
  }
})

test('relative press LUT preserves the slope near clipped output curve endpoints', () => {
  const process = inkLight(synthetic(0, (n) => Math.min(255, Math.max(0, 3 * (n - 40)))))
  for (const light of [39.8, 40, 40.3, 41, 60, 124, 124.7, 125, 125.2]) {
    const y = ((light / 2.55 + 16) / 116) ** 3
    const c = process.separateXYZ(y * 0.96422, y, y * 0.82521, [])[0]
    const expect = Math.min(255, Math.max(0, (light - 40) * 3))
    assert.ok(Math.abs(255 * (1 - c) - expect) < 0.055, 'L=' + light + ' C=' + 255 * (1 - c))
  }
})
