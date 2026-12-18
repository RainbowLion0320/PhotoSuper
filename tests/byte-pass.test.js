import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { passCards, isolatedCards } from './byte-pass.js'
import { saveDocument, openDocument, renderDocument } from '../core/document.js'
import { originalPlane } from '../core/channels.js'
import { scanPSD } from '../core/preserve.js'
import { compareCanvases } from '../core/difference.js'

function check(cards, expectedCount, expectedHash) {
  const digest = createHash('sha256')
  let count = 0
  for (const [{ file }, doc] of cards()) {
    const bytes = saveDocument(doc)
    const scan = scanPSD(bytes)
    digest.update(file)
    for (let k = 0; k < scan.channels; k++) digest.update(originalPlane(bytes, scan, k))
    const copy = openDocument(bytes)
    assert.equal(copy.layers[1].blendMode === 'pass through', cards === passCards)
    const canvas = renderDocument({ ...copy, recompose: true })
    assert.equal(compareCanvases(copy.composite, canvas).max, 0, file)
    count++
  }
  assert.equal(count, expectedCount)
  // Independent Photoshop 27.4 saves, see check-byte-pass.py.
  assert.equal(digest.digest('hex'), expectedHash)
}

test('pass-through Fill preserves sibling coverage for all 25 blend modes', () => {
  check(passCards, 150, 'cb098035289955ae5a328e328d3577939f37b2f6af43966182e19acee1559343')
})
test('an isolated group fades the finished composite separately from Fill and its mask', () => {
  check(isolatedCards, 260, '30f22b1d79a271663daa752f197f4568868957542a4d9e4cefce81b70ed9c1f8')
})
