import helpers from 'ag-psd/dist/helpers.js'
import { check } from './surface.js'
import { straightData, capturedData } from './precision.js'
import { inflateBounded, undoPrediction, concatBytes, readPlane } from './channel-bytes.js'
import { unpackRows, encodePlane } from './merged.js'
import { view, be16 } from './resources.js'

function accessor(input, viewOnly = false) {
  const raw =
    (!viewOnly && straightData(input)) || capturedData(input) || (ArrayBuffer.isView(input.data) && input)
  if (raw)
    return {
      width: raw.width,
      height: raw.height,
      rows: (y, h) => raw.data.subarray(4 * y * raw.width, 4 * (y + h) * raw.width),
    }
  return {
    width: input.width,
    height: input.height,
    rows: (y, h) => input.getContext('2d').getImageData(0, y, input.width, h).data,
  }
}
function equal(a, b, i, j, scale) {
  for (let k = 0; k < 4; k++) {
    if (a[i + k] === b[j + k] * scale) continue
    if (
      a instanceof Float32Array &&
      Math.abs(a[i + k] - b[j + k]) <= Math.max(1e-12, Math.abs(a[i + k])) * 2e-7
    )
      continue
    return false
  }
  return true
}
// A post-edit pixel can have a different location in the layer buffer even
// without a transform (e.g. painting outside the original bounds). Only
// preserve overlapping samples whose displayed RGBA values are unchanged.
export function unchangedPixels(oldImage, newImage, dx = 0, dy = 0, composite = false) {
  if (!oldImage || !newImage) return null
  // Canvas paint operations start from the rounded display samples. Comparing
  // them with the original straight bytes would discard unchanged edge pixels.
  const useView =
    straightData(oldImage)?.data.BYTES_PER_ELEMENT === 1 && !straightData(newImage) && !!newImage.getContext
  const before = accessor(oldImage, useView),
    after = accessor(newImage)
  const width = after.width,
    height = after.height
  const x0 = Math.max(0, -dx),
    x1 = Math.min(width, before.width - dx)
  const y0 = Math.max(0, -dy),
    y1 = Math.min(height, before.height - dy)
  if (x0 >= x1 || y0 >= y1) return null
  const keep = new Uint8Array(width * height)
  const rows = Math.max(1, Math.floor(128000 / Math.max(width, before.width)))
  let count = 0
  for (let start = y0; start < y1; start += rows) {
    const n = Math.min(rows, y1 - start)
    const a = before.rows(start + dy, n),
      b = after.rows(start, n)
    const scale =
      a.BYTES_PER_ELEMENT === b.BYTES_PER_ELEMENT
        ? 1
        : a.BYTES_PER_ELEMENT === 1 && b.BYTES_PER_ELEMENT === 2
          ? 1 / 257
          : a.BYTES_PER_ELEMENT === 2 && b.BYTES_PER_ELEMENT === 1
            ? 257
            : NaN
    for (let y = 0; y < n; y++) {
      let i = 4 * (y * before.width + x0 + dx),
        j = 4 * (y * width + x0)
      for (let x = x0; x < x1; x++, i += 4, j += 4) {
        // Imported renderers can store different mattes under zero
        // coverage. Preserve that byte pattern only on the merged view.
        if ((composite && a[i + 3] === 0 && b[j + 3] === 0) || equal(a, b, i, j, scale)) {
          count++
          keep[(start + y) * width + x] = 1
        }
      }
    }
  }
  if (!count) return null
  return {
    keep,
    width,
    height,
    dx,
    dy,
    oldWidth: before.width,
    oldHeight: before.height,
    identical: count === width * height && width === before.width && height === before.height && !dx && !dy,
  }
}
export function patchSamples(before, after, map, depth) {
  if (!map) return after
  const { keep, width, height, dx, dy, oldWidth, oldHeight } = map
  const step = depth / 8
  check(
    before.length === oldWidth * oldHeight * step && after.length === width * height * step,
    '原稿通道长度与图层边界不匹配',
  )
  if (map.identical) return before
  const result = new Uint8Array(after)
  for (let y = 0, k = 0; y < height; y++) {
    let j = step * ((y + dy) * oldWidth + dx)
    for (let x = 0; x < width; x++, k++, j += step)
      if (keep[k]) {
        const n = k * step
        for (let b = 0; b < step; b++) result[n + b] = before[j + b]
      }
  }
  return result
}
export function layerBytes(bytes, c, width, height, depth, psb) {
  const rowBytes = Math.ceil((width * depth) / 8),
    size = height * rowBytes
  check(c.length >= 2 && size > 0 && size <= 600 * 1024 * 1024, '图层通道尺寸异常')
  const codec = view(bytes).getUint16(c.start)
  const data = bytes.subarray(c.start + 2, c.end)
  if (codec === 0) {
    check(data.length === size, '原始图层通道截断')
    return data
  }
  if (codec === 1) {
    const n = height * (psb ? 4 : 2)
    check(n <= data.length, '压缩通道行表截断')
    return unpackRows({ counts: data.subarray(0, n), payload: data.subarray(n) }, rowBytes, height, psb)
  }
  check(codec === 2 || codec === 3, '图层通道压缩方法未知')
  const a = inflateBounded(data, size)
  return codec === 3 ? undoPrediction(a, width, height, depth) : a
}
export function layerChannelData(raw, width, height, depth, psb) {
  if (depth === 8) {
    const { counts, payload } = encodePlane(raw, width, height, psb, 1)
    return concatBytes([be16(1), counts, payload])
  }
  return concatBytes([
    be16(3),
    helpers.writeDataZipWithPrediction(readPlane(raw, depth, width, height), width, height),
  ])
}
export function restoreLayerChannel(original, old, c, fresh, depth, patch) {
  const previous = old.channels.find((k) => k.id === c.id)
  if (!previous || previous.length <= 2 || !patch || c.length <= 2) return null
  if (patch.identical) return original.subarray(previous.start, previous.end)
  const source = layerBytes(original, previous, patch.oldWidth, patch.oldHeight, depth, old.psb)
  const next = layerBytes(fresh, c, patch.width, patch.height, depth, old.psb)
  return layerChannelData(patchSamples(source, next, patch, depth), patch.width, patch.height, depth, old.psb)
}
