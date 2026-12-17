// Grow and Similar sample a set of colors instead of a single point.
import { workingColor, workingDistance, channelDistance } from './wand-distance.js'
import { sampleType } from './channel-bytes.js'

// Keep exact native tuples at zero tolerance. A per-channel min/max
// envelope would invent new colors and merge distinct black separations.
// A growable typed table only allocates for distinct colors. Float keys
// are hashed by their bits so that subnormal HDR samples remain distinct.
export function exactColors(source) {
  const Type = sampleType(source.depth)
  const size = source.mode === 'Grayscale' ? 1 : source.mode === 'CMYK' ? 4 : 3
  const floats = new Float32Array(4),
    bits = new Uint32Array(floats.buffer)
  let count = 0,
    used = new Uint8Array(32),
    values = new Type(32 * size)
  function hash(r, g, b, k) {
    if (source.depth === 32) {
      floats[0] = r || 0
      floats[1] = g || 0
      floats[2] = b || 0
      r = bits[0]
      g = bits[1]
      b = bits[2]
    }
    let h = Math.imul(r, 0x9e3779b1)
    if (size > 1) h ^= Math.imul(g, 0x85ebca6b) ^ Math.imul(b, 0xc2b2ae35)
    if (size === 4) h ^= Math.imul(k, 0x27d4eb2f)
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
    return h ^ (h >>> 15)
  }
  function slot(r, g, b, k) {
    const mask = used.length - 1
    let pos = hash(r, g, b, k) & mask
    while (used[pos]) {
      const p = pos * size
      if (
        values[p] === r &&
        (size === 1 || (values[p + 1] === g && values[p + 2] === b && (size < 4 || values[p + 3] === k)))
      )
        break
      pos = (pos + 1) & mask
    }
    return pos
  }
  function insert(r, g, b, k) {
    const pos = slot(r, g, b, k)
    if (used[pos]) return
    used[pos] = 1
    const p = pos * size
    values[p] = r
    if (size > 1) {
      values[p + 1] = g
      values[p + 2] = b
    }
    if (size === 4) values[p + 3] = k
    count++
    if (count * 4 <= used.length * 3) return
    const old = values,
      flags = used
    used = new Uint8Array(flags.length * 2)
    values = new Type(used.length * size)
    count = 0
    for (let j = 0, i = 0; j < flags.length; j++, i += size)
      if (flags[j]) insert(old[i], old[i + 1], old[i + 2], old[i + 3])
  }
  return { insert, has: (r, g, b, k) => used[slot(r, g, b, k)] !== 0 }
}

function nativeRange(source, tolerance) {
  const exact = tolerance === 0 && exactColors(source)
  const low = [Infinity, Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity, -Infinity]
  return {
    add(r, g, b, k) {
      if (exact) return exact.insert(r, g, b, k)
      low[0] = Math.min(low[0], r)
      high[0] = Math.max(high[0], r)
      low[1] = Math.min(low[1], g)
      high[1] = Math.max(high[1], g)
      low[2] = Math.min(low[2], b)
      high[2] = Math.max(high[2], b)
      low[3] = Math.min(low[3], k)
      high[3] = Math.max(high[3], k)
    },
    distance() {
      if (exact) return (r, g, b, k) => (exact.has(r, g, b, k) ? 0 : 127)
      return channelDistance(source, low, high, tolerance)
    },
  }
}
function workingRange(source, tolerance) {
  const project = workingColor(source)
  const hist = Array.from({ length: 6 }, () => new Uint32Array(source.depth === 32 ? 512 : 256))
  let count = 0
  return {
    add(r, g, b, k, alpha) {
      if (alpha < 128) return
      const value = project(r, g, b, k)
      for (let j = 0; j < 6; j++) hist[j][value[j]]++
      count++
    },
    distance() {
      if (!count) return () => 0
      // Trim the lowest and highest decile independently on each of
      // the working color and signed difference axes before tolerance.
      const discard = Math.floor(count / 10)
      const low = [],
        high = []
      for (const row of hist) {
        let a = 0,
          b = row.length - 1,
          n = discard,
          m = discard
        while (row[a] <= n) n -= row[a++]
        while (row[b] <= m) m -= row[b--]
        low.push(a)
        high.push(b)
      }
      return workingDistance(project, low, high, tolerance, source.depth === 32)
    },
  }
}

export function rangeDistance(source, selection, seed, tolerance, raw, alphaValue) {
  const range = raw ? nativeRange(source, tolerance) : workingRange(source, tolerance)
  let visible = false
  source.each(selection, (i, r, g, b, k, a) => {
    if (!seed[i]) return
    const alpha = alphaValue(a)
    if (alpha <= 0) return
    visible = true
    if (raw ? seed[i] >= 128 : seed[i] * alpha >= 255 * 127.5) range.add(r, g, b, k, alpha)
  })
  return visible ? range.distance() : null
}
