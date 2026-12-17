import test from 'node:test'
import assert from 'node:assert/strict'
import { initializeCanvas } from 'ag-psd'
import { createCanvas } from '@napi-rs/canvas'
import { sample16 } from './handoff-fixture.js'
import { photoshopWord, byteToPhotoshop, workingLevel16 } from '../core/precision-word.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { createDocument, saveDocument, openDocument, applyOperation } from '../core/document.js'
import { scanPSD, channelSize } from '../core/preserve.js'
import { originalPlane } from '../core/channels.js'
import { layerBytes } from '../core/pixel-preservation.js'
import { readPlane } from '../core/channel-bytes.js'
import { verifySaved } from '../core/audit.js'
import { validate } from '../cli/schema.js'

initializeCanvas(createCanvas)
const expected = (x) => Math.round((Math.round((x * 32768) / 65535) * 65535) / 32768)
test('the complete 16-bit domain maps to 32769 reversible working levels', () => {
  const words = new Set()
  for (let i = 0; i <= 65535; i++) {
    const v = photoshopWord(i)
    assert.equal(v, expected(i))
    const working = Math.round((i * 32768) / 65535)
    assert.equal(workingLevel16(Math.fround(i / 65535)), working)
    assert.equal(workingLevel16(working / 32768), working)
    assert.equal(photoshopWord(v), v)
    assert.ok(Math.abs(i - v) <= 1)
    words.add(v)
    if (i % 257 === 0) {
      assert.equal(byteToPhotoshop[i / 257], v)
      assert.equal(Math.round(v / 257), i / 257)
    }
  }
  assert.equal(words.size, 32769)
})
function samples(bytes, s, r, c) {
  const [w, h] = channelSize(bytes, r, c.id)
  return readPlane(layerBytes(bytes, c, w, h, 16, s.psb), 16, w, h)
}
test('PSD/PSB delivery preserves metadata, pixels outside the copy, codecs for untouched planes and source bytes', () => {
  for (const psb of [false, true]) {
    const prior = Buffer.from(sample16(psb))
    const source = Buffer.concat([Buffer.alloc(17), prior, Buffer.alloc(33)]).subarray(17, prior.length + 17)
    const master = openDocument(source)
    const { bytes, stats } = photoshopCopy16(source)
    const s = scanPSD(source)
    const t = scanPSD(bytes)
    assert.equal(t.psb, psb)
    assert.deepEqual(t.globalKeys, s.globalKeys)
    assert.equal(t.channels, 5)
    assert.equal(t.records.length, s.records.length)
    assert.deepEqual(Buffer.from(bytes.subarray(0, t.layerMask)), prior.subarray(0, s.layerMask))
    const counts = { samples: 0, changedPlanes: 0, layerSamples: 0, mergedSamples: 0 }
    const check = (before, after, category) => {
      assert.deepEqual(after, before.map(expected))
      const n = before.filter((v, i) => v !== after[i]).length
      counts.samples += before.length
      counts[category] += n
      if (n) counts.changedPlanes++
      return n
    }
    for (const [i, r] of s.records.entries()) {
      const next = t.records[i]
      assert.equal(next.id, r.id)
      assert.deepEqual(next.channels.map((c) => c.id), r.channels.map((c) => c.id))
      for (const [j, c] of r.channels.entries()) {
        const other = next.channels[j]
        const n = check(samples(source, s, r, c), samples(bytes, t, next, other), 'layerSamples')
        if (c.id === -2) assert.ok(n > 0)
        if (!n) assert.deepEqual(Buffer.from(bytes.subarray(other.start, other.end)), prior.subarray(c.start, c.end))
      }
    }
    for (let i = 0; i < s.channels; i++) {
      const n = check(originalPlane(source, s, i), originalPlane(bytes, t, i), 'mergedSamples')
      if (i === 4) assert.ok(n > 0)
    }
    assert.deepEqual(stats, counts)
    assert.ok(stats.layerSamples && stats.mergedSamples)
    assert.deepEqual(prior, source)
    assert.deepEqual(Buffer.from(saveDocument(master)), prior)
    const round = verifySaved(master, bytes)
    assert.equal(round.plates[0].name, '洋红 印')
    assert.strictEqual(photoshopCopy16(bytes).bytes, bytes)
    applyOperation(master, { op: 'set', id: 2, name: '详情' })
    const renamed = saveDocument(master)
    const header = scanPSD(renamed)
    assert.deepEqual(Buffer.from(renamed.subarray(header.composite)), prior.subarray(s.composite))
  }
})
test('only explicit, supported delivery requests use the 16-bit option', () => {
  const input = { input: 'master.psb', ops: [], dryRun: true }
  assert.equal(validate('apply', input).photoshop16, undefined)
  assert.equal(validate('apply', { ...input, photoshop16: true }).photoshop16, true)
  assert.throws(() => validate('apply', { ...input, photoshop16: 'true' }))
  for (const depth of [8, 32]) {
    const d = createDocument(8, 6, '#83c7ea', { depth })
    const bytes = saveDocument(d)
    assert.throws(() => photoshopCopy16(bytes), /16 位/)
    if (depth === 32) {
      assert.equal(d.profile?.id, 'linear-srgb')
      assert.equal(openDocument(bytes).profile?.id, 'linear-srgb')
    }
  }
  const original = sample16(true)
  assert.throws(() => photoshopCopy16(original.subarray(0, original.length - 17)))
})
