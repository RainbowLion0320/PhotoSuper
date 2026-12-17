import { rgb } from './colors.js'

// Each line consumes exactly width + 2 samples, including the two
// off-canvas neighbors. The additive recurrence is modulo 2^17.
// These are the seed-zero phase and change per seed measured from
// synthesized neutral ramps. Keeping both lets any seed jump to row 0.
const phase = [
  97380, 3190, 114954, 54152, 30359, 32089, 119443, 106531, 101377, 109648, 82105, 24227, 66873, 97611, 6706,
  7915, 127521, 41314, 80931, 122957, 35356, 89063, 116795, 114175, 12440, 46064, 46711, 16422, 89931, 12894,
]
const increment = [
  46366, 96005, 98554, 118191, 51430, 1446, 46095, 97034, 86038, 12111, 17027, 128787, 112413, 94583, 92590,
  92147, 28670, 6261, 121489, 94755, 39761, 43689, 51656, 10758, 176, 46478, 52892, 70445, 105068, 70361,
]
const cos = Int16Array.from({ length: 256 }, (_, i) => -Math.trunc(Math.cos((Math.PI * i) / 128) * 256))
const radius = Int16Array.from({ length: 256 }, (_, i) =>
  Math.round(Math.sqrt(-2 * Math.log((i + 1) / 256)) * 256),
)
const clip = (n) => Math.max(0, Math.min(255, n))

function stream(seed) {
  const state = Int32Array.from(phase, (v, i) => (v + Math.imul(seed, increment[i])) & 131071)
  let j = 0
  return () => {
    const n = state[j]
    state[j] = (n + state[j < 3 ? j + 27 : j - 3]) & 131071
    if (++j === 30) j = 0
    return n
  }
}
function palette(item, depth) {
  const max = depth === 16 ? 32768 : 255
  const color = (c) => rgb(c).map((v) => Math.round((Math.round(255 * v) * max) / 255))
  const fg = color(item.foregroundColor),
    bg = color(item.backgroundColor)
  const lut = new Float32Array(256 * 3)
  for (let i = 0; i < 256; i++) {
    const t = Math.round((i * max) / 255) / max
    for (let c = 0; c < 3; c++) lut[3 * i + c] = Math.round(fg[c] + (bg[c] - fg[c]) * t) / max
  }
  return lut
}

export function fibers(src, w, h, item, depth, preserveAlpha) {
  const { variance, strength, randomSeed } = item.filter
  const rand = stream(randomSeed)
  const noise = () => {
    const q = rand()
    return Math.ceil((cos[q >> 9] * radius[(q >> 1) & 255] * variance) / 65536 - 0.375)
  }
  const lut = palette(item, depth)
  const row = new Uint8Array(w + 2)
  const start = (rand() * 255) / 65536
  let value = Math.floor(Math.min(start + 0.375, 510.625 - start))
  for (let x = 0; x <= w; x++) row[x] = value = clip(value + noise())
  // The initial row has one unused draw before its right neighbor.
  rand()
  row[w + 1] = clip(row[w] + noise())
  const out = new Float32Array(src.length)
  const weight = 2 * strength
  for (let y = 0, i = 0; y < h; y++) {
    row[0] = clip(row[1] + noise())
    for (let x = 1; x <= w; x++, i += 4) {
      // Left is from the current row. Center and right are still from the previous row.
      const average = Math.floor((weight * row[x] + row[x - 1] + row[x + 1] + strength) / (weight + 2))
      const k = 3 * (row[x] = clip(average + noise()))
      out[i] = lut[k]
      out[i + 1] = lut[k + 1]
      out[i + 2] = lut[k + 2]
      // CS6 retained the smart layer's silhouette. Current versions fill the canvas.
      out[i + 3] = preserveAlpha ? src[i + 3] : 1
    }
    row[w + 1] = clip(row[w] + noise())
  }
  return out
}
