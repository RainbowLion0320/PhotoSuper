import { rgb } from './colors.js'
import { clamp01 } from './blend.js'

// These legacy filters consume a continuous sequence of 15-bit values.
// Do not share state between layers, calls or preview sizes.
export function random15(seed, skip = 0) {
  let state = seed | 0
  // Jump to a plane in the same sequence without allocating three images.
  let m = 214013,
    b = 2531011
  while (skip > 0) {
    if (skip & 1) state = (Math.imul(m, state) + b) | 0
    b = Math.imul(m + 1, b)
    m = Math.imul(m, m)
    skip >>>= 1
  }
  return () => {
    state = (Math.imul(state, 214013) + 2531011) | 0
    return (state >>> 16) & 32767
  }
}

// Crystallize takes color from the nearest nontransparent pixel, even
// across wholly transparent patches. Use a separable Manhattan-distance
// transform and keep the original alpha. For ties prefer the vertical
// direction. No extra image buffer is needed for opaque inputs.
export function nearestVisible(src, w, h) {
  let i = 0
  while (i < w * h && src[i * 4 + 3]) i++
  if (i === w * h) return
  const map = new Int32Array(w * h)
  for (let y = 0, start = 0; y < h; y++, start += w) {
    let last = -1
    for (let j = start; j < start + w; j++) {
      if (src[j * 4 + 3]) last = j
      map[j] = last
    }
    last = -1
    for (let j = start + w - 1; j >= start; j--) {
      if (map[j] === j) last = j
      else if (last >= 0 && (map[j] < 0 || last - j < j - map[j])) map[j] = last
    }
  }
  function sweep(initial, step) {
    for (let y = initial; y >= 0 && y < h; y += step) {
      for (let x = 0, j = w * y; x < w; x++, j++) {
        const a = map[j]
        if (a === j) continue
        const b = map[j - w * step]
        if (b < 0) continue
        if (a < 0) {
          map[j] = b
          continue
        }
        const dx = Math.abs(x - (a % w)),
          ex = Math.abs(x - (b % w))
        const da = dx + Math.abs(y - Math.floor(a / w))
        const db = ex + Math.abs(y - Math.floor(b / w))
        if (db < da || (db === da && ex <= dx)) map[j] = b
      }
    }
  }
  sweep(1, 1)
  sweep(h - 2, -1)
  return map
}

export const siteSeparation = (n) => (n < 5 ? 1 : n < 20 ? 4 : 64)

// The last, possibly clipped, column is included even if the width is
// exactly divisible. Omitting it changes the seed used by the next row.
function cellRows(src, w, h, n, item, dots, phase) {
  const map = nearestVisible(src, w, h)
  const next = random15(item.filter.randomSeed, phase?.offset)
  const span = dots ? n : n - (n < 6 ? 0 : n < 10 ? 1 : n < 20 ? 2 : 4)
  const separation = siteSeparation(n)
  const cols = Math.floor(w / n) + 1
  const stride = (cols + 2) * 6
  // Pointillize consumes all positions before drawing color noise from
  // the same generator. Only three rows of colors are required at once.
  const sites = dots ? new Int32Array(2 * cols * Math.ceil(h / n)) : null
  // Some CS6 results use separate color planes with one extra lattice row.
  // Only opt into this layout after identifying it on the imported layer.
  const planes =
    phase &&
    [0, 1, 2].map((c) => random15(item.filter.randomSeed, phase.end + c * 4 * cols * (Math.ceil(h / n) + 1)))
  const colors = dots ? new Float32Array(3 + 18 * cols) : src
  if (dots) colors.set(rgb(item.backgroundColor))
  const points = new Int32Array(stride * 3).fill(-1)
  let position = 0
  function put(x, y, i) {
    const p = y * w + x
    if (dots) sites[position++] = p
    else {
      points[i] = x
      points[i + 1] = y
      points[i + 2] = 4 * (map ? Math.max(0, map[p]) : p)
    }
  }
  function generate(top) {
    for (let x = 0, i = stride * 2 + 6; x <= w; x += n, i += 6) {
      const ax = Math.min(x + (next() % span), w - 1)
      const ay = Math.min(top + (next() % span), h - 1)
      let bx,
        by,
        j = 0
      do {
        bx = Math.min(x + (next() % span), w - 1)
        by = Math.min(top + (next() % span), h - 1)
      } while (top + n <= h && (ax - bx) ** 2 + (ay - by) ** 2 < separation && ++j < 512)
      put(ax, ay, i)
      put(bx, by, i + 3)
    }
  }
  if (dots) {
    for (let y = 0; y < h; y += n) generate(y)
    position = 0
  }
  function row(top) {
    points.copyWithin(0, stride)
    if (top >= h) {
      points.fill(-1, 2 * stride)
      return
    }
    if (!dots) return generate(top)
    // The final two cells of a partial bottom row keep the original ink.
    const stop = sites.length - (h % n ? 4 : 0)
    for (let j = 0, i = 2 * stride + 6; j < 2 * cols; j++, i += 3, position++) {
      const p = sites[position],
        srcIndex = 4 * (map ? Math.max(0, map[p]) : p)
      const k = 3 + (position % (6 * cols)) * 3
      points[i] = p % w
      points[i + 1] = Math.floor(p / w)
      points[i + 2] = k
      for (let c = 0; c < 3; c++) {
        const draw = planes ? planes[c] : next
        const jitter = planes || position < stop ? ((draw() % 64) - (draw() % 64)) / 255 : 0
        colors[k + c] = clamp01(src[srcIndex + c] + jitter)
      }
    }
  }
  row(0)
  return { points, stride, row, colors }
}

export function cellular(src, w, h, item, depth, legacy = false, phase) {
  // CS6 composites truncate the two mixing steps. Modern versions round.
  const quantize = legacy ? Math.floor : Math.round
  const dots = item.type === 'pointillize'
  const n = Math.max(3, Math.min(300, Math.round(item.filter.cellSize)))
  const { points, stride, row, colors } = cellRows(src, w, h, n, item, dots, dots && phase)
  const out = src.slice()
  const outside = dots ? 8 * n : 65535
  const max = depth === 16 ? 32768 : depth === 32 ? 0 : 255
  // Quantize before selecting the nearest sites. At a tie, traversal order
  // matters because the third sample is mixed into an already rounded pair.
  const distance = new Uint16Array(8 * n * n + 1)
  for (let d = 0; d < distance.length; d++) distance[d] = Math.sqrt(d) * 16
  const mix = max
    ? (a, b, t) => quantize(((32 - t) * Math.round(a * max) + t * Math.round(b * max)) / 32) / max
    : (a, b, t) => a + (b - a) * (t / 32)
  for (let y = 0, i = 0; y < h; y++) {
    if (y % n === 0) row(y + n)
    for (let x = 0; x < w; x++, i += 4) {
      if (!src[i + 3]) continue
      let a = 0,
        b = 0,
        c = 0
      let da = outside,
        db = outside,
        dc = outside
      const pos = Math.floor(x / n) * 6
      for (let j = pos; j <= pos + stride * 2; j += stride) {
        for (let k = j; k < j + 18; k += 3) {
          if (points[k] < 0) continue
          const dx = x - points[k],
            dy = y - points[k + 1]
          const d = distance[dx * dx + dy * dy]
          if (d >= dc) continue
          const p = points[k + 2]
          if (d >= db) {
            dc = d
            c = p
          } else {
            dc = db
            c = b
            if (d >= da) {
              db = d
              b = p
            } else {
              db = da
              b = a
              da = d
              a = p
            }
          }
        }
      }
      const t = 16 + da - db,
        u = 16 + da - dc
      for (let j = 0; j < 3; j++) {
        let value = colors[a + j]
        if (t > 0) value = mix(value, colors[b + j], t)
        if (u > 0) value = mix(value, colors[c + j], u)
        out[i + j] = value
      }
    }
  }
  return out
}
