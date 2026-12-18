// The slider scale, the lookup table for the six families, and the actual
// RGB hue index are different. In particular, an end at 359 degrees belongs
// to the last entry. Keep the angles in the PSD descriptor untouched.
import { clamp01 } from './blend.js'
import { hue, hueOf, hslToRgb } from './colors.js'
import { hueZones, defaultRange, rangeKeys } from './hue-range.js'

const bounded = (x) => Math.max(-100, Math.min(100, x || 0))
const byte = (x) => Math.round(clamp01(x) * 255)
const light = (x, t) => (t > 0 ? x + (1 - x) * t : x * (1 + t))
function gain(s) {
  const value = bounded(s)
  if (value <= 0) return 256 + Math.trunc((value * 256) / 100)
  const base = 255 - Math.floor((value * 254) / 100)
  return Math.min(32767, Math.floor(65280 / base))
}
const degrees = (value, bytes) =>
  bytes ? Math.round(((value || 0) * 255) / 60) : Math.trunc(((value || 0) * 4096) / 60)
const mod = (x, n) => ((x % n) + n) % n
// Linear ramps advance in the direction of travel on exact halves.
// This is visible even at ordinary saturations on the red/cyan boundary.
function weight(value, n, d, rising) {
  if (n === d) return value
  return Math.sign(value) * Math.floor((Math.abs(value) * n * 2 + d - (rising ? 0 : 1)) / (2 * d))
}
function ranges(a, bytes) {
  const limit = bytes ? 1530 : 1536
  const master = gain(a.master?.saturation)
  let table
  for (const [index, key] of hueZones.entries()) {
    const z = a[key]
    if (!z || (!z.hue && !z.saturation && !z.lightness)) continue
    table ??= new Int32Array((limit + 1) * 3)
    const fallback = defaultRange(index)
    const [start, b, c, end] = rangeKeys.map((k, i) =>
      Math.round(((z[k] ?? fallback[i]) * (bytes ? 1529 : 1536)) / 359),
    )
    const up = mod(b - start, limit),
      last = mod(c - start, limit),
      span = mod(end - start, limit)
    // A family rotation is stored relative to a 60 degree sector.
    const unit = bytes ? 255 : 4096
    const rotation = Math.trunc(unit + ((z.hue || 0) * unit) / 60 + 0.5) - unit
    // Photoshop feathers the difference between the adjusted chroma
    // and the master chroma, after quantizing both gains.
    const amount = Math.round((master * (gain(z.saturation) - 256)) / 256)
    const level = Math.trunc((bounded(z.lightness) * 8192) / 100 + 0.5)
    for (let j = 0; j <= span; j++) {
      const i = 3 * ((start + j) % limit)
      const n = j < up ? j : j > last ? span - j : 1
      const d = j < up ? up : j > last ? span - last : 1
      table[i] += weight(rotation, n, d, j < up)
      table[i + 1] += weight(amount, n, d, j < up)
      table[i + 2] += weight(level, n, d, j < up)
      // Overlapping families are accumulated in descriptor order. A
      // later family can bring an already clipped interval back in range.
      table[i + 1] = Math.max(-master, table[i + 1])
      table[i + 2] = Math.max(-8192, Math.min(8192, table[i + 2]))
    }
  }
  if (table) table.set(table.subarray(0, 3), limit * 3)
  return table
}
// Each of the six sectors contains exactly 255 steps, but the middle
// channel of an ordinary H/S adjustment is interpolated in 8.8 precision.
function fromWheel(p, h, lo, hi, colorize = false) {
  h = mod(h, 1530)
  const sector = Math.floor(h / 255),
    step = h - 255 * sector
  const q = sector % 2 ? 255 - step : step
  const mid = lo + Math.floor(((hi - lo) * q + 127) / (colorize ? 255 : 256))
  p[0] = (sector === 0 || sector === 5 ? hi : sector === 1 || sector === 4 ? mid : lo) / 255
  p[1] = (sector === 1 || sector === 2 ? hi : sector === 0 || sector === 3 ? mid : lo) / 255
  p[2] = (sector === 3 || sector === 4 ? hi : sector === 2 || sector === 5 ? mid : lo) / 255
}
function wheel(r, g, b, hi, span) {
  const base = hi === r ? 0 : hi === g ? 510 : 1020
  const delta = hi === r ? g - b : hi === g ? b - r : r - g
  const part = Math.sign(delta) * Math.floor((255 * Math.abs(delta)) / span + 0.5)
  return (1530 + base + part) % 1530
}
// Colorize in an 8-bit file first quantizes the angle around a circle.
// Project the spoke onto a hexagon to obtain the interpolated component.
function colorizedHue(angle) {
  const u = Math.floor((mod(angle, 360) * 256) / 360)
  const side = Math.floor((u * 6) / 256)
  const i = Math.abs(u - [0, 85, 86, 170, 171, 256][side])
  const theta = (i * 2 * Math.PI) / 255
  const v = i >= 42 ? 255 : Math.round((255 * Math.sin(theta)) / Math.sin((2 * Math.PI) / 3 - theta))
  return side * 255 + (side % 2 ? 255 - v : v)
}
function byteLight(t) {
  const amount = Math.floor((Math.abs(t) * 255) / 100)
  const origin = t > 0 ? 255 : 0
  return (value) => origin + Math.floor(((value - origin) * (255 - amount) + 127) / 255)
}
function byteAdjustment(a, group) {
  const applyLight = byteLight(bounded(group.lightness))
  if (a.colorize) {
    const angle = colorizedHue(group.hue || 0)
    const strength = Math.floor((Math.max(0, bounded(group.saturation)) * 255) / 100)
    return (p, r, g, b) => {
      const y = applyLight(Math.floor((byte(Math.max(r, g, b)) + byte(Math.min(r, g, b))) / 2))
      const span = Math.floor((Math.min(y, 255 - y) * strength) / 127)
      const lo = Math.min(255 - span, y - Math.floor(span / 2))
      fromWheel(p, angle, lo, lo + span, true)
    }
  }
  const table = ranges(a, true)
  const angle = degrees(group.hue, true)
  const master = gain(group.saturation)
  return (p, r, g, b) => {
    r = applyLight(byte(r))
    g = applyLight(byte(g))
    b = applyLight(byte(b))
    let hi = Math.max(r, g, b),
      lo = Math.min(r, g, b)
    if (hi === lo) {
      p[0] = p[1] = p[2] = hi / 255
      return
    }
    const h = wheel(r, g, b, hi, hi - lo)
    let rotation = angle,
      factor = master
    if (table) {
      const i = 3 * h
      rotation += table[i]
      factor = Math.max(0, master + table[i + 1])
      const value = Math.min(8192, Math.max(-8192, table[i + 2]))
      const change = Math.floor(((hi - lo) * value + 4096) / 8192)
      if (value > 0) lo += change
      else hi += change
    }
    const sum = hi + lo
    const span = Math.min(sum, 510 - sum, Math.floor(((hi - lo) * factor + 127) / 256))
    const min = Math.floor((sum - span) / 2)
    fromWheel(p, h + rotation, min, min + span)
  }
}

export function hueAdjustment(a, depth) {
  const group = (a.colorize ? a.colorization : a.master) || {}
  if (depth === 8) return byteAdjustment(a, group)
  const l = bounded(group.lightness) / 100
  if (a.colorize) {
    const shift = (group.hue || 0) / 360
    const sat = bounded(group.saturation) / 100
    return (p, r, g, b) => {
      const y = (Math.min(r, g, b) + Math.max(r, g, b)) / 2
      return hslToRgb(p, shift, depth === 32 ? sat * (1 - Math.abs(l)) : sat, light(y, l))
    }
  }
  const table = ranges(a, false)
  const angle = degrees(group.hue, false) / 24576,
    scale = gain(group.saturation) / 256
  return (p, r, g, b) => {
    if (depth === 16) {
      r = Math.round(clamp01(r) * 32768) / 32768
      g = Math.round(clamp01(g) * 32768) / 32768
      b = Math.round(clamp01(b) * 32768) / 32768
    }
    r = light(r, l)
    g = light(g, l)
    b = light(b, l)
    let hi = Math.max(r, g, b),
      lo = Math.min(r, g, b)
    let h = hueOf(r, g, b, lo, hi)
    if (depth === 16 && hi > lo) {
      const delta = hi === r ? g - b : hi === g ? b - r : r - g
      const base = hi === r ? 0 : hi === g ? 8192 : 16384
      // For a hard edge this 12-bit sector index chooses which side
      // of the boundary is inside the adjustment. Round about the
      // dominant channel, including negative rotations.
      h = mod(base + Math.sign(delta) * Math.round((Math.abs(delta) * 4096) / (hi - lo)), 24576) / 24576
    }
    let shift = angle,
      s = scale
    if (table && hi > lo) {
      const q = h * 1536
      const index = Math.floor(q),
        i = 3 * index,
        t = q - index
      shift += (table[i] * (1 - t) + table[i + 3] * t) / 24576
      s = Math.max(0, scale + (table[i + 1] * (1 - t) + table[i + 4] * t) / 256)
      const value = Math.min(1, Math.max(-1, (table[i + 2] * (1 - t) + table[i + 5] * t) / 8192))
      if (value > 0) lo += (hi - lo) * value
      else hi += (hi - lo) * value
    }
    if (depth === 16) s = Math.round(s * 256) / 256
    const level = (hi + lo) * 0.5
    const span = (hi - lo) * s
    const width = depth === 32 ? span : Math.min(span, Math.max(0, 1 - Math.abs(2 * level - 1)))
    const min = level - width * 0.5
    p[0] = min + width * hue(h + shift)
    p[1] = min + width * hue(h + shift - 1 / 3)
    p[2] = min + width * hue(h + shift + 1 / 3)
  }
}
