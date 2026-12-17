import { clamp01 } from './blend.js'
import { workingLevel16 } from './precision-word.js'
import { workingLight, sample } from './working-light.js'

export function exposure(a, doc) {
  const factor = 2 ** (a.exposure ?? 0),
    offset = a.offset || 0,
    gamma = 1 / Math.max(0.01, Math.min(9.99, a.gamma ?? 1))
  let map
  if (factor === 1 && offset === 0 && gamma === 1) map = (v) => v
  else if (doc.depth === 32) {
    map = (x) => {
      const v = x * factor + offset
      return v < 0 ? -((-v) ** gamma) : v ** gamma
    }
  } else {
    const { decode, encode } = workingLight(doc)
    const max = doc.depth === 16 ? 32768 : 255
    const table = Float32Array.from({ length: max + 1 }, (_, i) => {
      const word = Math.round((i * 32768) / max)
      const light = sample(decode, word / 32768) * factor + offset
      return Math.round(32768 * sample(encode, clamp01(light) ** gamma)) / 32768
    })
    map =
      doc.depth === 16 ? (v) => table[workingLevel16(clamp01(v))] : (v) => table[Math.round(clamp01(v) * max)]
  }
  return (out, r, g, b) => {
    out[0] = map(r)
    out[1] = map(g)
    out[2] = map(b)
  }
}
