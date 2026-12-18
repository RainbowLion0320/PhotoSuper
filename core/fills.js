import { documentPattern, tiledPattern } from './pattern-sample.js'
import { decodeLinear, encodeLinear } from './precision.js'
import { processCodec, separatedMode } from './process-pixels.js'
import { renderProfile } from './color-profile.js'
import { mapSpace } from './map-space.js'
import { shapeComponents, shapeDevice, shapeSample } from './shape-color.js'
import { patternOrigin, legacySampling } from './pattern-origin.js'
import { clamp01, noise, gradientGrain, grainByte, grainPeriod } from './blend.js'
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
import { deviceGradient, grayStop } from './gradient-device.js'
import { noiseTable } from './noise-ramp.js'
import { throughCC2018 } from './render-version.js'
import { pathPaintBounds } from './path-paint-bounds.js'
import { boxFor, inset } from './planes.js'
import { polygonInset } from './vector-offset.js'
import { unitPixels } from './units.js'
import { visibleMaskBox } from './mask-bounds.js'
import { gradientAxis, gradientIndex } from './gradient-grid.js'
import { sample, integerRGBLight } from './working-light.js'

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

// The legacy gray dither can retain more precise working words in its
// layer raster than in the serialized swatches. Evaluate proposed words
// with the same midpoint, tangent and clamping rules as normal paint.
export function classicGraySampler(g) {
  const stops = sorted(g.colorStops)
  const smoothness = rampStep(g.smoothness ?? 0)
  const coords = []
  const words = stops.map(({ color }) => Math.round((1 - color.k / 255) * 32768))
  function at(values, j) {
    const [start, end, w] = coords[j] ??= coord(stops, j / 4096)
    return classic(values, start, end, w, smoothness)[0]
  }
  return { words, at }
}
// In floats, effect descriptors hold working-light colors. Fill layers
// instead pass through the document transfer curve in the compositor.
export function gradientTable(g, method = 'classic', doc, effect = false) {
  if (g.type === 'noise' || g.gradientType === 'noise') {
    const floatEffect = effect === true && doc?.depth === 32 && doc.mode === 'RGB'
    return noiseTable(g, floatEffect, !effect && doc?.depth === 8 && g.dither)
  }
  // Before the byte dither, preserve the sign of tiny offsets around an
  // 8.8 threshold. Rounding a spline sample to float32 can flip one bit.
  const legacy = !effect && doc?.depth === 8 && g.dither && g.noisePreSeed == null && method === 'classic'
  const Table = legacy ? Float64Array : Float32Array
  const lut = new Table(4097 * 4)
  const c = sorted(g.colorStops),
    a = sorted(g.opacityStops)
  if (!c.length) return lut
  const hdr = doc?.depth === 32
  const smooth = method === 'smooth'
  const perceptual = method === 'perceptual' || smooth
  const modern = method === 'linear' || perceptual
  const devicePaint = effect === true && modern && !smooth && deviceGradient(doc, perceptual, g.dither)
  // Photoshop interpolates linear gradients in D50 XYZ. Clipping each
  // tangent in RGB instead can flatten entire runs of a multistop ramp.
  const convert = perceptual ? linearToOKLab : linearToXyzD50
  const restore = perceptual ? oklabToLinear : xyzD50ToLinear
  const identity = (v) => v
  const curves = smooth && effect === true && doc?.mode === 'RGB' && !hdr && integerRGBLight(doc)
  const toWorking = curves
    ? (v, i) => curves[i].power ? v ** curves[i].power : sample(curves[i].decode, v)
    : hdr ? (effect ? identity : decodeLinear) : toLinear
  // A smooth layer effect goes from the sampled transfer curve to
  // 15-bit working levels and then 8.8. Round the last half-byte before
  // Float32 storage can turn it into a value just below the tie.
  const fromWorking = curves
    ? (v, i) => {
        const curve = curves[i]
        const encoded = curve.power ? clamp01(v) ** (1 / curve.power) : sample(curve.encode, v)
        const level = Math.round(32768 * encoded)
        if (doc.depth === 16) return level / 32768
        const fixed = Math.round(level * 255 / 128)
        return g.dither ? fixed / 65280 : Math.round(fixed / 256) / 255
      }
    : hdr ? (effect ? identity : encodeLinear) : (v) => clamp01(toSRGB(v))
  // Fitted from neutral opacity ramps at all three depths. Opacity
  // follows a separate transfer curve, including in float documents.
  const opacityGamma = 1.5146
  const power = modern ? (perceptual ? 3 : 1) / opacityGamma : 1
  // Smooth glows use the same opacity spline at every channel depth.
  const linearAlpha = hdr && modern && !(effect === 'glow' && smooth)
  const forward = linearAlpha ? (perceptual ? 1 / 3 : 1) : 1 / power
  const fixed = effect && !hdr && method === 'classic' && doc?.mode === 'RGB' && g.style !== 'shapeburst'
  const device = (v) => Math.round((Math.round(v * 32768) * 255) / 128)
  const coverage = a.map((stop) => {
    const v = Math.round(stop.opacity * 255) / 255
    return [fixed ? device(v) : v ** forward]
  })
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
            : devicePaint
              ? devicePaint.toRamp(rgb(q))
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
  // In old dithered fills Photoshop prepares classic stop components
  // on the 15-bit device grid and then on the 8.8 paint grid. Even a
  // fractional step can change an entire color under a steep blend.
  const prepare = (v) => {
    const word = doc.mode === 'RGB' ? Math.floor(v * 32768) : Math.round(v * 32768)
    return Math.round(word * 255 / 128) / 65280
  }
  // Shape bursts filter the ramp into bands *after* converting the RGB
  // stops to device words and the individual ramp samples to 8.8.
  const burst = effect && g.style === 'shapeburst' && method === 'classic' &&
    doc?.depth === 8 && doc.mode === 'RGB'
  // Ordinary classic effects interpolate device stops in 8.8, even
  // when the document is 16 bit. Truncate the interpolated 8.8 value
  // before dithering or converting it back to the document grid.
  // Old effect swatches also truncate the initial RGB word on
  // import. This affects both ordinary overlays and glow bands.
  const toFixed = throughCC2018(doc?.versionInfo?.readerName)
    ? (v) => Math.round((Math.floor(v * 32768) * 255) / 128)
    : device
  if (fixed && effect === 'glow') lut.fixedGlow = true
  const fromFixed = doc?.depth === 16 && !lut.fixedGlow
    ? (v) => Math.round((Math.floor(v) * 128) / 255) / 32768
    : (v) => Math.floor(v) / 65280
  const stops = burst
    ? colors.map((values) => values.map((v) => Math.round(v * 32768) / 32768))
    : fixed
    ? colors.map((values) => values.map(toFixed))
    : legacy && ['CMYK', 'Grayscale', 'RGB'].includes(doc.mode)
    ? colors.map((values) => values.map(prepare))
    : colors
  const paint = sampler(c, stops),
    alpha = a.length && sampler(a, coverage)
  const tmp = []
  if (ink || lab || space?.inks) lut.inks = new Table(4097 * 4)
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
        : devicePaint
          ? devicePaint.fromRamp(v)
          : modern
            ? restore(v).map(fromWorking)
            : hdr
              ? v.map(fromWorking)
              : v
    if (fixed) {
      for (let k = 0; k < 3; k++) lut[n * 4 + k] = fromFixed(value[k])
      // Frame knockout sees the byte, including at half-level ties.
      // Glow bands still need the entire word before averaging.
      const opacity = alpha ? alpha(t)[0] : 65280
      lut[n * 4 + 3] = doc.depth === 8 && !lut.fixedGlow
        ? Math.round(Math.floor(opacity) / 256) / 255
        : fromFixed(opacity)
      continue
    } else if (burst) {
      for (let k = 0; k < 3; k++) lut[n * 4 + k] = Math.round(value[k] * 65280) / 65280
    } else lut.set(value, n * 4)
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
    m.reader !== doc?.versionInfo?.readerName ||
    m.effect !== effect
  )
    tables.set(
      g,
      (m = {
        method,
        depth: doc?.depth,
        profile: renderProfile(doc),
        mode: doc?.mode,
        reader: doc?.versionInfo?.readerName,
        effect,
        data: gradientTable(g, method, doc, effect),
      }),
    )
  return m.data
}
// Legacy Classic fill descriptors use 15-bit device coordinates and
// then 8.8 stop values, even for a 16-bit document. In Lab the signed
// axes are biased before interpolation. CMYK uses the PSD plate direction.
export function legacyPlateTable(fill, doc) {
  const c = sorted(fill.colorStops)
  const smooth = rampStep(fill.smoothness ?? 0)
  const round = doc.mode === 'RGB' ? Math.floor : Math.round
  const fixed = (v) => Math.round(round(v * 32768) * 255 / 128)
  function components(color) {
    if (doc.mode === 'RGB' && ('r' in color || 'fr' in color)) return rgb(color)
    if (doc.mode === 'CMYK' && 'c' in color) return shapeComponents(doc, color).map((v) => 1 - v)
    if (doc.mode === 'Lab' && 'l' in color) {
      const [l, a, b] = shapeComponents(doc, color)
      return [l, (a + 1) / 2, (b + 1) / 2]
    }
    if (['Duotone', 'Grayscale'].includes(doc.mode) && 'k' in color && !('c' in color))
      return [1 - color.k / 255]
  }
  const colors = c.map((s) => components(s.color)?.map(fixed))
  if (!colors.length || colors.some((row) => !row || row.some((v) => !(v >= 0 && v <= 65280)))) return
  const planes = colors[0].map(() => new Uint16Array(4097))
  for (let j = 0; j <= 4096; j++) {
    const paint = classic(colors, ...coord(c, j / 4096), smooth)
    for (let k = 0; k < planes.length; k++) planes[k][j] = paint[k]
  }
  return planes
}

// Classic fill layers interpolate a fixed-point ramp in integer
// documents and a linear-light ramp in float documents. A mask, the
// layer raster and a tile of the same fill all share this table.
const paintCache = new WeakMap()
export function classicPaintTable(g, doc) {
  const old = paintCache.get(g)
  const grayProfile = doc.mode === 'Grayscale' && !doc.profileIssue && doc.profile?.bytes
  if (old?.depth === doc.depth && old?.mode === doc.mode && old.grayProfile === grayProfile) return old
  const hdr = doc.depth === 32
  const c = sorted(g.colorStops), a = sorted(g.opacityStops)
  const smooth = rampStep(g.smoothness ?? 0)
  const device = (v) => Math.round(v * 32768)
  const fixed = (v) => Math.round((device(v) * 255) / 128)
  const colors = c.map((s) => rgb(grayStop(doc, s.color)).map(hdr ? (v) => Math.fround(decodeLinear(v)) : fixed))
  const levels = a.map((s) => {
    const v = Math.round(s.opacity * 255) / 255
    return [hdr ? device(v) / 32768 : fixed(v)]
  })
  const transparent = levels.some(([v]) => v < (hdr ? 1 : 65280))
  const values = hdr ? new Float32Array(4097 * 4) : new Uint16Array(4097 * 4)
  for (let j = 0; j <= 4096; j++) {
    const t = j / 4096
    const paint = classic(colors, ...coord(c, t), smooth)
    const alpha = transparent ? classic(levels, ...coord(a, t), smooth)[0] : hdr ? 1 : 65280
    values[4 * j] = paint[0]
    values[4 * j + 1] = paint[1]
    values[4 * j + 2] = paint[2]
    values[4 * j + 3] = alpha
  }
  const result = { values, transparent, depth: doc.depth, mode: doc.mode, grayProfile }
  paintCache.set(g, result)
  return result
}

export function floatGrain(value, byte) {
  return Math.fround(value + Math.fround(byte * Math.fround(1 / (255 * 32768))))
}

function legacyGrain(phase, k, x, y) {
  const start = phase.starts[k]
  if (start == null) return 0
  const row = (start + y * phase.width) % grainPeriod
  return grainByte(((row < 0 ? row + grainPeriod : row) + x) & 16383)
}

// An 8.8 component is truncated before applying the noise or expanding
// to a Photoshop word. Float data instead receives a positive increment
// in linear light. Keep enough precision for the return trip through the
// view curve, in particular next to black and above nominal white.
function classicPixels(fill, b, bounds, doc, phase) {
  const { values, transparent } = classicPaintTable(fill, doc)
  const position = gradientIndex(fill, bounds)
  const { ox, oy } = gradientAxis(fill, bounds, fill.style === 'linear')
  const gray = doc.mode === 'Grayscale'
  const hdr = doc.depth === 32
  const data = hdr ? new Float64Array(b.w * b.h * 4) : new Float32Array(b.w * b.h * 4)
  const grain = fill.dither && !phase &&
    [0, 1, 2, -6].map((k) => gradientGrain(fill.noisePreSeed, k))
  for (let y = b.y, i = 0; y < b.y + b.h; y++) {
    for (let x = b.x; x < b.x + b.w; x++, i += 4) {
      const j = 4 * position(x, y)
      for (let k = 0; k < 4; k++) {
        if (k === 3 && !transparent) {
          data[i + k] = 1
          continue
        }
        const plate = gray && k < 3 ? 0 : k
        const v = values[j + plate]
        const n = phase
          ? legacyGrain(phase, plate, x, y)
          : grain ? grain[plate](x - ox, y - oy) : hdr ? 0 : 128
        if (hdr) {
          const light = floatGrain(v, n)
          data[i + k] = k === 3 ? light : encodeLinear(light)
        } else if (doc.depth === 16) {
          const word = Math.floor((v * 128) / 255 + n / 256)
          data[i + k] = word / 32768
        } else data[i + k] = ((v + n) >> 8) / 255
      }
    }
  }
  return data
}

export function gradientPixels(fill, b, bounds, doc, effect = false, phase) {
  if (!effect && fill.type === 'solid' && fill.colorStops?.length &&
      (fill.interpolationMethod || fill.method || 'classic') === 'classic' &&
      (doc?.mode === 'RGB' || doc?.mode === 'Grayscale') &&
      (!fill.dither || fill.noisePreSeed != null || phase))
    return classicPixels(fill, b, bounds, doc, phase)
  const data = new Float32Array(b.w * b.h * 4)
  const lut = gradientSamples(fill, doc, effect)
  const gradient = fill.gradient || fill
  const noiseBytes = doc?.depth === 8 && !fill.dither && gradient.type === 'noise'
  const position = gradientIndex(fill, bounds)
  if (b.ink && lut.inks) data.black = new Float32Array(b.w * b.h)
  const steps = doc?.depth === 32 ? Infinity : doc?.depth === 16 ? 32768 : 255
  for (let y = 0, i = 0; y < b.h; y++) {
    for (let x = 0; x < b.w; x++, i += 4) {
      const j = position(b.x + x, b.y + y) * 4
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
        } else if (noiseBytes) {
          // The non-dithered ramp goes through 8.8 before byte rounding.
          // Normalizing the fractional word as float32 can lose ties.
          for (let k = 0; k < 3; k++) data[i + k] = Math.round(Math.round(lut[j + k] * 65280) / 256) / 255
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
  // HDR swatches have already gone from a linear descriptor to the
  // editor's view curve. An intermediate float32 view value can lose
  // a native mantissa bit on the way back, even on fully opaque fills.
  const hdr = doc?.depth === 32
  const a = hdr ? new Float64Array(b.w * b.h * 4) : new Float32Array(b.w * b.h * 4)
  if (doc?.mode === 'Grayscale' && c && typeof c === 'object') c = grayStop(doc, c)
  let [r, g, k, black] = doc && b.ink ? shapeDevice(doc, c)
    : hdr && c?.fr != null ? [c.fr, c.fg, c.fb] : rgb(c)
  // Resolve descriptor swatches before mixing coverage. Fractional
  // channel values are retained in the file and the editable color.
  if (doc?.depth === 8 && !b.ink) {
    r = Math.round(r * 255) / 255
    g = Math.round(g * 255) / 255
    k = Math.round(k * 255) / 255
  } else if (doc?.depth === 16 && !b.ink) {
    r = shapeSample(r, 16)
    g = shapeSample(g, 16)
    k = shapeSample(k, 16)
  }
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
// The gradient runs across the complete stroked shape. With a miter,
// simply growing the path box by the line width shortens oblique axes.
// Preserve fractional extrema until gradientAxis truncates the endpoints.
export function gradientPaintBounds(l, doc) {
  const box = paintBounds(l, doc)
  const st = l.vectorStroke
  const paths = l.vectorMask?.paths
  if (!st?.strokeEnabled || !paths?.length || st.lineAlignment === 'inside' ||
      st.lineDashSet?.length || paths.some(p => p.open)) return box
  const radius = unitPixels(st.lineWidth, doc) * (st.lineAlignment === 'outside' ? 1 : 0.5)
  if (!(radius > 0) || !Number.isFinite(radius)) return box
  const extension = inset(box, -radius)
  if (paths.length !== 1 || (st.lineJoinType && st.lineJoinType !== 'miter') ||
      ['subtract', 'intersect'].includes(paths[0].operation)) return extension
  const offset = polygonInset(paths[0], -radius)
  if (!offset) return extension
  const limit = radius * (st.miterLimit ?? 100)
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
  for (let i = 0; i < paths[0].knots.length; i++) {
    const p = paths[0].knots[i].points
    const u = offset.coords[2 * i], v = offset.coords[2 * i + 1]
    if (Math.hypot(u - p[2], v - p[3]) > limit) return extension
    x = Math.min(x, u)
    y = Math.min(y, v)
    right = Math.max(right, u)
    bottom = Math.max(bottom, v)
  }
  return { x, y, w: right - x, h: bottom - y }
}
export function fillPixels(fill, l, b, doc, effect = false) {
  if (!fill) return null
  if (fill.type === 'color' || (fill.color && !fill.gradient))
    return colorPixels(fill.color, b, 1, effect ? null : doc)
  if (fill.type === 'pattern' || fill.pattern) {
    const origin = effect
      ? l.referencePoint || (fill.align === false ? boxFor(0, 0, doc.width, doc.height) : paintBounds(l, doc))
      : patternOrigin(l, fill)
    return patternPixels(fill, b, origin, doc, effect, !!legacySampling(doc, l, fill))
  }
  if (fill.gradient || fill.type === 'solid' || fill.type === 'noise') {
    const bounds = fill.align === false ? boxFor(0, 0, doc.width, doc.height) : gradientPaintBounds(l, doc)
    const hint = l.floatGradientPhase
    const phase = hint && hint.fill === fill && doc.width === hint.width && doc.height === hint.height &&
      doc.depth === 32 && hint.mode === doc.mode && !l.vectorMask?.paths?.length ? hint : null
    const ramp = gradientPixels(fill, b, bounds, doc, effect, phase)
    // An opacity dither is applied to the paint before the outline and
    // mask partition the shape. Only the parameters belong to the view.
    const source = l.gradientPhase
    if (!effect && source?.opacity && source.redraw && source.fill === fill &&
        source.path === l.vectorMask && source.stroke === l.vectorStroke &&
        source.left === l.left && source.top === l.top && doc.depth === 8 && doc.mode === 'RGB') {
      const { stride, phase: start } = source.output
      for (let j = 0, i = 3; i < ramp.length; i += 4, j++) {
        const x = b.x + j % b.w - l.left
        const y = b.y + Math.floor(j / b.w) - l.top
        if (x < 0 || y < 0 || x >= source.width || y >= source.height) continue
        const grain = grainByte((start + y * stride) % grainPeriod + x)
        ramp[i] = Math.floor(ramp[i] * 255 + grain / 256) / 255
      }
    }
    return ramp
  }
  return null
}
