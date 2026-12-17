// JPEG-compressed TIFF pages have an 8-bit lossy print image, but Adobe's
// layer channels are stored separately. Prefer the layer composite only
// when the decoded print page confirms it within conservative bounds.
import { eachComponentTile } from './compositor.js'
import { scanPSD } from './preserve.js'
import { view } from './resources.js'
import { maxTiff } from './tiff-ifd.js'

export function layerComposite(doc, bytes) {
  if (!doc.compatibility.editable || doc.flattened || doc.depth !== 8) return
  const s = scanPSD(bytes),
    n = s.channels,
    size = s.width * s.height
  const offset = s.composite + 2
  if (
    !s.records.length ||
    s.mode !== n ||
    ![1, 3, 4].includes(n) ||
    bytes.length !== offset + size * n ||
    view(bytes).getUint16(s.composite) !== 0
  )
    return
  // Never normalize or regenerate the layer/mask section or resources.
  const result = new Uint8Array(size * n)
  let alpha,
    worst = 0,
    total = 0,
    peak = 0
  eachComponentTile(
    { ...doc, recompose: true },
    (data, b) => {
      if (worst > 12 || peak > 80) return
      const blocks = new Int32Array(Math.ceil(b.w / 8) * Math.ceil(b.h / 8) * n)
      for (let y = 0, i = 0; y < b.h; y++) {
        let at = (b.y + y) * s.width + b.x
        for (let x = 0; x < b.w; x++, at++, i++) {
          const a = Math.max(0, Math.min(1, data[i * 4 + 3]))
          if (a < 1) {
            if (!alpha) alpha = new Uint8Array(size).fill(255)
            alpha[at] = Math.round(a * 255)
          }
          const block = n * ((y >> 3) * Math.ceil(b.w / 8) + (x >> 3))
          for (let c = 0; c < n; c++) {
            const v = c === 3 ? data.black[i] : data[4 * i + c]
            const sample = Math.round(255 * (1 - (1 - Math.min(1, Math.max(0, v))) * a))
            if (!Number.isFinite(sample)) throw Error('JPEG TIFF 合成出现无效样本')
            const j = at + c * size
            result[j] = sample
            const error = sample - bytes[offset + j]
            peak = Math.max(peak, Math.abs(error))
            total += Math.abs(error)
            blocks[block + c] += error
          }
        }
      }
      for (let y = 0, k = 0; y < b.h; y += 8)
        for (let x = 0; x < b.w; x += 8) {
          const area = Math.min(8, b.h - y) * Math.min(8, b.w - x)
          for (let c = 0; c < n; c++) worst = Math.max(worst, Math.abs(blocks[k++]) / area)
        }
    },
    true,
  )
  if (worst > 12 || peak > 80 || total > size * n * 3 || bytes.length + (alpha ? size : 0) > maxTiff) return
  const data = new Uint8Array(bytes.length + (alpha ? size : 0))
  data.set(bytes.subarray(0, offset))
  data.set(result, offset)
  if (alpha) {
    data.set(alpha, bytes.length)
    view(data).setUint16(12, n + 1)
    view(data).setInt16(s.recordStart, -s.records.length)
  }
  return data
}
