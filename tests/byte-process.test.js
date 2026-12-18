import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { processLayers } from './byte-process.js'
import { saveDocument, openDocument, applyOperation } from '../core/document.js'
import { originalPlane } from '../core/channels.js'
import { scanPSD } from '../core/preserve.js'

test('Lab and CMYK round overlapping colors at each layer, on paper and on transparency', () => {
  const digest = createHash('sha256')
  let count = 0
  for (const [{ file }, doc] of processLayers()) {
    const bytes = saveDocument(doc)
    const scan = scanPSD(bytes)
    digest.update(file)
    for (let k = 0; k < scan.channels; k++) digest.update(originalPlane(bytes, scan, k))
    const copy = openDocument(bytes)
    applyOperation(copy, { op: 'rebuildComposite' })
    const rebuilt = saveDocument(copy)
    const after = scanPSD(rebuilt)
    assert.equal(after.channels, scan.channels)
    for (let k = 0; k < scan.channels; k++)
      assert.deepEqual(originalPlane(rebuilt, after, k), originalPlane(bytes, scan, k), file)
    count++
  }
  assert.equal(count, 22)
  // Independent Photoshop 27.4 saves, see check-byte-process.py.
  assert.equal(digest.digest('hex'), '8a31682eac629f64e7d79f3f4616c52c018a533fbc1380c8b602cddd3da3e42e')
})
