// The saved random seed is part of the smart-filter result. A short random
// strip is shared by the channels. Each row selects a new starting point.
const prime = 2147483647
const step = (s) => (s * 16807) % prime

// Two signed 12-bit samples are drawn from each Park–Miller value.
// Three draws approximate a normal variate with variance 2 * 2048^2.
function pair(v) {
  return ((v << 28) >> 20) + (v >>> 23) + ((v << 16) >> 20)
}
function strip(width, seed, amount, gaussian) {
  const gain = gaussian ? Math.round(amount * (11585 / 8192)) : amount * 2 + 1
  const values = new Int32Array(4096 + width)
  let s = seed
  for (let i = 0; i < values.length; i++) {
    s = step(s)
    if (gaussian) {
      let v = pair(s)
      v += pair((s = step(s)))
      v += pair((s = step(s)))
      values[i] = Math.round((v * gain) / 4096)
    } else values[i] = Math.floor((((s >>> 19) - 2048) * gain) / 4096 + 1)
  }
  return values
}

export function grain(src, width, height, f, depth, gray) {
  const dst = src.slice()
  if (f.amount === 0) return dst
  const max = depth === 8 ? 255 : 32768
  const seed = ((f.randomSeed >>> 0) * 524288) % prime
  const values = strip(width, seed, Math.round(f.amount * max), f.distribution === 'gaussian')
  const mono = gray || f.monochromatic
  for (let channel = 0; channel < 3; channel++) {
    let state = (seed ^ 0x3acd7f73) + (mono ? 0 : channel * 0x880000)
    let prev = 0
    for (let y = 0, i = channel; y < height; y++) {
      let start
      // Offsets too close together cause visible diagonal repeats.
      for (let attempt = 0; attempt < 32; attempt++) {
        state = step(state)
        start = state >>> 19
        if (Math.abs(start - prev) >= 32) break
      }
      prev = start
      for (let x = 0; x < width; x++, i += 4) {
        const delta = values[start + x]
        if (depth === 32) dst[i] += delta / max
        else if (delta) dst[i] = (Math.round(src[i] * max) + delta) / max
      }
    }
  }
  return dst
}
