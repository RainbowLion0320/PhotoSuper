import { clamp01 } from './blend.js'
import { random15 } from './filter-lattice.js'

// Neutral-input breakpoints of the 129-level mezzotint tone curve. Measured
// on constant RGB planes, independently of the spatial pattern or seed.
// The two ends are not mirror images and black/white can both contain dots.
const stops = [
  4, 8, 12, 16, 19, 23, 26, 29, 32, 35, 38, 41, 44, 47, 49, 52, 54, 57, 59, 62, 64, 66, 68, 70, 73, 75, 77,
  79, 80, 82, 84, 86, 88, 89, 91, 93, 94, 96, 98, 99, 101, 102, 103, 105, 106, 108, 109, 110, 112, 113, 114,
  115, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135, 136,
  138, 139, 140, 141, 142, 144, 145, 146, 148, 149, 150, 152, 153, 154, 156, 157, 159, 160, 162, 164, 165,
  167, 169, 170, 172, 174, 176, 178, 180, 182, 184, 186, 188, 190, 192, 195, 197, 200, 202, 204, 207, 210,
  212, 215, 218, 221, 224, 227, 230, 234, 237, 240, 244, 248, 252, 255,
]
const tone = new Int8Array(256)
for (let i = 0, j = 0; i < 256; i++) {
  if (i === stops[j]) j++
  tone[i] = j - 64
}

// The coarse screen is a pair of six-sample passes. Rounding and clipping
// between passes is visible at high dot densities. Hold only three rows.
function coarseRow(a, b, c, line) {
  for (let x = 0; x < line.length; x++) {
    const s = a[x + 1] + b[x] + b[x + 1] + b[x + 2] + c[x] + c[x + 2]
    line[x] = Math.min(319, Math.max(64, (s + 2) >> 2))
  }
}

function pattern(type, w, strip, offsets) {
  const row = (y) => strip.subarray(offsets[y], offsets[y] + w + 4)
  if (type === 'coarse dots') {
    let first = new Uint16Array(w + 2),
      second = new Uint16Array(w + 2),
      last = new Uint16Array(w + 2)
    const prepare = (y, dst) => coarseRow(row(y), row(y + 1), row(y + 2), dst)
    prepare(0, second)
    prepare(1, last)
    return (y) => {
      const buf = first
      first = second
      second = last
      last = buf
      prepare(y + 2, last)
      return (x) =>
        (first[x] + first[x + 2] + second[x] + second[x + 1] + second[x + 2] + last[x + 1] - 1150) / 4
    }
  }
  if (type.endsWith('dots')) {
    const grainy = type === 'grainy dots'
    const weight = type === 'fine dots' ? 12 : 4
    const scale = weight + 4
    return (y) => {
      const a = row(y),
        b = row(y + 1),
        c = row(y + 2)
      if (grainy)
        return (x) => (a[x] + a[x + 1] + a[x + 2] + b[x] + b[x + 1] + b[x + 2] + c[x] + c[x + 1] - 1022) / 4
      return (x) => (a[x + 1] + b[x] + weight * b[x + 1] + b[x + 2] + c[x + 1]) / scale - 127.5
    }
  }
  // Smooth the continuous noise strip before taking each row's window.
  // Resetting the running average at column zero creates a visible seam.
  const divisor = type.startsWith('short') ? 8 : type.startsWith('medium') ? 16 : 32
  for (let j = 1; j < strip.length; j++)
    strip[j] = Math.round((strip[j] + strip[j - 1] * (divisor - 1)) / divisor)
  return (y) => {
    const a = row(y),
      b = row(y + 1)
    if (type.endsWith('lines')) return (x) => a[x] + a[x + 1] - 255
    if (type === 'short strokes') return (x) => a[x] + b[x] - 256
    return (x) => a[x] + a[x + 1] + b[x] + b[x + 1] - 510
  }
}

export function mezzotint(src, w, h, f) {
  const next = random15(f.randomSeed)
  const offsets = new Uint16Array(h + 8)
  for (let j = 0; j < offsets.length; j++) offsets[j] = next()
  const strip = new Uint8Array(32768 + w + 4)
  for (let j = 0; j < strip.length; j++) strip[j] = next()
  const getRow = pattern(f.type, w, strip, offsets)
  const out = src.slice()
  for (let y = 0, i = 0; y < h; y++) {
    const value = getRow(y)
    for (let x = 0; x < w; x++, i += 4) {
      const level = value(x)
      for (let c = i; c < i + 3; c++) out[c] = level + tone[Math.round(clamp01(src[c]) * 255)] >= 0 ? 1 : 0
    }
  }
  return out
}
