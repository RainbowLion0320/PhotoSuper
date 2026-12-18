import helpers from 'ag-psd/dist/helpers.js'
import { surface } from './surface.js'
import { byteToPhotoshop } from './precision-word.js'

// Keep high precision samples outside history records. Identity follows a
// canvas through snapshots, and weak keys allow old buffers to be reclaimed.
const precision = new WeakMap()
// Background saves operate on an immutable copy. A second browser canvas
// premultiplication can round translucent edges differently. Retain the
// view bytes separately so they never acquire native-sample semantics.
const captured = new WeakMap()
export const capturedData = (canvas) => canvas && captured.get(canvas)
export function captureView(canvas, bytes) {
  captured.set(canvas, bytes)
}
// Canvas stores premultiplied bytes. Keep straight-alpha RGB for cached
// filter outputs, including 8-bit files with almost-transparent edges.
export const straightData = (canvas) => canvas && precision.get(canvas)
export function nativeData(canvas) {
  const data = straightData(canvas)
  return data?.data.BYTES_PER_ELEMENT > 1 ? data : undefined
}
// Project a stored color plane onto the same 0..255 scale as a
// freshly recomposited preview. Taking just the high byte darkens low
// values and brightens highlights on every open.
export function colorView(p) {
  if (!(p.data instanceof Uint16Array)) return helpers.imageDataToCanvas(p)
  const canvas = surface(p.width, p.height)
  const ctx = canvas.getContext('2d')
  const rows = Math.max(1, Math.floor(262144 / p.width))
  for (let y = 0; y < p.height; y += rows) {
    const image = ctx.createImageData(p.width, Math.min(rows, p.height - y))
    const offset = 4 * y * p.width
    for (let i = 0; i < image.data.length; i++) image.data[i] = p.data[offset + i] / 257
    ctx.putImageData(image, 0, y)
  }
  return canvas
}
export const encodeLinear = (v) => (v < 0 ? -((-v) ** (1 / 2.2)) : v ** (1 / 2.2))
export const decodeLinear = (v) => (v < 0 ? -((-v) ** 2.2) : v ** 2.2)
export function attachData(canvas, pixels) {
  precision.set(canvas, pixels)
  return canvas
}
// RGB channels in 32-bit Photoshop images are linear-light colors. A mask
// stores scalar coverage and must never pass through that transfer curve.
export function maskView(data, canvas = surface(data.width, data.height)) {
  const { width, height } = data,
    g = canvas.getContext('2d')
  const k = data.data instanceof Float32Array ? 255 : data.data instanceof Uint16Array ? 1 / 257 : 1
  const rows = Math.max(1, Math.floor(262144 / width))
  for (let y = 0; y < height; y += rows) {
    const h = Math.min(rows, height - y),
      image = g.createImageData(width, h)
    for (let i = 0, j = y * width * 4; i < image.data.length; i += 4, j += 4) {
      image.data[i] = image.data[i + 1] = image.data[i + 2] = data.data[j] * k
      image.data[i + 3] = 255
    }
    g.putImageData(image, 0, y)
  }
  return data.data.BYTES_PER_ELEMENT > 1 ? attachData(canvas, data) : canvas
}
export function maskData(canvas, depth) {
  const existing = nativeData(canvas)
  if (!canvas || depth <= 8 || existing) return existing
  const { width, height } = canvas
  const p = normalizedOutput(width, height, depth),
    g = canvas.getContext('2d')
  const rows = Math.max(1, Math.floor(262144 / width))
  const k = depth === 32 ? 1 / 255 : 257
  for (let y = 0; y < height; y += rows) {
    const h = Math.min(rows, height - y),
      a = g.getImageData(0, y, width, h).data
    for (let i = 0, j = y * width * 4; i < a.length; i += 4, j += 4) {
      p.data[j] = p.data[j + 1] = p.data[j + 2] = depth === 16 ? byteToPhotoshop[a[i]] : a[i] * k
      p.data[j + 3] = 255 * k
    }
  }
  return p
}
export function invertMaskData(source, target) {
  const p = nativeData(source)
  if (!p) return false
  const max = p.data instanceof Float32Array ? 1 : 65535
  const data = p.data.slice()
  for (let j = 0; j < data.length; j += 4) data[j] = data[j + 1] = data[j + 2] = max - p.data[j]
  maskView({ ...p, data }, target)
  return true
}
// Preserve translucent pixels before the canvas premultiplies each byte.
// Do not keep an additional full-size copy of opaque 8-bit photographs.
export function needsStraightAlpha(samples) {
  for (let i = 3; i < samples.length; i += 4) if (samples[i] !== 255) return true
  return false
}
export function hydratePhotoshopPixels(layer, scalar = false) {
  if (!layer) return
  if (layer.imageData) {
    const p = layer.imageData
    if (p.width > 0 && p.height > 0) {
      layer.canvas = scalar ? maskView(p) : colorView(p)
      if (
        p.data.BYTES_PER_ELEMENT > 1 ||
        layer.placedLayer?.filter ||
        (!scalar && needsStraightAlpha(p.data))
      )
        attachData(layer.canvas, p)
    }
    delete layer.imageData
  }
  for (const child of layer.children || []) hydratePhotoshopPixels(child)
  if (layer.mask) hydratePhotoshopPixels(layer.mask, true)
  if (layer.realMask) hydratePhotoshopPixels(layer.realMask, true)
}
export function samplePrecise(data, x, y, b, native = false) {
  const x0 = Math.max(x, b.x),
    y0 = Math.max(y, b.y),
    x1 = Math.min(x + data.width, b.x + b.w),
    y1 = Math.min(y + data.height, b.y + b.h)
  if (x0 >= x1 || y0 >= y1) return null
  const a = data.data,
    out = new Float32Array(b.w * b.h * 4),
    float = a instanceof Float32Array
  const max = float ? 1 : a instanceof Uint16Array ? 65535 : 255
  for (let j = y0; j < y1; j++) {
    let i = 4 * ((j - y) * data.width + x0 - x),
      k = 4 * ((j - b.y) * b.w + x0 - b.x)
    for (let col = x0; col < x1; col++, i += 4, k += 4) {
      out[k] = float && !native ? encodeLinear(a[i]) : a[i] / max
      out[k + 1] = float && !native ? encodeLinear(a[i + 1]) : a[i + 1] / max
      out[k + 2] = float && !native ? encodeLinear(a[i + 2]) : a[i + 2] / max
      out[k + 3] = a[i + 3] / max
    }
  }
  return out
}
export function quantizeTile(p, b, a, native = false) {
  const float = p.data instanceof Float32Array
  const scale = float ? 1 : 65535
  for (let y = 0, i = 0; y < b.h; y++) {
    let start = 4 * ((y + b.y) * p.width + b.x)
    for (let x = 0; x < b.w; x++)
      for (let c = 0; c < 4; c++, i++, start++) {
        const v = a[i]
        p.data[start] = float
          ? c === 3 || native
            ? v
            : decodeLinear(v)
          : Math.max(0, Math.min(scale, Math.round(v * scale)))
      }
  }
}
export function normalizedOutput(width, height, depth) {
  const array = depth === 16 ? Uint16Array : Float32Array
  return { width, height, data: new array(width * height * 4) }
}

export function grayCopy(src) {
  const c = surface(src.width, src.height)
  const p = src.getContext('2d').getImageData(0, 0, c.width, c.height)
  for (let i = 0; i < p.data.length; i += 4) {
    const gray = Math.round(0.299 * p.data[i] + 0.587 * p.data[i + 1] + 0.114 * p.data[i + 2])
    p.data[i] = p.data[i + 1] = p.data[i + 2] = gray
  }
  c.getContext('2d').putImageData(p, 0, 0)
  return c
}

// A raster edit works against a display canvas. Retain unchanged straight
// samples, including hidden RGB and translucent bytes in 8-bit imports.
export function retainNativeSamples(before, after, scalar = false) {
  const raw = straightData(before?.canvas)
  if (!raw || !after?.canvas || before.canvas === after.canvas || straightData(after.canvas)) return
  const dst = after.canvas,
    { width, height } = dst
  const oldView = before.canvas.getContext('2d'),
    newView = dst.getContext('2d')
  const float = raw.data instanceof Float32Array
  const bytes = raw.data.BYTES_PER_ELEMENT === 1
  const next = bytes
    ? { width, height, data: new Uint8ClampedArray(width * height * 4) }
    : normalizedOutput(width, height, float ? 32 : 16)
  const dx = (after.left || 0) - (before.left || 0),
    dy = (after.top || 0) - (before.top || 0)
  const rows = Math.max(1, Math.floor(262144 / width))
  for (let y = 0; y < height; y += rows) {
    const size = Math.min(rows, height - y)
    const now = newView.getImageData(0, y, width, size).data
    const x0 = Math.max(0, -dx),
      x1 = Math.min(width, raw.width - dx)
    const y0 = Math.max(y, -dy),
      y1 = Math.min(y + size, raw.height - dy)
    const prev = x0 < x1 && y0 < y1 ? oldView.getImageData(x0 + dx, y0 + dy, x1 - x0, y1 - y0).data : null
    // Compare whole RGBA tuples and keep the exact original bytes for
    // unchanged pixels. Copying packed words does not depend on byte order.
    if (bytes && (raw.data.byteOffset & 3)===0 && (now.byteOffset & 3)===0 &&
        (!prev || (prev.byteOffset & 3)===0) && Number.isInteger(dx) && Number.isInteger(dy)) {
      next.data.set(now, y * width * 4)
      if (prev) {
        const input = new Uint32Array(raw.data.buffer, raw.data.byteOffset, raw.data.length / 4)
        const current = new Uint32Array(now.buffer, now.byteOffset, now.length / 4)
        const previous = new Uint32Array(prev.buffer, prev.byteOffset, prev.length / 4)
        const result = new Uint32Array(next.data.buffer)
        for (let row = y0, v = 0; row < y1; row++) {
          let a = (row-y)*width + x0, b = (row+dy)*raw.width+x0+dx, c = row*width+x0
          for (let x=x0;x<x1;x++,a++,b++,c++,v++) if(current[a]===previous[v])result[c]=input[b]
        }
      }
      continue
    }
    for (let row = y, i = 0; row < y + size; row++)
      for (let x = 0; x < width; x++, i += 4) {
        const index = 4 * (row * width + x),
          source = 4 * ((row + dy) * raw.width + x + dx),
          view = 4 * ((row - y0) * (x1 - x0) + x - x0)
        const equal =
          prev &&
          x >= x0 &&
          x < x1 &&
          row >= y0 &&
          row < y1 &&
          now[i] === prev[view] &&
          now[i + 1] === prev[view + 1] &&
          now[i + 2] === prev[view + 2] &&
          now[i + 3] === prev[view + 3]
        for (let j = 0; j < 4; j++) {
          const v = now[i + j]
          next.data[index + j] = equal
            ? raw.data[source + j]
            : float
              ? scalar || j === 3
                ? v / 255
                : decodeLinear(v / 255)
              : bytes ? v : byteToPhotoshop[v]
        }
      }
  }
  attachData(dst, next)
}
