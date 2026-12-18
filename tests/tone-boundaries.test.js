import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { makeColorTransform } from '../core/tone.js'
import { editedAdjustment } from '../core/adjustment-edit.js'
import { specs, levelStops, exposureStops, customGray } from './tone-boundaries.js'

// Every input value in each ramp, independently read from a Photoshop
// return with psd-tools. check-tone-boundaries.py also checks the other
// two channels, seeded colors, adjustment layers and masks.
function row(sha, doc, op) {
  const adjustment = editedAdjustment(null, op, doc.mode)
  const apply = makeColorTransform(adjustment, doc)
  const count = doc.depth === 8 ? 256 : 32769
  const buf = Buffer.alloc(count * (doc.depth / 8))
  const result = []
  for (let j = 0; j < count; j++) {
    const input = doc.depth === 8 ? j / 255 : j / 32768
    apply(result, input, input, input)
    if (doc.depth === 8) buf[j] = Math.round(result[0] * 255)
    else buf.writeUInt16BE(Math.round(Math.fround(result[0]) * 65535), 2 * j)
  }
  sha.update(buf)
}

test('8-bit input and output ranges, lifted shadows and multipoint curves match all native knots', () => {
  const sha = createHash('sha256')
  for (let [file, ops] of specs()) {
    if (file.startsWith('halves') || file.startsWith('curves')) continue
    for (let op of ops) row(sha, { mode: 'RGB', depth: 8 }, op)
  }
  assert.equal(sha.digest('hex'), '1a7d28f0ff4c855c30dc6f16aad274e13a0f22738bcc3dd9429e8d2927fac404')
})
test('16-bit Levels matches all 32769 samples for each of 47 live adjustments', () => {
  const sha = createHash('sha256')
  for (let settings of levelStops) row(sha, { mode: 'RGB', depth: 16 }, { kind: 'levels', settings })
  assert.equal(sha.digest('hex'), '5d5940ae6fe6029c57a5c292094c744b783a0deec7b2fb4e4b62f5764b9a2b28')
})
test('Exposure matches untagged RGB and gray including the first interval above black', () => {
  const sha = createHash('sha256')
  for (let mode of ['RGB', 'Grayscale'])
    for (let depth of [8, 16])
      for (let settings of exposureStops) row(sha, { mode, depth }, { kind: 'exposure', settings })
  assert.equal(sha.digest('hex'), '350ae8006c3611cb6e3167f8c3284e174418dc0050f79d5ed37d5c7d9a988f57')
})
test('Exposure honors three embedded gray curves at both integer depths', () => {
  const sha = createHash('sha256')
  for (let density of [20, 15, 25]) {
    const profile = customGray(density)
    for (let depth of [8, 16])
      for (let settings of exposureStops)
        row(sha, { mode: 'Grayscale', depth, profile }, { kind: 'exposure', settings })
  }
  assert.equal(sha.digest('hex'), '4e64f59526a50cf93d6ffa9e20cb66406473b315f9ec4a60a9b33de299f09999')
})
