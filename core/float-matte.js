// The PSD composite stores translucent RGB against white. A decode with
// a clamp loses negative light, and even a signed inverse is ill conditioned
// near zero alpha. Trust the straight layer value only if projecting it
// onto white reproduces the exact stored float, including the exact alpha.
import { nativeData } from './precision.js'
import { compositePlanes, unpackRows, colorCount } from './merged.js'
import { renderTile } from './compositor.js'
import { view } from './resources.js'
import { pixelsToCanvas } from './field-pixels.js'

export function restoreFloatComposite(doc, scan, warn) {
  if (
    doc.depth !== 32 ||
    !scan?.hasMergedAlpha ||
    doc.compositeIncomplete ||
    doc.versionInfo?.hasRealMergedData === false
  )
    return
  const frame = nativeData(doc.composite)
  const n = colorCount(scan.mode)
  if (!frame || ![1, 3].includes(n)) return
  const { width, height, data } = frame
  let partial = false
  for (let j = 3; j < data.length; j += 4)
    if (data[j] > 0 && data[j] < 1) {
      partial = true
      break
    }
  if (!partial) return
  let planes
  try {
    planes = compositePlanes(doc.original, scan)
      .list.slice(0, n)
      .map((p) => view(unpackRows(p, width * 4, height, scan.psb)))
  } catch (e) {
    warn('无法核对 32 位合成图的白色衬底 · ' + e.message)
    return
  }
  let canRender = !doc.flattened && !doc.missingLayers
  let refresh = false
  for (let y = 0; y < height; y += 256)
    for (let x = 0; x < width; x += 256) {
      const w = Math.min(256, width - x),
        h = Math.min(256, height - y)
      let layer
      for (let r = 0, q = 0; r < h; r++)
        for (let u = 0, p = ((y + r) * width + x) * 4; u < w; u++, q += 4, p += 4) {
          const a = data[p + 3]
          if (!(a > 0 && a < 1)) continue
          if (!layer && canRender) {
            try {
              layer = renderTile(doc, { x, y, w, h }, doc.layers, null, true)
            } catch {
              canRender = false
            }
          }
          for (let c = 0; c < n; c++) {
            const stored = planes[c].getFloat32(p)
            const v = layer?.[q + c]
            const next =
              Number.isFinite(v) && layer[q + 3] === a && Math.fround(v * a + 1 - a) === stored
                ? v
                : Math.fround(1 + (stored - 1) / a)
            if (!Number.isFinite(next)) continue
            if (next !== data[p + c] && Math.max(next, data[p + c]) > 0) refresh = true
            data[p + c] = next
            if (n === 1) data[p + 1] = data[p + 2] = next
          }
        }
    }
  if (refresh) {
    doc.composite = pixelsToCanvas(frame)
    if (doc.flattened) doc.layers[0].canvas = doc.composite
  }
}
