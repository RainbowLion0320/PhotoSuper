import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { ramps, fillRamps, splitRamps, styledRamps, translucentRamps, makeRamp, inkRamps, inkPair } from './byte-blend.js'
import { originalPlane } from '../core/channels.js'
import { scanPSD } from '../core/preserve.js'
import { renderDocument, saveDocument, openDocument } from '../core/document.js'
import { blendIf } from '../core/blend.js'

function checksum(files) {
  const digest = createHash('sha256')
  for (const file of files) {
    const d = openDocument(saveDocument(makeRamp(file)))
    const c = renderDocument({ ...d, recompose: true })
    const rgb = c.getContext('2d').getImageData(0, 0, 256, 256).data
    const out = Buffer.alloc(3 * 65536)
    for (let i = 0; i < 65536; i++) {
      for (let k = 0; k < 3; k++) out[k * 65536 + i] = rgb[4 * i + k]
    }
    digest.update(file).update(out)
  }
  return digest.digest('hex')
}
test('RGB byte ramps reproduce Photoshop 27.4 channel planes after saving and recomposing', () => {
  // References obtained from the native saves with tests/check-byte-blend.py.
  assert.equal(checksum(ramps), '8e124cdca458da51efdb538897a16e2a0871d8a802cae33c43704352ee3b3b38')
  assert.equal(checksum(fillRamps), '1ff8d2cb6e4ad644cd6ef5665341f6e120b6966c8b6128079b0c224f6d9c822d')
  assert.equal(checksum(splitRamps), 'e686b5a056e1605b5ebb34368cc92e0f7981a2dfd572c289ae434b0c9c301464')
  assert.equal(checksum(styledRamps), 'bfb65161b0d1603739bf01d4e1971053330f1fad3eaf05e1c4bb4ed421c180c5')
})

test('RGB Fill, transparency and Blend If reproduce every native white-matted and alpha byte', () => {
  const digest = createHash('sha256')
  for (const file of translucentRamps) {
    const bytes = saveDocument(makeRamp(file)), scan = scanPSD(bytes)
    digest.update(file)
    for (let j = 0; j < 4; j++) digest.update(originalPlane(bytes, scan, j))
  }
  assert.equal(digest.digest('hex'), 'c4b210320ff0baa94fad5bcc6351b2702e49efdf26307be37b479273b013c4a3')
})

test('CMYK lighter and darker comparisons include both device rounding steps', () => {
  const expected = [
    'fd2013aa679e6fd257dba02160b3c7aee96226f0c2fda84fe07caf626933792c',
    '12469269071c133d2ba5337b62b0337df5fdef728d87c10f424620f74940d5f5',
  ]
  for (const [i, file] of inkRamps.entries()) {
    const data = saveDocument(inkPair(file))
    const digest = createHash('sha256'), scan = scanPSD(data)
    for (let j = 0; j < 4; j++) digest.update(originalPlane(data, scan, j))
    assert.equal(digest.digest('hex'), expected[i])
  }
})

test('Blend If includes the split edge bin at byte precision only', () => {
  const range = { compositeGrayBlendSource: [10, 11, 177, 202] }
  const sample = (v, depth) => blendIf(range, false, false, depth)([v, v, v, 1], [0, 0, 0, 1], 0)
  assert.deepEqual([9, 10, 11, 177, 202, 203].map((x) => sample(x / 255, 8) * 255),
    [0, 127, 255, 255, 9, 0])
  assert.ok(Math.abs(sample(10.25 / 255, 16) - 0.25) < 1e-7)
})
