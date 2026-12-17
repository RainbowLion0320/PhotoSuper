import { rgb } from './colors.js'
import { random15 } from './filter-lattice.js'

// Midpoint subdivision with periodic edges and half-way values rounded
// down. Clipping happens on both axes, with horizontal samples first.
function between(a, b, c, d) {
  const value = (19 * (b + c) - 3 * (a + d) + 15) >> 5
  return Math.max(0, Math.min(255, value))
}
function doubleGrid(src, w, h) {
  const stride = w * 2
  const expanded = new Uint8Array(stride * h * 2)
  for (let y = 0; y < h; y++) {
    const start = y * w,
      line = y * stride * 2
    for (let x = 0; x < w; x++) {
      const i = start + x,
        j = line + x * 2
      expanded[j] = src[i]
      expanded[j + 1] = between(
        src[start + ((x + w - 1) % w)],
        src[i],
        src[start + ((x + 1) % w)],
        src[start + ((x + 2) % w)],
      )
    }
  }
  for (let y = 0; y < h; y++) {
    const a = ((y + h - 1) % h) * stride * 2,
      b = y * stride * 2,
      c = ((y + 1) % h) * stride * 2,
      d = ((y + 2) % h) * stride * 2
    for (let x = 0; x < stride; x++)
      expanded[b + stride + x] = between(expanded[a + x], expanded[b + x], expanded[c + x], expanded[d + x])
  }
  return expanded
}

export function cloudField(w, h, seed) {
  const next = random15(seed)
  // On very narrow images some padded (off-canvas) cells extend past
  // the strip. Zero-fill the halo without consuming more random numbers.
  const strip = new Uint8Array(8192 + Math.max(64, w))
  for (let i = 0; i < 8192 + w; i++) strip[i] = next()
  // Use complete 128-pixel blocks even for a partial edge. The original
  // width determines where in the sequence the first row offset is read.
  let cols = Math.ceil(w / 128),
    rows = Math.ceil(h / 128)
  let data = new Uint8Array(cols * rows)
  for (let level = 1; level <= 7; level++) {
    for (let y = 0, i = 0; y < rows; y++) {
      const offset = next() & 8191
      for (let x = 0; x < cols; x++, i++) {
        data[i] = Math.min(255, data[i] + (strip[offset + x] >> level))
      }
    }
    data = doubleGrid(data, cols, rows)
    cols *= 2
    rows *= 2
  }
  return { data, stride: cols }
}

export function clouds(src, w, h, item, depth) {
  const { data, stride } = cloudField(w, h, item.filter.randomSeed)
  const out = src.slice()
  const difference = item.type === 'difference clouds'
  const fg = rgb(item.foregroundColor).map((v) => Math.round(255 * v))
  const bg = rgb(item.backgroundColor).map((v) => Math.round(255 * v))
  const lut = new Float32Array(256 * 3)
  for (let i = 0; i < 256; i++)
    for (let c = 0; c < 3; c++) {
      // Photoshop's 16-bit clouds path emits neutral RGB even when
      // the saved foreground and background are colored.
      const v = depth === 16 ? i : Math.round((fg[c] * i + bg[c] * (255 - i)) / 255)
      lut[3 * i + c] = depth === 16 ? Math.round((v * 32768) / 255) / 32768 : v / 255
    }
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      const k = 3 * data[y * stride + x]
      if (!difference) out[i + 3] = 1
      else if (!src[i + 3]) continue
      for (let c = 0; c < 3; c++) out[i + c] = difference ? Math.abs(src[i + c] - lut[k + c]) : lut[k + c]
    }
  return out
}
