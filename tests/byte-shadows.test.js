import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { shadowCards } from './byte-shadows.js'
import { saveDocument, openDocument, renderDocument } from '../core/document.js'
import { originalPlane } from '../core/channels.js'
import { scanPSD } from '../core/preserve.js'
import { compareCanvases } from '../core/difference.js'

test('a shadow on a translucent folder includes the shadows of its children', () => {
  const digest = createHash('sha256')
  let count = 0
  for (const [{ file }, doc] of shadowCards()) {
    const bytes = saveDocument(doc)
    const scan = scanPSD(bytes)
    digest.update(file)
    for (let k = 0; k < scan.channels; k++) digest.update(originalPlane(bytes, scan, k))
    const copy = openDocument(bytes)
    const canvas = renderDocument({ ...copy, recompose: true })
    assert.equal(compareCanvases(copy.composite, canvas).max, 0, file)
    count++
  }
  assert.equal(count, 100)
  // Independent Photoshop 27.4 saves, see check-byte-shadows.py.
  assert.equal(digest.digest('hex'), 'fcd4d0d8f13a48b4fd7fe8cf189cda2c694463af071165f310ab1ac29bd4f789')
})
