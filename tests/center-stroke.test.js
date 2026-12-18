import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { centerCases } from './center-stroke.js'
import { saveDocument, openDocument, renderDocument } from '../core/document.js'
import { originalPlane } from '../core/channels.js'
import { scanPSD } from '../core/preserve.js'
import { compareCanvases } from '../core/difference.js'

test('centered frames resolve both sides of the silhouette before applying shape alpha', () => {
  const digest = createHash('sha256')
  let count = 0
  for (const [{ file }, doc] of centerCases()) {
    const bytes = saveDocument(doc)
    const scan = scanPSD(bytes)
    digest.update(file)
    for (let k = 0; k < scan.channels; k++) digest.update(originalPlane(bytes, scan, k))
    const copy = openDocument(bytes)
    const canvas = renderDocument({ ...copy, recompose: true })
    assert.equal(compareCanvases(copy.composite, canvas).max, 0, file)
    count++
  }
  assert.equal(count, 54)
  // Independent Photoshop 27.4 saves, see check-center-stroke.py.
  assert.equal(digest.digest('hex'), 'f822555f682b1c45d08c4b58f3c4862395cef90f6c0e9466b613a187d885d2a7')
})
