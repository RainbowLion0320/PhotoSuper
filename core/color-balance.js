// Color Balance. Endpoints and the cubic shadow join adapted from
// PhotoCraft (MIT, THIRD_PARTY_NOTICES.txt). Integer tables, extrapolation
// and Lab transitions calibrated with isolated Photoshop adjustment layers.
import { clamp01 } from './blend.js'
import { workingLevel16 } from './precision-word.js'

const fields = ['cyanRed', 'magentaGreen', 'yellowBlue']
const identity = (x) => x
const amount = (band, key) => Math.round(Math.max(-100, Math.min(100, band?.[key] || 0)))
function band(o) {
  const values = fields.map((k) => amount(o, k))
  return { values, lo: Math.min(...values), hi: Math.max(...values) }
}

// Table inputs are 8 or 12 bit. Outputs use byte or 15+1 bit working levels.
// Quantize the join in BOTH spaces before joining the two tangents.
function powerCurve(shift, n, max) {
  const gamma = Math.round(100 * 2 ** (shift / 100)) / 100
  if (gamma === 1) return
  const p = 1 / gamma
  const power = (i) => Math.round(max * (i / n) ** p)
  if (gamma < 1) return power
  const slope = 2 ** gamma
  const join = Math.round(n * 2 * slope ** (1 / (p - 1)))
  const peak = power(join)
  const tangent = (slope * join * max) / n
  return (i) => {
    if (i >= join) return power(i)
    const t = i / join
    // At a half level the cubic toe takes the lower step.
    const value = t * ((1 - t) ** 2 * tangent + t * peak * (3 - 2 * t + (t - 1) * p))
    return Math.ceil(value - 0.5)
  }
}
function curve(depth, shift, black = 0, white = 255) {
  const n = depth === 8 ? 255 : 4096,
    max = depth === 8 ? 255 : 32768
  const end = Math.round((n * white) / 255)
  // When the endpoints cross, the last interval below white is a step.
  const start = Math.min(end - 1, Math.round((n * black) / 255))
  const power = powerCurve(shift, n, max)
  if (!start && end === n && !power) return
  const table = new Uint16Array(n + 1)
  for (let i = 0; i <= n; i++) {
    if (i >= end) table[i] = max
    else if (i > start) {
      const x = (i - start) / (end - start)
      table[i] = power ? power(Math.round(n * x)) : Math.round(max * x)
    }
  }
  return table
}
function word(table, x) {
  const i = x >> 3
  return i === 4096 ? table[i] : (table[i] * (8 - (x & 7)) + table[i + 1] * (x & 7) + 4) >> 3
}
const asByte = (x) => Math.round(255 * clamp01(x))
const asWord = (x) => workingLevel16(clamp01(x))
function channel(depth, table) {
  if (!table) return identity
  if (depth === 8) return (x) => table[asByte(x)] / 255
  if (depth === 16) return (x) => word(table, asWord(x)) / 32768
  // HDR uses the first and last table *segments* beyond the working range.
  // Only the segment index is bounded. Retain negative light and highlights.
  return (v) => {
    const x = v * 4096
    const i = Math.max(0, Math.min(4095, Math.floor(x)))
    return (table[i] + (x - i) * (table[i + 1] - table[i])) / 32768
  }
}
export function balance(a, depth = 8) {
  const dark = band(a.shadows),
    mid = band(a.midtones),
    bright = band(a.highlights)
  function tone(i) {
    const x = dark.values[i],
      y = bright.values[i]
    const start = a.preserveLuminosity ? dark.hi - x : Math.max(-x, 0)
    const end = 255 - (a.preserveLuminosity ? y - bright.lo : Math.max(y, 0))
    const shift = mid.values[i] + Math.trunc(a.preserveLuminosity ? -(mid.hi + mid.lo) / 2 : (x + y) / 2)
    return channel(depth, curve(depth, shift, start, end))
  }
  const r = tone(0),
    g = tone(1),
    b = tone(2)
  return (out, x, y, z) => {
    out[0] = r(x)
    out[1] = g(y)
    out[2] = b(z)
  }
}

// Photoshop's Lab variant preserves L and treats the last two fields as
// independent a and b curves in each lightness zone. Each pass interpolates
// the previous result towards the new curve of the ORIGINAL color. Even an
// identity curve matters where adjacent zones overlap.
const bands = new Map()
function zoneMasks(depth) {
  if (bands.has(depth)) return bands.get(depth)
  const n = depth === 8 ? 255 : 4096,
    max = depth === 8 ? 255 : 32768
  const value = (x) => Math.round((n * x) / 255)
  const half = Math.round((127 * max) / 255)
  function transition(center, fall) {
    const lo = value(center - 20),
      hi = value(center + 20),
      mid = value(center)
    return (i) => {
      const first = i <= mid
      const w = first !== fall ? half : max - half
      const dist = first ? Math.max(i - lo, 0) : Math.max(hi - i, 0)
      const span = first ? mid - lo : hi - mid
      const v = Math.floor((w * dist * dist) / (span * span))
      return first !== fall ? v : max - v
    }
  }
  const low = transition(85, true),
    rise = transition(85, false)
  const fade = transition(170, true),
    high = transition(170, false)
  const tables = [low, (i) => Math.min(rise(i), fade(i)), high].map((fn) =>
    Uint16Array.from({ length: n + 1 }, (_, i) => fn(i)),
  )
  bands.set(depth, tables)
  return tables
}

export function labBalance(a, depth) {
  const byte = depth === 8
  const max = byte ? 255 : 32768
  const index = byte ? asByte : asWord
  const sample = byte ? (v, i) => v[i] : word
  const [dark, mid, bright] = zoneMasks(depth)
  function axis(key) {
    const [shadows, midtones, highlights] = [a.shadows, a.midtones, a.highlights].map((v) =>
      curve(depth, amount(v, key)),
    )
    if (!shadows && !midtones && !highlights) return identity
    const mix = (x, t, m) => x + Math.round(((t - x) * m) / max)
    return (value, s, m, h) => {
      const x = index(value)
      let v = shadows && s ? mix(x, sample(shadows, x), s) : x
      if (m) v = mix(v, midtones ? sample(midtones, x) : x, m)
      if (h) v = mix(v, highlights ? sample(highlights, x) : x, h)
      return v / max
    }
  }
  const ca = axis('magentaGreen'),
    cb = axis('yellowBlue')
  return (out, l, x, y) => {
    const j = index(l)
    const s = sample(dark, j),
      m = sample(mid, j),
      h = sample(bright, j)
    out[0] = l
    out[1] = ca(x, s, m, h)
    out[2] = cb(y, s, m, h)
    out[3] = 1
  }
}
