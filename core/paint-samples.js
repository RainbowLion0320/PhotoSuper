import { documentPattern } from './pattern-sample.js'
import { check, number } from './surface.js'
import { noise, clamp01, makeBlend } from './blend.js'
import { inkRGB } from './ink.js'
import { connected } from './selection-color.js'

export const builtinPatterns = {
  '@grid': '细网格',
  '@dots': '圆点',
  '@diagonal': '斜线',
  '@checker': '棋盘格',
}
export function patternSampler(doc, o) {
  const id = o.patternId || '@diagonal',
    pattern = doc.patterns?.find((p) => p.id === id)
  check(pattern || Object.hasOwn(builtinPatterns, id), '找不到图案')
  const scale = number(o.patternScale ?? 1, 0.01, 100),
    a = (-number(o.patternAngle ?? 0, -360, 360) * Math.PI) / 180
  const cos = Math.cos(a) / scale,
    sin = Math.sin(a) / scale
  const [x0, y0] = o.offset || [0, 0]
  number(x0)
  number(y0)
  if (pattern) return documentPattern(doc, pattern, scale, o.patternAngle ?? 0, x0, y0)
  const fg = inkRGB(o.color || '#222222'),
    bg = inkRGB(o.background || '#ffffff')
  const w = 16,
    h = 16
  const mod = (u, s) => ((u % s) + s) % s
  return (x, y, out) => {
    const u = mod((x - x0 + 0.5) * cos - (y - y0 + 0.5) * sin, w),
      v = mod((x - x0 + 0.5) * sin + (y - y0 + 0.5) * cos, h)
    const on =
      id === '@grid'
        ? u < 1 || v < 1
        : id === '@checker'
          ? u < 8 !== v < 8
          : id === '@dots'
            ? (u - 8) ** 2 + (v - 8) ** 2 < 14
            : (u + v) % 16 < 5
    const c = on ? fg : bg
    out[0] = c[0]
    out[1] = c[1]
    out[2] = c[2]
    out[3] = 1
    return out
  }
}
// Individual bristles carry prior pigment along the stroke. Pickup, load
// depletion and the pigment carried between dabs evolve independently on
// each symmetry arm. The source is frozen at the beginning of the gesture.
export function wetHooks(o, reader) {
  const smudge = o.kind === 'smudge'
  const strength = o.strength ?? 0.62,
    wet = o.wet ?? 0.65,
    mix = o.mix ?? 0.75,
    load = o.load ?? 0.75
  const side = Math.max(5, Math.min(193, 2 * Math.ceil(o.size / 2) + 3)),
    center = (side - 1) * 0.5
  const arms = [],
    p = [],
    out = [],
    pigment = inkRGB(o.color)
  let reservoir, amount, inv, drag, transfer, exposure
  return {
    prepare(d) {
      const s = (arms[d.index] ??= {
        pixels: new Float32Array(side * side * 4),
        x: d.x,
        y: d.y,
        amount: load,
      })
      const travel = Math.hypot(d.x - s.x, d.y - s.y) / Math.max(1, d.diameter)
      reservoir = s.pixels
      inv = (side - 3) / Math.max(1, d.diameter)
      drag = smudge
        ? Math.pow(strength, Math.max(0.02, travel * 1.6))
        : Math.exp(-travel * (0.15 + wet * 2.5))
      transfer = smudge ? 1 : wet
      exposure = smudge ? strength : 1
      amount = s.amount
      s.amount = Math.max(0, s.amount - travel * 0.075)
      s.x = d.x
      s.y = d.y
    },
    sample(x, y, d) {
      reader.pixel(x, y, p)
      const u = Math.min(side - 1, Math.max(0, Math.round(center + (x + 0.5 - d.x) * inv)))
      const v = Math.min(side - 1, Math.max(0, Math.round(center + (y + 0.5 - d.y) * inv)))
      const j = (v * side + u) * 4
      const previous = reservoir[j + 3]
      const start = !previous && smudge && !!o.fingerPainting
      const a = previous || +start
      const collected = (1 - drag) * p[3]
      const contact = previous ? collected : !start ? p[3] : 0
      const kept = a * drag,
        newAlpha = Math.min(1, kept + contact)
      const pickup = smudge ? 1 : mix * transfer
      const inkWeight = smudge ? 0 : amount * (1 - pickup)
      const total = inkWeight + newAlpha * pickup
      for (let k = 0; k < 3; k++) {
        const prior = start ? pigment[k] : reservoir[j + k]
        const c = newAlpha ? (prior * kept + p[k] * contact) / newAlpha : 0
        reservoir[j + k] = c
        out[k] = total ? (c * newAlpha * pickup + d.color[k] * inkWeight) / total : 0
      }
      reservoir[j + 3] = newAlpha
      out[3] = clamp01(total) * exposure
      return out
    },
  }
}
const distance = (p, c) => Math.sqrt(((p[0] - c[0]) ** 2 + 2 * (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2) / 4)
export function replacementHooks(o, reader) {
  const fg = inkRGB(o.color),
    bg = inkRGB(o.background || o.brush?.background || '#ffffff')
  const tolerance = o.tolerance ?? 40
  const blend = makeBlend(o.replacementMode || 'color')
  const sample = o.sampling || 'once'
  const erase = o.kind === 'backgroundErase'
  const out = [],
    p = [],
    result = [],
    first = new Map()
  let reference, allowed
  const accepts = (c) =>
    !!c[3] &&
    distance(c, reference) <= tolerance &&
    (!erase || !o.protectForeground || distance(c, fg) > Math.max(2, tolerance * 0.5))
  return {
    prepare(d) {
      const x = Math.floor(d.x),
        y = Math.floor(d.y)
      if (sample === 'background') reference = bg
      else if (sample === 'once' && first.has(d.index)) reference = first.get(d.index)
      else {
        reference = reader.pixel(x, y)
        first.set(d.index, reference)
      }
      if (o.contiguous) {
        const n = Math.ceil(d.diameter * 0.5) + 1
        const w = n * 2 + 1,
          mask = new Uint8Array(w * w)
        for (let j = 0, i = 0; j < w; j++)
          for (let k = 0; k < w; k++, i++)
            if ((k - n) ** 2 + (j - n) ** 2 <= (d.diameter * 0.5 + 0.5) ** 2)
              mask[i] = +accepts(reader.pixel(x + k - n, y + j - n, p))
        connected(mask, w, w, n * w + n)
        allowed = (u, v) => mask[(v - y + n) * w + u - x + n]
      }
    },
    sample(x, y) {
      reader.pixel(x, y, p)
      if (allowed ? !allowed(x, y) : !accepts(p)) return null
      if (erase) {
        out[0] = out[1] = out[2] = 0
        out[3] = 1
        return out
      }
      blend(result, p[0] / 255, p[1] / 255, p[2] / 255, fg[0] / 255, fg[1] / 255, fg[2] / 255)
      for (let k = 0; k < 3; k++) out[k] = clamp01(result[k]) * 255
      out[3] = 1
      return out
    },
  }
}
export function artBrush(o, reader) {
  const style = o.style || 'dab',
    seed = o.brush?.seed || 1,
    color = [],
    result = []
  const length = style === 'short' ? 1.6 : style === 'long' ? 3.5 : 1
  return {
    transform(d) {
      reader.sample(d.x, d.y, color)
      d.angle += (noise(d.step, d.index, seed) - 0.5) * 2.8
      d.diameter *= length
      d.roundness = style === 'dab' ? 0.82 : style === 'curl' ? 0.52 : 0.35 / length
    },
    sample(x, y, d) {
      if (style === 'curl') {
        const u = (x - d.x) / d.diameter,
          v = (y - d.y) / d.diameter
        const r = Math.hypot(u, v)
        if (Math.cos(22 * r + Math.atan2(v, u)) < -0.18) return null
      }
      result[0] = color[0]
      result[1] = color[1]
      result[2] = color[2]
      result[3] = color[3]
      return result
    },
  }
}
