import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { maskCards } from './byte-masks.js'
import { saveDocument, openDocument, renderDocument } from '../core/document.js'
import { originalPlane } from '../core/channels.js'
import { scanPSD } from '../core/preserve.js'
import { compareCanvases } from '../core/difference.js'

test('pixel mask, vector coverage and dissolve retain every native byte', () => {
  const digest = createHash('sha256')
  let count = 0
  for (const [{ file }, doc] of maskCards()) {
    const bytes = saveDocument(doc)
    const scan = scanPSD(bytes)
    digest.update(file)
    for (let k = 0; k < scan.channels; k++) digest.update(originalPlane(bytes, scan, k))
    const copy = openDocument(bytes)
    const canvas = renderDocument({ ...copy, recompose: true })
    assert.equal(compareCanvases(copy.composite, canvas).max, 0, file)
    count++
  }
  assert.equal(count, 96)
  // Independent Photoshop 27.4 saves, see check-byte-masks.py.
  assert.equal(digest.digest('hex'), '1bfce9b480c60a0da881902d67f805f64ab7a33c43dd673cb85d55803556663c')
})
