import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { wordCases } from './word-blend.js'
import { paperWord } from '../core/word-blend.js'
import { scanPSD } from '../core/preserve.js'
import { compositePlanes, unpackRows } from '../core/merged.js'
import { saveDocument, openDocument, applyOperation } from '../core/document.js'

// Digests of Photoshop 27.4 output. Regenerate the four series with
// word-blend.js, native redraw and check-word-blend.py.
const suites = {
  words: [160, 8847360, '8b6908f7af563d286ae05b67554530554a819b1f1d01c3dcf6716cb3c84c89c3'],
  limits: [156, 9797632, '9a34189c14eb800f986a946111413b9d698f2309129c54fcbfb2936cf7908deb'],
  plates: [94, 5898240, 'f498f4595ec2fd8b193bb9e6cbc3a853aa2ddd9cacd08499f523c408155e6096'],
  sliders: [4, 12288, 'dc70405558ac9cb7d6d4e43bc5b2cda5f0ec87d4e5e6651fd087c81ead41cb71'],
}

function fingerprint(hash, file, bytes) {
  const scan = scanPSD(bytes)
  const { width, height } = scan
  const { list } = compositePlanes(bytes, scan)
  assert.equal(scan.depth, 16)
  hash.update(file)
  for (const plane of list) hash.update(unpackRows(plane, width * 2, height, scan.psb))
  return width * height * list.length
}

for (const [series, [files, samples, reference]] of Object.entries(suites)) {
  test('16-bit Photoshop raw channels and transparency before and after reopen, ' + series, () => {
    const first = createHash('sha256'), second = createHash('sha256')
    let total = 0, count = 0
    for (const [{ file }, source] of wordCases(series)) {
      const bytes = saveDocument(source)
      total += fingerprint(first, file, bytes)
      count++
      const doc = openDocument(bytes)
      assert.deepEqual(saveDocument(doc), bytes)
      applyOperation(doc, { op: 'rebuildComposite' })
      fingerprint(second, file, saveDocument(doc))
    }
    assert.equal(count, files)
    assert.equal(total, samples)
    assert.equal(first.digest('hex'), reference)
    assert.equal(second.digest('hex'), reference)
  })
}

test('16-bit matte does not quantize a foreign writer’s noncanonical samples', () => {
  for (const [c, a] of [[237, 65534], [32768, 5], [49445, 18851], [33121, 32471]])
    assert.equal(paperWord(c, a), Math.round(65535 - (65535 - c) * a / 65535))
})
