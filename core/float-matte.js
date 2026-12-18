// The PSD composite stores translucent RGB against white. A decode with
// a clamp loses negative light, and even a signed inverse is ill conditioned
// near zero alpha. Trust the straight layer value only if projecting it
// onto white reproduces the exact stored float, including the exact alpha.
import { nativeData } from './precision.js'
import { compositePlanes, unpackRows, colorCount } from './merged.js'
import { renderTile } from './compositor.js'
import { view } from './resources.js'
import { pixelsToCanvas } from './field-pixels.js'
import { float2026 } from './render-version.js'

const f = Math.fround
function nativeWhite(v, a) {
  return f(1 - f(f(1 - v) * a))
}

export function floatProjection(doc) {
  if (doc.depth !== 32) return false
  // CS3 wrote straight float channels for opaque RGB shapes. Applying the
  // later white projection a second time loses low mantissa bits.
  if (doc.versionInfo?.readerName === 'Adobe Photoshop CS3') return false
  if (float2026(doc)) return true
  const top = doc.layers.findLast((l) => !l.hidden)
  if (top?.vectorFill && top.vectorMask?.paths?.length && doc.mode === 'RGB') return true
  return top?.vectorFill?.type === 'solid' && !top.vectorMask?.paths?.length &&
    (!!top.floatGradientPhase || top.vectorFill.noisePreSeed != null ||
      !top.vectorFill.dither && top.vectorFill.interpolationMethod === 'classic')
}

// Only touch the color planes in a new, uncompressed 32-bit image.
// The original resource blocks, spot channels and all layer samples go
// through the normal preservation path. Ignore an unknown writer layout.
export function writeFloatMatte(bytes, scan, pixels) {
  const view32 = view(bytes)
  const { width, height, composite, channels } = scan
  const size = width * height
  const colors = scan.mode === 3 ? 3 : scan.mode === 1 ? 1 : 0
  if (!colors || scan.depth !== 32 || (channels !== colors && channels !== colors + 1) ||
      view32.getUint16(composite) !== 0 || composite + 2 + size * channels * 4 !== bytes.length ||
      width !== pixels.width || height !== pixels.height || !(pixels.data instanceof Float32Array)) return
  const data = pixels.data
  for (let k = 0; k < colors; k++)
    for (let p = 0, offset = composite + 2 + k * size * 4; p < data.length; p += 4, offset += 4)
      view32.setFloat32(offset, nativeWhite(data[p + k], data[p + 3]))
}

// The native writer subtracts from white before and after applying alpha,
// while a direct planar writer may round just once. Require a bit-exact
// forward projection under one of those encodings, never an epsilon match.
export function matchesFloatMatte(v, a, stored) {
  return (a === 1 ? v : f(v * a + 1 - a)) === stored || nativeWhite(v, a) === stored
}

export function restoreFloatComposite(doc, scan, warn) {
  const opaque = floatProjection(doc) && !doc.flattened && !doc.missingLayers
  if (
    doc.depth !== 32 || !scan ||
    (!scan.hasMergedAlpha && !opaque) ||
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
  if (!partial && !opaque) return
  let planes
  try {
    if (partial) planes = compositePlanes(doc.original, scan)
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
          if (!(a > 0 && (a < 1 || (opaque && a === 1)))) continue
          if (!layer && canRender) {
            try {
              layer = renderTile(doc, { x, y, w, h }, doc.layers, null, true)
            } catch {
              canRender = false
            }
          }
          for (let c = 0; c < n; c++) {
            const stored = a === 1 ? data[p + c] : planes[c].getFloat32(p)
            const v = layer?.[q + c]
            const next =
              Number.isFinite(v) && layer[q + 3] === a && matchesFloatMatte(v, a, stored)
                ? v
                : a === 1 ? stored : f(1 + (stored - 1) / a)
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
