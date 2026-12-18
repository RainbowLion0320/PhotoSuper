import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { largeCurves } from './vector-spans.js'
import { makeGeometry, filePathMask } from '../core/paths.js'
import { vectorCoverage } from '../core/vector-raster.js'

// Derived from the 18 editable Photoshop 27.4 returns read by
// check-vector-spans.py. Cross tile boundaries inside the deepest arcs.
test('long cubic paths and circles up to 4096 px reproduce every Photoshop alpha byte', () => {
  const hash = createHash('sha256')
  for (const [name, width, height, geometry] of largeCurves()) {
    const doc = { width, height }
    const paths = filePathMask(makeGeometry(doc, geometry).vectorMask, doc).paths
    hash.update(name + '.psd')
    for (let y = 0; y < height; y += 233) {
      const tile = vectorCoverage(paths, { x: 0, y, w: width, h: Math.min(233, height - y) })
      assert.ok(tile)
      const bytes = new Uint8Array(tile.length)
      for (let i = 0; i < tile.length; i++) bytes[i] = Math.round(tile[i] * 255)
      hash.update(bytes)
    }
  }
  assert.equal(hash.digest('hex'), 'c25b4c34838adc7143839788a5ad120174158b4ab006e625dcd2286a0796bfa2')
})
