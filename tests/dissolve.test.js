import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { dissolved } from '../core/blend.js'
import { compositeOver } from '../core/compositor.js'

test('dissolve is nested across opacity and has the low-coverage behavior of a threshold ramp', () => {
  const counts = [0, 0, 0, 0, 0, 0]
  const levels = [0, 1, 64, 128, 254, 255]
  const n = 512 * 1024
  for (let i = 0; i < n; i++) {
    let last = 0
    for (let j = 0; j < levels.length; j++) {
      const a = dissolved(i % 1024, i >> 10, levels[j] / 255)
      assert.ok(a === 1 || a === 0)
      assert.ok(a >= last)
      last = a
      counts[j] += a
    }
  }
  assert.equal(counts[0], 0)
  assert.equal(counts.at(-1), n)
  for (const [j, target] of [0, 2, 66, 130, 254, 255].entries())
    assert.ok(Math.abs((counts[j] / n) * 255 - target) < 0.7)
})
test('layer IDs, duplicate layers and tile boundaries do not reseed the grain', () => {
  function render(id, x, y, w, h, alpha, fill = 1) {
    const src = new Float32Array(w * h * 4).fill(1)
    const a = new Float32Array(src.length)
    compositeOver(a, src, { id, blendMode: 'dissolve', opacity: alpha, fillOpacity: fill }, { x, y, w, h })
    return a
  }
  const base = render(1, 0, 0, 786, 27, 0.5)
  const sub = render(731, 457, 13, 263, 7, 0.5)
  for (let y = 0; y < 7; y++) {
    const start = ((13 + y) * 786 + 457) * 4
    assert.deepEqual(base.subarray(start, start + 263 * 4), sub.subarray(y * 263 * 4, (y + 1) * 263 * 4))
  }
  compositeOver(
    base, new Float32Array(base.length).fill(1),
    { id: 7, blendMode: 'dissolve', opacity: 0.5 }, { x: 0, y: 0, w: 786, h: 27 },
  )
  assert.deepEqual(base, render(5, 0, 0, 786, 27, 0.5))
})

// Independent reference: Photoshop 27.4 PNG from 255 gray layers stacked
// in decreasing order, opacity and 8-bit gray both equal to the layer level.
const digest = (data) => createHash('sha256').update(data).digest('hex')
test('reconstruct every layer threshold on the two axes and in a rectangular field', () => {
  for (const [w, h, hash] of [
    [512, 256, 'cca0fd7e8f22ea960eb8bc580b856ae1f40726cd98fb399276cbaee41ede8b87'],
    [131072, 8, '2667a961c7de6d99090021e6c6a4be47f5f71a60d456c73cfd626e52355ff0d8'],
    [8, 28672, 'a60e8dc1133ffc8ebf94b3502768c91f6370bd2d1f3eceec1f21058eda10d3c4'],
  ]) {
    const pixels = new Uint8Array(w * h)
    for (let j = 0; j < pixels.length; j++) {
      let min = 1, max = 255
      while (min < max) {
        const mid = (min + max) >> 1
        if (dissolved(j % w, Math.floor(j / w), mid / 255)) max = mid
        else min = mid + 1
      }
      pixels[j] = min
    }
    assert.equal(digest(pixels), hash)
  }
})

test('opacity, fill and masked pixel alpha match independently recomposited host PSDs', () => {
  const box = { x: 0, y: 0, w: 1024, h: 256 }
  const count = box.w * box.h
  const src = new Float32Array(count * 4).fill(1)
  for (const [depth, opacity, fill, mask, ramp, hash] of [
    [8, 128, 128, 128, false, 'bcc5b99079000875d1c4af7734ad76cb566f0c3545ffdad9973c02c4596271cb'],
    [8, 255, 255, 128, false, '6588b41f3f0ee33d3de0ca6c655368e97c61b546cf9f1bcfa6daab5ab3b409ed'],
    [8, 255, 128, 255, false, 'aafc3260b353683bd8e3f5df2ee77039d1829a67581178bc2e5b1ada87eafcc9'],
    [8, 166, 255, 255, true, 'b1526bf3f0d50eeb05c8fdf4ed1fffd2731b993170680fa4cadae02a328da6a6'],
    [16, 222, 143, 255, true, '191fcf62c0ce2cb4b135727a63ad4794d155fd21c6f7c3c9f8957385cabbba2f'],
    [32, 255, 111, 255, true, '8a5157d3e5d18cf9f6d7e570f6d09f44437b4f2f561ffb3e4a07770d64f784fa'],
  ]) {
    const result = new Float32Array(src.length)
    if (ramp) {
      for (let j = 0; j < count; j++) {
        const alpha = (j % 65536) / 65535
        src[j * 4 + 3] = depth === 8 ? Math.round(255 * alpha) / 255 : alpha
      }
    }
    compositeOver(
      result, src, { blendMode: 'dissolve', opacity: opacity / 255, fillOpacity: fill / 255 },
      { ...box, depth }, mask < 255 ? new Float32Array(count).fill(mask / 255) : null,
    )
    assert.equal(digest(Uint8Array.from({ length: count }, (_, j) => result[j * 4 + 3])), hash)
  }
})
