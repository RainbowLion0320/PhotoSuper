import '../cli/engine.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cellular, random15 } from '../core/filter-lattice.js'
import { recoverPointPhase } from '../core/filter-point-phase.js'

test('jumping ahead to a color plane matches the original legacy generator', () => {
  for (const seed of [0, 1, 4421, 2147483647]) {
    const step = random15(seed)
    for (let i = 0; i < 250000; i++) {
      const v = step()
      if ([0, 1, 2, 13, 191, 11457, 32987, 249999].includes(i)) assert.equal(random15(seed, i)(), v)
    }
  }
})

test('a masked legacy point pattern is recoverable without the hidden output', () => {
  const w = 128,
    h = 112,
    params = { cellSize: 3, randomSeed: 13579 }
  const item = { type: 'pointillize', filter: params, backgroundColor: { r: 112, g: 142, b: 91 } }
  const src = Float32Array.from({ length: 4 * w * h }, (_, i) =>
    i % 4 === 3 ? 1 : (51 + ((i * 71) % 153)) / 255,
  )
  const offset = 626,
    end = 7620
  const result = cellular(src, w, h, item, 8, true, { offset, end })
  const partial = result.slice()
  const mask = Float32Array.from({ length: w * h }, (_, i) => (i % w < 64 ? 1 : 0))
  for (let i = 0; i < w * h; i++) if (!mask[i]) partial.fill(0, i * 4, i * 4 + 4)
  const saved = partial.slice(),
    registration = recoverPointPhase(src, partial, w, h, params, mask)
  assert.ok(registration.anchors >= 12)
  assert.equal(registration.end, end)
  assert.deepEqual(cellular(src, w, h, item, 8, true, registration), result)
  assert.deepEqual(partial, saved)
  assert.equal(recoverPointPhase(src, result, w, h, { ...params, randomSeed: 13577 }), undefined)
  assert.equal(recoverPointPhase(src, result, w, h, params, mask.fill(0)), undefined)
  assert.equal(recoverPointPhase(src, cellular(src, w, h, item, 8), w, h, params), undefined)
  assert.equal(recoverPointPhase(src, src, w, h, params), undefined)
  assert.equal(recoverPointPhase(src, result, w, h, { ...params, cellSize: 128 }), undefined)
})
