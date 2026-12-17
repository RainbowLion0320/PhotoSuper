import { documentPattern, tiledPattern } from './pattern-sample.js'
import { decodeLinear, encodeLinear } from './precision.js'
import { processCodec, separatedMode } from './process-pixels.js'
import { renderProfile } from './color-profile.js'
import { mapSpace } from './map-space.js'
import { shapeDevice, shapeSample } from './shape-color.js'
import { patternOrigin, legacySampling } from './pattern-origin.js'
import { clamp01, noise } from './blend.js'
import {
  rgb,
  toLinear,
  toSRGB,
  linearToOKLab,
  oklabToLinear,
  linearToXyzD50,
  xyzD50ToLinear,
  labToRgb,
} from './colors.js'
import { smoothRamp } from './gradient-spline.js'
import { noiseTable } from './noise-ramp.js'
import { pathPaintBounds } from './path-paint-bounds.js'
import { boxFor } from './planes.js'
import { visibleMaskBox } from './mask-bounds.js'
import { gradientAxis, angularPhase } from './gradient-grid.js'

function coord(stops, t) {
  if (t < stops[0].location || stops.length === 1) return [0, 0, 0]
  let i = 1
  while (i < stops.length && stops[i].location <= t) i++
  if (i === stops.length) return [i - 1, i - 1, 0]
  const a = stops[i - 1],
    b = stops[i],
    // Mdpn belongs to the stop at the right end of this interval.
    m = rampStep(a.location + (b.location - a.location) * b.midpoint)
  if (a.location === b.location) return [i, i, 0]
  if (t === m) return [i - 1, i, 0.5]
  const weight =
    t < m ? (0.5 * (t - a.location)) / (m - a.location) : 0.5 + (0.5 * (t - m)) / (b.location - m)
  return [i - 1, i, weight]
}
// Render on the grid stored in PSD descriptors, keeping the editor’s
// original values intact for subsequent non-destructive adjustments.
const rampStep = (value) => Math.round(value * 4096) / 4096
const sorted = (list) =>
  (list || [])
    .map((s) => ({
      ...s,
      location: rampStep(s.location),
      midpoint: Math.max(5, Math.min(95, Math.round((s.midpoint ?? 0.5) * 100))) / 100,
    }))
    .sort((a, b) => a.location - b.location)
// Classic gradients interpolate components with tangent estimates from
// neighboring stops. Endpoints repeat the outer color. Opacity has its
// own stop positions but uses the same smoothness curve.
function classic(colors, start, end, w, smoothness) {
  if (start === end) return colors[start]
  const last = colors[Math.min(colors.length - 1, end + 1)]
  const first = colors[Math.max(0, start - 1)],
    a = colors[start],
    b = colors[end]
  const n = w * (1 - w)
  return a.map((x, k) => {
    const delta = b[k] - x
    const entering = (b[k] - first[k]) * 0.5 - delta
    const leaving = (last[k] - x) * 0.5 - delta
    const v = x + w * delta + smoothness * n * ((1 - w) * entering - w * leaving)
    // Retain local extrema in interpolation space. An overshoot in the
    // a/b components of OKLab changes the hue even if RGB is in gamut.
    return Math.max(Math.min(x, b[k]), Math.min(Math.max(x, b[k]), v))
  })
}
// In floats, effect descriptors hold working-light colors. Fill layers
// instead pass through the document transfer curve in the compositor.
export function gradientTable(g, method = 'classic', doc, effect = false) {
  if (g.type === 'noise' || g.gradientType === 'noise') return noiseTable(g)
  const lut = new Float32Array(4097 * 4)
  const c = sorted(g.colorStops),
    a = sorted(g.opacityStops)
  if (!c.length) return lut
  const hdr = doc?.depth === 32
  const smooth = method === 'smooth'
  const perceptual = method === 'perceptual' || smooth
  const modern = method === 'linear' || perceptual
  // Photoshop interpolates linear gradients in D50 XYZ. Clipping each
  // tangent in RGB instead can flatten entire runs of a multistop ramp.
  const convert = perceptual ? linearToOKLab : linearToXyzD50
  const restore = perceptual ? oklabToLinear : xyzD50ToLinear
  const identity = (v) => v
  const toWorking = hdr ? (effect ? identity : decodeLinear) : toLinear
  const fromWorking = hdr ? (effect ? identity : encodeLinear) : (v) => clamp01(toSRGB(v))
  // Fitted from neutral opacity ramps at all three depths. Opacity
  // follows a separate transfer curve, including in float documents.
  const opacityGamma = 1.5146
  const power = modern ? (perceptual ? 3 : 1) / opacityGamma : 1
  // Smooth glows use the same opacity spline at every channel depth.
  const linearAlpha = hdr && modern && !(effect === 'glow' && smooth)
  const forward = linearAlpha ? (perceptual ? 1 / 3 : 1) : 1 / power
  const coverage = a.map((stop) => [(Math.round(stop.opacity * 255) / 255) ** forward])
  const smoothness = rampStep(g.smoothness ?? 0)
  const ink =
    doc?.mode === 'CMYK' &&
    method === 'classic' &&
    c.every((s) => s.color && 'c' in s.color) &&
    processCodec(doc)
  const lab = doc?.mode === 'Lab' && method === 'classic' && c.every((s) => s.color && 'l' in s.color)
  const vector = !effect && g.type !== 'gradient map' && doc && separatedMode(doc)
  const space = (vector || g.type === 'gradient map') && mapSpace(doc, c, method, vector)
  const previewCodec = vector && processCodec(doc)
  const colors = space
    ? space.values
    : c.map(({ color: q }) =>
        ink
          ? [q.c / 255, q.m / 255, q.y / 255, q.k / 255]
          : lab
            ? [q.l, q.a, q.b]
            : modern
              ? convert(rgb(q).map(toWorking))
              : hdr
                ? rgb(q).map(toWorking)
                : rgb(q),
      )
  function sampler(stops, values) {
    if (smooth) return smoothRamp(stops, values)
    return (t) => {
      const [start, end, w] = coord(stops, t)
      return classic(values, start, end, w, smoothness)
    }
  }
  const paint = sampler(c, colors),
    alpha = a.length && sampler(a, coverage)
  const tmp = []
  if (ink || lab || space?.inks) lut.inks = new Float32Array(4097 * 4)
  for (let n = 0; n <= 4096; n++) {
    const t = n / 4096
    const v = paint(t)
    if (space) {
      const j = n * 4
      space.render(lut, j, v)
      if (vector) {
        // A ramp preview represents the resulting press plates. The
        // interpolation color alone could be outside the press gamut.
        const plates = lut.inks
        previewCodec.decode(plates[j], plates[j + 1], plates[j + 2], plates[j + 3], tmp)
        for (let k = 0; k < 3; k++) lut[j + k] = clamp01(tmp[k] / 255)
      }
      lut[j + 3] = alpha ? clamp01(alpha(t)[0]) ** power : 1
      continue
    }
    if (ink) {
      lut.inks.set(v, 4 * n)
      ink.decode(v[0], v[1], v[2], v[3], tmp)
    }
    if (lab) {
      const neutral = processCodec(doc).neutral
      lut.inks.set([1 - v[0], 1 - (v[1] + 1) * neutral, 1 - (v[2] + 1) * neutral, 0], 4 * n)
    }
    const value = ink
      ? tmp.map((x) => x / 255)
      : lab
        ? labToRgb(...v)
        : modern
          ? restore(v).map(fromWorking)
          : hdr
            ? v.map(fromWorking)
            : v
    lut.set(value, n * 4)
    lut[n * 4 + 3] = alpha ? clamp01(alpha(t)[0]) ** power : 1
  }
  return lut
}
const tables = new WeakMap()
export function gradientSamples(fill, doc, effect = false) {
  const g = fill.gradient || fill
  const method = fill.interpolationMethod || g.interpolationMethod || g.method || 'classic'
  let m = tables.get(g)
  if (
    m?.method !== method ||
    m.depth !== doc?.depth ||
    m.profile !== renderProfile(doc) ||
    m.mode !== doc?.mode ||
    m.effect !== effect
  )
    tables.set(
      g,
      (m = {
        method,
        depth: doc?.depth,
        profile: renderProfile(doc),
        mode: doc?.mode,
        effect,
        data: gradientTable(g, method, doc, effect),
      }),
    )
  return m.data
}
export function gradientPixels(fill, b, bounds, doc, effect = false) {
  const data = new Float32Array(b.w * b.h * 4)
  const lut = gradientSamples(fill, doc, effect)
  const style = fill.style || fill.type
  const linear = !['radial', 'angle', 'diamond', 'reflected'].includes(style)
  const { ox, oy, vx, vy } = gradientAxis(fill, bounds, linear)
  const length2 = vx * vx + vy * vy
  const angle = style === 'angle' ? angularPhase(vx, vy) : 0
  // Diamond fills use the larger projection on a pair of perpendicular
  // integer diagonals. Rounding each endpoint matters for odd lengths.
  const u = Math.floor((vx - vy) * 0.5),
    v = Math.ceil((vx + vy) * 0.5)
  const square = u * u + v * v
  if (b.ink && lut.inks) data.black = new Float32Array(b.w * b.h)
  const steps = doc?.depth === 32 ? Infinity : doc?.depth === 16 ? 32768 : 255
  for (let y = 0, i = 0; y < b.h; y++) {
    const dy = b.y + y - oy
    for (let x = 0; x < b.w; x++, i += 4) {
      const dx = b.x + x - ox
      const along = (dx * vx + dy * vy) / length2,
        across = (dy * vx - dx * vy) / length2
      let t =
        style === 'radial'
          ? Math.hypot(along, across / (fill.aspectRatio || 1))
          : style === 'angle'
            ? ((angularPhase(dx, dy) - angle) & 4095) / 4096
            : style === 'reflected'
              ? Math.abs(along)
              : style === 'diamond'
                ? square
                  ? Math.max(Math.abs(dx * u + dy * v), Math.abs(dy * u - dx * v)) / square
                  : Math.abs(along) + Math.abs(across)
                : along
      if (fill.reverse) t = 1 - t
      const j = Math.round(clamp01(t) * 4096) * 4
      const d = fill.dither ? (noise(x + b.x, y + b.y, fill.noisePreSeed) - 0.5) / steps : 0
      if (data.black) {
        const convert = effect ? clamp01 : shapeSample
        data[i] = convert(1 - lut.inks[j] + d, doc.depth)
        data[i + 1] = convert(1 - lut.inks[j + 1] + d, doc.depth)
        data[i + 2] = convert(1 - lut.inks[j + 2] + d, doc.depth)
        data.black[i / 4] = convert(1 - lut.inks[j + 3] + d, doc.depth)
      } else {
        if (doc?.depth === 32) {
          data[i] = lut[j]
          data[i + 1] = lut[j + 1]
          data[i + 2] = lut[j + 2]
        } else {
          data[i] = clamp01(lut[j] + d)
          data[i + 1] = clamp01(lut[j + 1] + d)
          data[i + 2] = clamp01(lut[j + 2] + d)
        }
      }
      data[i + 3] = lut[j + 3]
    }
  }
  return data
}

export function colorPixels(c, b, alpha = 1, doc) {
  const a = new Float32Array(b.w * b.h * 4)
  const [r, g, k, black] = doc && b.ink ? shapeDevice(doc, c) : rgb(c)
  if (black != null) a.black = new Float32Array(b.w * b.h).fill(black)
  for (let i = 0; i < a.length; i += 4) {
    a[i] = r
    a[i + 1] = g
    a[i + 2] = k
    a[i + 3] = alpha
  }
  return a
}
export function patternPixels(fill, b, bounds, doc, effect = false, legacy = false) {
  const pattern = doc.patterns?.find((p) => p.id === (fill.pattern || fill).id)
  if (!pattern) return null
  const { w, h } = pattern.bounds
  if (!w || !h || pattern.data.length < 4 * w * h) return null
  const a = new Float32Array(b.w * b.h * 4)
  const ox = (fill.align === false ? 0 : bounds.x) + (fill.phase?.x || 0)
  const oy = (fill.align === false ? 0 : bounds.y) + (fill.phase?.y || 0)
  const scale = Math.max(0.0001, fill.scale ?? 1)
  const sample =
    effect && doc.depth === 32
      ? tiledPattern(pattern, scale, fill.angle || 0, ox, oy, doc.depth)
      : documentPattern(doc, pattern, scale, fill.angle || 0, ox, oy, legacy)
  for (let y = 0, i = 0; y < b.h; y++)
    for (let x = 0; x < b.w; x++, i += 4) {
      sample(x + b.x, y + b.y, a, i)
      for (let k = 0; k < 3; k++) a[i + k] /= 255
    }
  return a
}

export function paintBounds(l, doc) {
  // A regional render reads only part of the raster, but a gradient or
  // pattern aligned to the layer must keep its original coordinate system.
  if (l.sourcePaintBounds) return l.sourcePaintBounds
  if (l.vectorFill && l.vectorMask?.paths?.length) {
    const curve = pathPaintBounds(l.vectorMask.paths, doc)
    if (curve && (curve.w > 0 || curve.h > 0))
      return { ...curve, w: Math.max(1, curve.w), h: Math.max(1, curve.h) }
  }
  if (l.vectorFill && !l.vectorMask && l.mask?.canvas && !l.mask.defaultColor && !l.mask.disabled)
    return (
      visibleMaskBox(l.mask) ||
      boxFor(l.mask.left || 0, l.mask.top || 0, l.mask.canvas.width, l.mask.canvas.height)
    )
  if (l.vectorFill && !l.vectorMask) return boxFor(0, 0, doc.width, doc.height)
  if (l.canvas) return boxFor(l.left || 0, l.top || 0, l.canvas.width, l.canvas.height)
  if (l.mask?.canvas)
    return boxFor(l.mask.left || 0, l.mask.top || 0, l.mask.canvas.width, l.mask.canvas.height)
  return boxFor(0, 0, doc.width, doc.height)
}
export function fillPixels(fill, l, b, doc, effect = false) {
  if (!fill) return null
  const bounds = fill.align === false ? boxFor(0, 0, doc.width, doc.height) : paintBounds(l, doc)
  if (fill.type === 'color' || (fill.color && !fill.gradient))
    return colorPixels(fill.color, b, 1, effect ? null : doc)
  if (fill.type === 'pattern' || fill.pattern) {
    const origin = effect ? l.referencePoint || bounds : patternOrigin(l, fill)
    return patternPixels(fill, b, origin, doc, effect, !!legacySampling(doc, l, fill))
  }
  if (fill.gradient || fill.type === 'solid' || fill.type === 'noise')
    return gradientPixels(fill, b, bounds, doc, effect)
  return null
}
