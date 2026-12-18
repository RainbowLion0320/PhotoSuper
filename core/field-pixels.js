import { nativeData, straightData, attachData, normalizedOutput, maskView, colorView } from './precision.js'
import { surface, dimensions } from './surface.js'
import { maxSample } from './channel-bytes.js'
import { sampleField } from './warp-map.js'
import { enclosingBounds, imageBounds } from './geometry-plan.js'
import { selectionWeight } from './selection-mask.js'

export function rawFrame(canvas, depth, mask = false) {
  const native = nativeData(canvas)
  if (native) return native
  const { width, height } = canvas
  const im = straightData(canvas) || canvas.getContext('2d').getImageData(0, 0, width, height)
  if (depth <= 8) return im
  const result = normalizedOutput(width, height, depth)
  const values = im.data
  if (depth === 16) {
    for (let i = 0; i < values.length; i++) result.data[i] = values[i] * 257
  } else {
    const table = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2)
    for (let i = 0; i < values.length; i++)
      result.data[i] = mask || i % 4 === 3 ? values[i] / 255 : table[values[i]]
  }
  return result
}
export function pixelsToCanvas(p, scalar = false) {
  if (scalar) return maskView(p)
  if (p.data.BYTES_PER_ELEMENT > 1) return attachData(colorView(p), p)
  const c = surface(p.width, p.height),
    g = c.getContext('2d')
  // Browsers can present a byte plane directly. putImageData copies the
  // pixels into the canvas, so there is no need for an intermediate plane.
  let im
  if (typeof ImageData === 'function' && p.data.buffer instanceof ArrayBuffer &&
      p.data.byteLength === 4 * p.width * p.height && p.data.BYTES_PER_ELEMENT === 1)
    im = new ImageData(new Uint8ClampedArray(p.data.buffer, p.data.byteOffset, p.data.byteLength), p.width, p.height)
  else {
    im = g.createImageData(p.width, p.height)
    im.data.set(p.data)
  }
  g.putImageData(im, 0, 0)
  for (let i = 3; i < p.data.length; i += 4) if (p.data[i] !== 255) return attachData(c, p)
  return c
}
export function mapPixels(image, width, height, depth, point, interpolation, edge) {
  dimensions(width, height)
  return pixelsToCanvas(sampleField(rawFrame(image.canvas, depth), width, height, point, interpolation, edge))
}
// Combine transformed selection pixels with their original layer without
// touching the unselected samples, including those outside the canvas.
export function pasteTransformed(layer, coverage, result, depth, copy = false) {
  const { left, top, right, bottom } = enclosingBounds([imageBounds(layer), imageBounds(result)])
  const width = right - left,
    height = bottom - top
  dimensions(width, height)
  const src = rawFrame(layer.canvas, depth)
  const dst = rawFrame(result.canvas, depth)
  const data = new src.data.constructor(4 * width * height)
  const max = maxSample(depth)
  const quant = (v) => (depth === 32 ? v : Math.round(v))
  for (let y = 0; y < src.height; y++) {
    const k = 4 * ((layer.top + y - top) * width + layer.left - left)
    data.set(src.data.subarray(y * src.width * 4, (y + 1) * src.width * 4), k)
    if (copy) continue
    for (let x = 0; x < src.width; x++) {
      const a = k + 4 * x + 3
      data[a] = quant(data[a] * (1 - selectionWeight(coverage, x + layer.left, y + layer.top) / 255))
    }
  }
  for (let y = 0, i = 0; y < dst.height; y++)
    for (
      let x = 0, k = 4 * ((y + result.top - top) * width + result.left - left);
      x < dst.width;
      x++, k += 4, i += 4
    ) {
      const a = dst.data[i + 3] / max
      if (a <= 0) continue
      const b = ((1 - a) * data[k + 3]) / max,
        t = a + b
      for (let c = 0; c < 3; c++) data[k + c] = quant((a * dst.data[i + c] + b * data[k + c]) / t)
      data[k + 3] = quant(t * max)
    }
  return { left, top, right, bottom, canvas: pixelsToCanvas({ data, width, height }) }
}
