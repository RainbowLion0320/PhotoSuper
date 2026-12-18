import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { effectEdges } from './effect-edges.js'
import { saveDocument, openDocument, renderDocument } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { compareCanvases } from '../core/difference.js'

function layers(bytes) {
  return scanPSD(bytes).records.map((r) => [
    bytes.subarray(r.start, r.end), bytes.subarray(r.dataStart, r.dataEnd),
  ])
}

test('editable edge effects retain original records and the independently checked RGB planes', () => {
  const digest = createHash('sha256')
  const seen = new Set()
  for (const [file, doc] of effectEdges()) {
    const bytes = saveDocument(doc)
    if (doc.original) assert.deepEqual(layers(bytes), layers(doc.original), file)
    assert.equal(bytes[5], file.endsWith('.psb') ? 2 : 1)
    const reopened = openDocument(bytes)
    const c = renderDocument({ ...reopened, recompose: true })
    const metrics = compareCanvases(reopened.composite, c)
    assert.ok(metrics.max <= 1, file + ' ' + metrics.max)
    const data = reopened.composite.getContext('2d').getImageData(0, 0, doc.width, doc.height).data
    const size = data.length / 4
    const planes = Buffer.alloc(3 * size)
    for (let i = 0; i < size; i++)
      for (let k = 0; k < 3; k++) planes[k * size + i] = data[4 * i + k]
    digest.update(file).update(planes)
    seen.add(file)
  }
  assert.equal(seen.size, 84)
  // tests/check-effect-edges.py also compares each plane with Photoshop
  // 27.4 after toggling visibility, over 9,599,016 channel values.
  assert.equal(digest.digest('hex'), 'f2cb824f5545dadbec81eb8d68b1aa9948fddf504968c4c108300c55b87d44c4')
})
