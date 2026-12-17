import { test } from 'node:test'
import assert from 'node:assert/strict'
import { styleDocument, modifyWindow } from './region-style.js'
import { openDocument as open, flatten } from '../core/document.js'
import { maskCache } from '../core/shape-paint.js'
import { readChannel, boxFor } from '../core/planes.js'
import { readPlane } from '../core/channel-bytes.js'
import { renderPrecise } from '../core/compositor.js'
import { scanPSD } from '../core/preserve.js'
import { mergedBytes } from '../core/large-stack.js'

// Compare each affected channel against a fresh full-stack render. For
// unchanged pixels the original flattened channel is authoritative, even
// if re-rendering that region would round mask densities differently.
function reference(bytes) {
  const doc = open(bytes)
  const data = renderPrecise({ ...doc, recompose: true }).data
  const samples = mergedBytes(bytes, scanPSD(bytes)).map((p) =>
    readPlane(p, doc.depth, doc.width, doc.height),
  )
  const get = (i, k) => (doc.depth === 8 ? Math.round(data[4 * i + k] * 255) : data[4 * i + k])
  return { get, samples, doc }
}
function compare(bytes, b, label) {
  const before = reference(bytes),
    after = reference(b)
  let count = 0
  for (let i = 0; i < before.samples[0].length; i++)
    for (let k = 0; k < 3; k++) {
      const expected = before.get(i, k) === after.get(i, k) ? before.samples[k][i] : after.get(i, k)
      const actual = after.samples[k][i]
      if (expected !== actual)
        assert.fail(label + ' merged ' + i + ' channel ' + k + ' expected ' + expected + ' got ' + actual)
      if (before.samples[k][i] !== actual) count++
    }
  assert.ok(count > 0, label)
}
for (const name of ['vectorsoft', 'dual-fx', 'fxsoftgroup', 'board-fx', 'gradient-fx', 'vectorpattern']) {
  test('regional coverage agrees with full 8/16/32-bit render · ' + name, async () => {
    for (const depth of [8, 16, 32]) {
      const bytes = styleDocument(name, depth, depth === 16)
      const { b, result } = await modifyWindow(
        bytes,
        name.includes('dual') ? 'real' : 'user',
        name.includes('fx') && !name.includes('dual') ? 245 : 66,
        133,
      )
      assert.equal(result.changed, 120)
      if (name.includes('fx') || name.includes('soft')) assert.ok(result.mergedPixels > 120)
      if (name.includes('dual')) assert.ok(result.maskCachePixels > 120)
      compare(bytes, b, name + ' ' + depth)
      const scan = scanPSD(bytes),
        saved = scanPSD(b)
      for (const r of scan.records) {
        const next = saved.records[scan.records.indexOf(r)]
        assert.deepEqual(bytes.subarray(r.blend, r.end), b.subarray(next.blend, next.end))
        for (const [j, c] of r.channels.entries()) {
          if (r.name === 'Card' && c.id <= -2) continue
          const t = next.channels[j]
          assert.deepEqual(bytes.subarray(c.start, c.end), b.subarray(t.start, t.end))
        }
      }
    }
  })
}
test('a hidden dual mask retains its real mask, refreshes -2 and leaves the merged image intact', async () => {
  const bytes = styleDocument('dual-hidden', 8)
  await assert.rejects(modifyWindow(bytes, 'user'), /真实用户蒙版/)
  const { b, result } = await modifyWindow(bytes, 'real')
  assert.equal(result.mergedPixels, 0)
  assert.ok(result.maskCachePixels > 0)
  assert.deepEqual(mergedBytes(bytes, scanPSD(bytes)), mergedBytes(b, scanPSD(b)))
  const d = open(b),
    l = flatten(d.layers).find((l) => l.name === 'Card')
  assert.ok(l.realMask?.canvas)
  assert.equal(l.hidden, true)
  const box = boxFor(76, 68, 20, 18)
  const coverage = (m) => readChannel(m.canvas, m.left, m.top, box)
  assert.deepEqual(coverage(l.mask), coverage(maskCache(d, l, true)))
})
