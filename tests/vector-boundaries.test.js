import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { edgeCards } from './vector-boundaries.js'
import { scanPSD } from '../core/preserve.js'
import { compositePlanes, unpackRows } from '../core/merged.js'
import { applyOperation, openDocument, saveDocument } from '../core/document.js'

// Raw RGBA hashes from Photoshop 27.4, independently read by
// check-vector-boundaries.py after vector-boundaries.js and the JSX run.
const expected = {
  8: '3ae3de262ca3c01ffad1fa5d214f9383abcc4be4fb5bc7c5e3e40ec9143d5ce0',
  32: 'b9ca6a6a1ed14bc1a82083c254c231c34cea5b5ba7167389653bdac145c4ad02',
}

for (const depth of [8, 32]) {
  test(`${depth}-bit editable shapes crossing negative coordinates agree before and after uncached redraw`, () => {
    const first = createHash('sha256'), second = createHash('sha256')
    function update(hash, file, bytes) {
      hash.update(file)
      const scan = scanPSD(bytes)
      for (const plane of compositePlanes(bytes, scan).list)
        hash.update(unpackRows(plane, scan.width * depth / 8, scan.height, scan.psb))
    }
    for (const [file, source] of edgeCards([depth])) {
      const bytes = saveDocument(source)
      update(first, file, bytes)
      const doc = openDocument(bytes)
      assert.deepEqual(saveDocument(doc), bytes)
      assert.equal(doc.layers.filter(l => l.vectorMask).length, 16)
      for (const l of doc.layers.slice(1)) {
        l.canvas = undefined
        l.forceVector = true
      }
      applyOperation(doc, { op: 'rebuildComposite' })
      update(second, file, saveDocument(doc))
    }
    assert.equal(first.digest('hex'), expected[depth])
    assert.equal(second.digest('hex'), expected[depth])
  })
}
