// Gradient maps keep device-color stops in grdm. Convert only fresh
// swatches on edit. Foreign records are resolved without changing the layer.
import { clamp01 } from './blend.js'
import {
  rgb,
  toLinear,
  toSRGB,
  rgbToLab,
  labToRgb,
  linearToXyzD50,
  xyzD50ToLinear,
  labToXyzD50,
  xyzD50ToLab,
  linearToOKLab,
  oklabToLinear,
} from './colors.js'
import { workingLight, sample } from './working-light.js'
import { processCodec } from './process-pixels.js'
import { inkLight } from './ink-light.js'
import { shapeComponents, shapeSample } from './shape-color.js'

// The integer XYZ ramp has a white-relative code range of 0..32768.
const white = [0.96422, 1, 0.82521]
function xyzRamp(xyz, offset) {
  return xyz.map((v, i) => (Math.floor(32768 * clamp01(v / white[i]) + offset) * white[i]) / 32768)
}
const inkWord = (v) => Math.round(clamp01(v) * 65535) / 257
const ink = (c) => [c.c / 255, c.m / 255, c.y / 255, c.k / 255]
const axis = (v) => (v > 0 ? (v * 127) / 128 : v)
const axisRecord = (v) => Math.round(v * 12800) / (v > 0 ? 12700 : 12800)
const lab = (c) => [c.l, axis(c.a), axis(c.b)]
const display = (v) => Math.max(0, Math.min(255, v))
// A grdm word stores the inverted component. When Photoshop imports it,
// the positive ink amount rounds up to a hundredth of a percent. Apply
// this only to the renderer, leaving the original words untouched.
function mapInk(c) {
  return ink(c).map((v) => Math.ceil((Math.round(v * 65535) * 10000) / 65535) / 10000)
}
function fromInk(doc, values) {
  const out = []
  processCodec(doc).decode(...values, out)
  return out.map((v) => display(v) / 255)
}
export function mapDisplayColor(color, doc) {
  if (!color) return color
  doc ??= { mode: 'c' in color ? 'CMYK' : 'l' in color ? 'Lab' : 'RGB' }
  if (doc.mode === 'CMYK' && 'c' in color) {
    const [r, g, b] = fromInk(doc, ink(color))
    return { r: r * 255, g: g * 255, b: b * 255 }
  }
  if (doc.mode === 'Lab' && 'l' in color) {
    const [r, g, b] = labToRgb(...lab(color))
    return { r: r * 255, g: g * 255, b: b * 255 }
  }
  return color
}
export function nativeMapColor(doc, color) {
  if (!doc || doc.depth === 32 || !color || !['Grayscale', 'Lab', 'CMYK'].includes(doc.mode)) return color
  if (doc.mode === 'CMYK') {
    if ('c' in color) return color
    const v = []
    processCodec(doc).encode(...rgb(color), v)
    return { c: inkWord(v[0]), m: inkWord(v[1]), y: inkWord(v[2]), k: inkWord(v[3]) }
  }
  if (doc.mode === 'Lab') {
    if ('l' in color) return color
    const [l, a, b] = rgbToLab(...rgb(color))
    return { l: Math.round(l * 10000) / 10000, a: axisRecord(a), b: axisRecord(b) }
  }
  if ('k' in color && !('c' in color)) return color
  const y = linearToXyzD50(rgb(color).map(toLinear))[1]
  const gray = sample(workingLight(doc).encode, y)
  return { k: (Math.round((1 - gray) * 10000) * 255) / 10000 }
}

// grdm stores short integer components. A fill or stroke descriptor
// stores a full color per stop. Leave the original record intact and
// resolve the correct values before interpolation.
export function mapSpace(doc, stops, method, vector = false) {
  if (!doc || doc.depth === 32 || !['Grayscale', 'Lab', 'CMYK'].includes(doc.mode)) return
  const colors = stops.map((s) => (vector ? shapeComponents(doc, s.color) : nativeMapColor(doc, s.color)))
  const modern = ['linear', 'perceptual', 'smooth'].includes(method)
  const perceptual = method === 'perceptual' || method === 'smooth'
  if (doc.mode === 'Grayscale') {
    const { decode, encode } = workingLight(doc)
    return {
      values: colors.map((c) => {
        const v = 1 - c.k / 255
        const value = modern ? sample(decode, v) : v
        return [perceptual ? Math.cbrt(value) : value]
      }),
      render(table, i, [v]) {
        const value = perceptual ? v ** 3 : v
        const gray = modern ? sample(encode, value) : value
        table[i] = table[i + 1] = table[i + 2] = gray
      },
    }
  }
  const convert = (xyz) => (perceptual ? linearToOKLab(xyzD50ToLinear(xyz)) : xyz)
  const restore = (color) => (perceptual ? linearToXyzD50(oklabToLinear(color)) : color)
  const codec = processCodec(doc)
  if (doc.mode === 'Lab') {
    // The map is built in 15-bit working coordinates for both depths.
    const neutral = 0.5
    return {
      inks: true,
      values: colors.map((c) => {
        const value = vector ? c : lab(c)
        return modern ? convert(labToXyzD50(...value)) : value
      }),
      render(table, i, v) {
        const [l, a, b] = modern ? xyzD50ToLab(restore(v)) : v
        table.inks[i] = 1 - l
        table.inks[i + 1] = 1 - clamp01((a + 1) * neutral)
        table.inks[i + 2] = 1 - clamp01((b + 1) * neutral)
        table.set(labToRgb(l, a, b), i)
      },
    }
  }
  const out = []
  const process = modern && inkLight(doc)
  function position(c) {
    // Linear and Perceptual read byte swatches even in 16-bit files.
    // Smooth retains fractional components and signed XYZ values.
    const components = vector ? c : mapInk(c)
    const input =
      method === 'smooth'
        ? components
        : components.map((v) => (vector ? 1 - shapeSample(1 - v, 8) : Math.round(v * 255) / 255))
    const xyz = process
      ? process.decodeSwatch(...input, [])
      : linearToXyzD50(fromInk(doc, input).map(toLinear))
    return convert(method === 'smooth' ? xyz : xyzRamp(xyz, 0.5))
  }
  return {
    inks: true,
    values: modern ? colors.map(position) : vector ? colors : colors.map(mapInk),
    render(table, i, v) {
      if (modern) {
        const pcs = restore(v)
        const light = xyzD50ToLinear(method === 'smooth' ? pcs : xyzRamp(pcs, 1e-8))
        const [r, g, b] = light.map((q) => clamp01(toSRGB(q)))
        if (process) {
          process.encode(...light, out)
          for (let j = 0; j < 4; j++) table.inks[i + j] = 1 - out[j]
        } else {
          codec.encode(r, g, b, out)
          table.inks.set(out, i)
        }
        table[i] = r
        table[i + 1] = g
        table[i + 2] = b
      } else {
        table.inks.set(v, i)
        codec.decode(...v, out)
        for (let k = 0; k < 3; k++) table[i + k] = display(out[k]) / 255
      }
    },
  }
}
