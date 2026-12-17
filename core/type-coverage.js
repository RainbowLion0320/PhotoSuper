import { parseHex } from './colors.js'
import { attachData } from './precision.js'
import { byteToPhotoshop } from './precision-word.js'
import { surface } from './surface.js'

// An uncolored stencil avoids the canvas renderer's foreground-dependent
// gamma correction. Sample on a bounded grid even for poster-size type.
function ramp(method, em) {
  const exponent = Math.max(0.83, Math.min(1.25, 0.65 + em * 0.017))
  return Uint8ClampedArray.from({ length: 256 }, (_, a) => {
    if (method === 'none') return a >= 147 ? 255 : 0
    if (method === 'sharp') return Math.round((a / 255) ** exponent * 15) * 17
    return a
  })
}
function downsample(g, pixels, scale, ink, method, lookup) {
  const { width, height, data } = pixels
  const source = g.getImageData(0, 0, width * scale, height * scale).data
  const stride = width * scale * 4
  const threshold = method === 'strong' ? 16 : method === 'crisp' ? 150 : 138
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const first = y * scale * stride + x * scale * 4
      let sum = 0,
        hits = 0,
        red = 0,
        green = 0,
        blue = 0,
        color = false
      for (let sy = 0; sy < scale; sy++) {
        let off = first + sy * stride
        for (let sx = 0; sx < scale; sx++, off += 4) {
          const a = source[off + 3]
          if (!a) continue
          sum += a
          if (a >= threshold) hits++
          if (!ink || source[off] !== source[off + 1] || source[off] !== source[off + 2]) {
            red += source[off] * a
            green += source[off + 1] * a
            blue += source[off + 2] * a
            color = true
          } else {
            red += ink.r * a
            green += ink.g * a
            blue += ink.b * a
          }
        }
      }
      if (!sum) continue
      const alpha =
        scale === 1
          ? lookup[sum]
          : method === 'strong'
            ? Math.min(255, hits * 16)
            : method === 'crisp'
              ? Math.round((hits * 15) / 16) * 17
              : Math.round((hits * 255) / 16)
      if (!alpha) continue
      data[i] = color ? red / sum : ink.r
      data[i + 1] = color ? green / sum : ink.g
      data[i + 2] = color ? blue / sum : ink.b
      data[i + 3] = alpha
    }
  }
}

// Canvas pixels are premultiplied. Saving a translucent edge via a
// canvas readback shifts the solid foreground color, especially at 1/16
// coverage. Capture straight RGB alongside the uncolored stencil.
function storeTile(pixels, tile, target, method) {
  const { width, height, data } = pixels
  const words = target.data.BYTES_PER_ELEMENT === 2
  for (let y = 0; y < height; y++) {
    const start = y * width * 4,
      out = ((tile.y + y) * target.width + tile.x) * 4
    if (!words) {
      target.data.set(data.subarray(start, start + width * 4), out)
      continue
    }
    for (let x = 0, i = start, j = out; x < width; x++, i += 4, j += 4) {
      if (!data[i + 3]) continue
      for (let c = 0; c < 3; c++) target.data[j + c] = byteToPhotoshop[data[i + c]]
      // Use the actual 4x4 mask value. The 8-bit view is only a
      // display of that coverage, not a source for a 16-bit alpha word.
      target.data[j + 3] =
        method === 'smooth'
          ? Math.round((Math.round((data[i + 3] * 16) / 255) * 65535) / 16)
          : byteToPhotoshop[data[i + 3]]
    }
  }
}

export function paintType(canvas, words, type, draw, depth) {
  if (!words.length) return
  const method = type.antiAlias || 'smooth'
  const { width, height } = canvas,
    output = canvas.getContext('2d')
  const target =
    depth === 8 || depth === 16
      ? {
          width,
          height,
          data: depth === 8 ? new Uint8ClampedArray(width * height * 4) : new Uint16Array(width * height * 4),
        }
      : null
  const first = words[0].style.ink
  const ink = words.every(({ style }) => style.ink === first && !style.strokeFlag) ? parseHex(first) : null
  const scale = ['crisp', 'smooth', 'strong'].includes(method) ? 4 : 1
  const w = Math.min(width, 768),
    h = Math.min(height, 256)
  const scratch = surface(w * scale, h * scale)
  const g = scratch.getContext('2d', { willReadFrequently: true })
  const lookup = ramp(method, words[0].style.em)
  for (let y = 0; y < height; y += h) {
    for (let x = 0; x < width; x += w) {
      const tile = { x, y, w: Math.min(w, width - x), h: Math.min(h, height - y) }
      g.clearRect(0, 0, scratch.width, scratch.height)
      g.save()
      g.scale(scale, scale)
      g.translate(-x, -y)
      draw(g, tile, !!ink)
      g.restore()
      const rgba = output.createImageData(tile.w, tile.h)
      downsample(g, rgba, scale, ink, method, lookup)
      if (target) storeTile(rgba, tile, target, method)
      output.putImageData(rgba, x, y)
    }
  }
  if (target) attachData(canvas, target)
}
