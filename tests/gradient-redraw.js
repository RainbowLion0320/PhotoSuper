import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { openDocument, saveDocument } from '../core/document.js'
import { renderTile } from '../core/compositor.js'
import { nativeData } from '../core/precision.js'

// Hash redrawn planar RGB in the same channel order and representation
// used by the independent psd-tools readers, including every repeated row.
export function redrawDigest(cards) {
  const digest = createHash('sha256')
  for (const [file, source] of cards) {
    const doc = openDocument(saveDocument(source))
    const { depth, width, height } = doc
    const size = width * height
    const stored = depth === 8
      ? doc.composite.getContext('2d').getImageData(0, 0, width, height).data
      : nativeData(doc.composite).data
    const paint = renderTile(doc, { x: 0, y: 0, w: width, h: height }, doc.layers, null, true)
    const bytes = Buffer.alloc(3 * size * (depth / 8))
    for (let i = 0; i < size; i++)
      for (let k = 0; k < 3; k++) {
        const offset = 4 * i + k
        const index = k * size + i
        const value = stored[offset]
        const color = paint[offset]
        if (depth === 32) {
          assert.equal(color, value, file)
          bytes.writeFloatBE(value, index * 4)
        } else if (depth === 16) {
          assert.equal(Math.round(color * 65535), value, file)
          bytes.writeUInt16BE(value, index * 2)
        } else {
          assert.equal(Math.round(color * 255), value, file)
          bytes[index] = value
        }
      }
    digest.update(file).update(bytes)
  }
  return digest.digest('hex')
}
