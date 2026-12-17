// Native channel math. Modern brightness calibration, shadow toe and
// contrast parameters adapted from PhotoCraft's MIT-licensed tone.rs.
// See THIRD_PARTY_NOTICES.txt and docs/compositing.md for attribution.
import { clamp01 } from './blend.js'
import { workingLevel16 } from './precision-word.js'
import { curveLUT, splineSecondDerivatives } from './adjustments.js'

const identity = (x) => x
const quantizer = (depth) =>
  depth === 32
    ? identity
    : (v) => {
        const max = depth === 16 ? 32768 : 255
        return Math.round(clamp01(v) * max + 1e-7) / max
      }
function smoothPower(g) {
  const p = 1 / g
  if (g === 1) return identity
  if (g < 1) return (x) => x ** p
  // A finite tangent near zero prevents the sudden jump out of black that
  // an unbounded derivative would create. Match value and slope at the join.
  const slope = 2 ** g,
    q = 2.2
  const join = ((q - p) / ((q - 1) * slope)) ** (1 / (1 - p))
  const correction = slope - join ** (p - 1)
  return (x) => (x >= join ? x ** p : x * (slope - correction * (x / join) ** (q - 1)))
}
function levels(c, depth) {
  if (!c) return identity
  const low = (c.shadowInput ?? 0) / 255,
    span = Math.max(1e-7, (c.highlightInput ?? 255) / 255 - low)
  const start = (c.shadowOutput ?? 0) / 255,
    delta = (c.highlightOutput ?? 255) / 255 - start
  const gamma = Math.max(0.01, Math.min(9.99, c.midtoneInput ?? 1))
  if (low === 0 && span === 1 && start === 0 && delta === 1 && gamma === 1) return identity
  if (depth === 32)
    return (v) => {
      const x = (v - low) / span
      return start + delta * Math.sign(x) * Math.abs(x) ** (1 / gamma)
    }
  const q = quantizer(depth),
    power = smoothPower(gamma)
  return (v) => q(start + delta * q(power(q((q(v) - low) / span))))
}
function curve(points, table, depth) {
  if (table?.length === 256) {
    if (table.every((v, i) => v === i)) return identity
    if (depth === 8) return (x) => table[Math.round(clamp01(x) * 255)] / 255
    const quantize = quantizer(depth)
    return (x) => {
      const p = clamp01(x) * 255,
        i = Math.min(254, Math.floor(p))
      return quantize((table[i] + (p - i) * (table[i + 1] - table[i])) / 255)
    }
  }
  if (!points?.length) return identity
  if (points[0].input === 0 && points.at(-1).input === 255 && points.every((p) => p.input === p.output))
    return identity
  try {
    const pairs = points.map((p) => [p.input, p.output])
    const bytes = curveLUT(pairs)
    if (depth === 8) return (x) => bytes[Math.round(clamp01(x) * 255)] / 255
    const second = splineSecondDerivatives(pairs)
    const first = points[0],
      last = points.at(-1),
      q = quantizer(depth)
    return (value) => {
      const x = value * 255
      if (x <= first.input) return first.output / 255
      if (x >= last.input) return last.output / 255
      let j = 1
      while (x > points[j].input) j++
      const p = points[j - 1],
        s = points[j],
        dx = s.input - p.input
      const t = (x - p.input) / dx,
        u = 1 - t
      const bend = (((u * u - 1) * u * second[j - 1] + (t * t - 1) * t * second[j]) * dx * dx) / 6
      return q((p.output * u + s.output * t + bend) / 255)
    }
  } catch {
    return identity
  }
}
export function channelCurve(a, mode, depth = 8) {
  const one = (i) =>
    a.type === 'levels' ? levels(a.channels?.[i], depth) : curve(a.channels?.[i], a.values?.[i], depth)
  const gray = mode === 'Grayscale' || mode === 'Duotone'
  const grayscaleChannel = (a.values || a.channels)?.[1]
  const master =
    mode === 'Lab' || (gray && grayscaleChannel && grayscaleChannel.length !== 0) ? identity : one(0)
  const channel = [1, 2, 3, 4].map((i) => {
    const ch = one(gray ? 1 : i)
    if (depth !== 8) return (value) => master(ch(value))
    const table = Float32Array.from({ length: 256 }, (_, k) => master(ch(k / 255)))
    return (v) => table[Math.round(clamp01(v) * 255)]
  })
  return (p, r, g, b, k) => {
    p[0] = channel[0](r)
    p[1] = channel[1](g)
    p[2] = channel[2](b)
    if (k !== undefined) p[3] = channel[3](k)
  }
}
function segment(x0, y0, m0, x1, y1, m1) {
  const span = x1 - x0,
    rise = y1 - y0
  const c1 = m0 * span,
    c2 = 3 * rise - span * (2 * m0 + m1),
    c3 = span * (m0 + m1) - 2 * rise
  return (x) => {
    const t = (x - x0) / span
    return y0 + t * (c1 + t * (c2 + t * c3))
  }
}
// Each pass lifts shadows linearly to the midtone and rolls off to
// white with a continuous slope. Values over 100 use a second pass.
function lift(amount) {
  if (!amount) return identity
  const s = 2 ** (amount / 110),
    x = 0.5 / s,
    e = Math.max(0.1, 1 / (1 + 12 * (s - 1)))
  const high = segment(x, 0.5, s, 1, 1, e)
  return (v) => (v <= x ? v * s : high(v))
}
function modern(brightness, contrast) {
  const value = Math.min(Math.abs(brightness), 150)
  const first = lift(Math.min(100, value))
  const next = lift(Math.max(0, value - 100))
  const raised = (x) => next(first(x))
  const b =
    brightness >= 0
      ? raised
      : (v) => {
          if (v <= 0 || v >= 1) return v
          let lo = 0,
            hi = 1
          for (let i = 0; i < 24; i++) {
            const mid = (hi + lo) / 2
            if (raised(mid) < v) lo = mid
            else hi = mid
          }
          return (lo + hi) / 2
        }
  const amount = contrast * 0.0076
  return (x) => {
    const v = b(clamp01(x))
    return clamp01(v + amount * (2 * v - 1) * Math.min(v, 1 - v))
  }
}
function legacy(br, contrast, depth) {
  if (depth === 32) {
    // Photoshop's legacy HDR operation is affine and preserves highlights
    // outside [0, 1]. Full contrast is a hard decision.
    const t = Math.fround(contrast * Math.fround(0.01))
    const mid = Math.fround(127 / 255)
    const offset = Math.fround(br / 255)
    if (t >= 1) return (x) => +(x + offset >= mid)
    const s = Math.fround(t > 0 ? 1 / (1 - t) : 1 + t)
    return (x) => mid + s * (x - mid) + offset * Math.max(1, s)
  }
  const max = depth === 8 ? 255 : 32768
  const word = (u) => Math.round((u * max) / 255)
  const span = max - Math.trunc((Math.abs(contrast) * max) / 100)
  const pivot = word(127)
  const from = contrast > 0 ? word(127 - br) : pivot
  const to = contrast < 0 ? word(127 + br) : pivot
  if (!contrast) return (x) => clamp01(x + word(br) / max)
  if (contrast >= 100) return (x) => +(Math.round(x * max) >= from)
  const s = contrast > 0 ? max / span : span / max
  return (x) => {
    const diff = (Math.round(x * max) - from) * s
    return clamp01((to + Math.sign(diff) * Math.round(Math.abs(diff))) / max)
  }
}
function brightnessChannel(br, contrast, useLegacy, depth) {
  const f = useLegacy ? legacy(br, contrast, depth) : modern(br, contrast)
  if (depth === 32 && useLegacy) return f
  if (depth === 8) {
    const curve = Uint8Array.from({ length: 256 }, (_, i) => Math.round(f(i / 255) * 255))
    return (v) => curve[Math.round(clamp01(v) * 255)] / 255
  }
  // Quantize the 4097 knots before interpolation. The modern HDR
  // operation interpolates the same curve at fractional coordinates.
  const lut = Uint16Array.from({ length: 4097 }, (_, i) => Math.round(32768 * f(i / 4096)))
  return (v) => {
    const x = depth === 16 ? workingLevel16(clamp01(v)) / 8 : clamp01(v) * 4096,
      j = Math.min(Math.floor(x), 4095)
    const val = lut[j] + (lut[j + 1] - lut[j]) * (x - j)
    return (depth === 16 ? Math.round(val) : val) / 32768
  }
}
export function brightness(a, mode, depth = 8) {
  const map = brightnessChannel(a.brightness || 0, a.contrast || 0, a.useLegacy, depth)
  return (p, r, g, b, k) => {
    p[0] = map(r)
    p[1] = map(g)
    p[2] = map(b)
    if (k !== undefined) p[3] = map(k)
  }
}
export function posterize(a, depth = 8) {
  const levels = Math.min(255, Math.max(2, a.levels ?? 4))
  const max = depth === 16 ? 32768 : 255,
    divider = depth === 16 ? 32768 : 256
  const convert = (v) => {
    const bin = Math.min(levels - 1, Math.floor((Math.round(clamp01(v) * max) * levels) / divider))
    return Math.floor((bin * max) / (levels - 1)) / max
  }
  return (p, r, g, b, k) => {
    p[0] = convert(r)
    p[1] = convert(g)
    p[2] = convert(b)
    if (k !== undefined) p[3] = convert(k)
  }
}
