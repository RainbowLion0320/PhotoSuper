import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { knockoutCards } from './byte-knockout.js'
import { saveDocument, openDocument, renderDocument } from '../core/document.js'
import { renderTile } from '../core/compositor.js'
import { originalPlane } from '../core/channels.js'
import { scanPSD } from '../core/preserve.js'
import { compareCanvases } from '../core/difference.js'

test('knockout coverage, Fill, opacity and Blend If match independent Photoshop saves', () => {
  const digest = createHash('sha256')
  let count = 0
  for (const [name, doc] of knockoutCards()) {
    const bytes = saveDocument(doc)
    const scan = scanPSD(bytes)
    digest.update(name)
    for (let k = 0; k < scan.channels; k++) digest.update(originalPlane(bytes, scan, k))
    const copy = openDocument(bytes)
    assert.equal(copy.layers.at(-1).children.length, 2)
    const canvas = renderDocument({ ...copy, recompose: true })
    assert.equal(compareCanvases(copy.composite, canvas).max, 0, name)
    if (name.startsWith('offset-')) {
      // In this tile no source pixels intersect the upper cut.
      // When transparency is excluded the cut can still affect it.
      const tile = { x: 24, y: 96, w: 40, h: 22 }
      const a = renderTile(doc, tile, doc.layers, null, true)
      const b = canvas.getContext('2d').getImageData(tile.x, tile.y, tile.w, tile.h).data
      for (let i = 0; i < a.length; i++) {
        if (i % 4 === 3 || b[i - i % 4 + 3] === 255)
          assert.equal(Math.round(a[i] * 255), b[i], name + ' component ' + i)
      }
    }
    count++
  }
  assert.equal(count, 157)
  // Read independently with tests/check-byte-knockout.py.
  assert.equal(digest.digest('hex'), 'db3a5b08d11f153821ba74744c4ac47406cb9e5f6de4c3cba18e8c64463acff9')
})
