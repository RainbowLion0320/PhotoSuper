// Lookup tables are sampled in the document's coordinates. Only the
// presentation copy goes through the monitor transform. Otherwise adding
// a pin can apply the RGB profile twice, or lose a press separation.
import { gradientTable } from './fills.js'
import { gradientFill } from './shape-edit.js'
import { sourceProfile, mapped, mappedFloat } from './color-view.js'
import { sameProfile, profileOf } from './color-profile.js'
import { paintSwatch } from './paint-color.js'
import { parseHex, hexColor } from './colors.js'
import { processCodec } from './process-pixels.js'

function screenTransform(doc) {
  if (!doc || !['RGB', 'Grayscale'].includes(doc.mode) || doc.fixedChannels) return
  const from = sourceProfile(doc)
  if (doc.depth === 32) return mappedFloat(from)
  if (!sameProfile(from, profileOf('srgb'))) return mapped(from)
}

export function workingStop(doc, hex) {
  if (!doc || doc.fixedChannels || !['RGB', 'Grayscale'].includes(doc.mode)) return hex
  return paintSwatch(doc, { screen: hex }).hex
}

export function screenStops(doc, stops) {
  if (!stops?.length) return []
  const display = screenTransform(doc)
  if (!display) return stops.map((s) => s.color)
  const data = new Uint8ClampedArray(stops.length * 4)
  for (const [i, s] of stops.entries()) {
    const { r, g, b } = parseHex(s.color)
    data.set([r, g, b, 255], 4 * i)
  }
  display(data)
  return stops.map((_, i) => hexColor({ r: data[4 * i], g: data[4 * i + 1], b: data[4 * i + 2] }))
}

export function drawRamp(canvas, g, flip = false, doc, map = false) {
  const ctx = canvas.getContext('2d')
  const w = canvas.width,
    h = canvas.height
  const pixels = ctx.createImageData(w, h)
  const fill = gradientFill(g)
  if (map && fill.type === 'solid') {
    fill.gradientType = fill.type
    fill.type = 'gradient map'
  }
  const lut = gradientTable(fill, g.method, map && doc?.depth === 32 ? undefined : doc)
  const codec = map && lut.inks && processCodec(doc)
  const a = pixels.data.subarray(0, w * 4)
  const out = []
  for (let x = 0; x < w; x++) {
    const t = x / Math.max(1, w - 1)
    const j = 4 * Math.round(4096 * (flip ? 1 - t : t))
    if (codec) {
      const v = lut.inks
      codec.decode(v[j], v[j + 1], v[j + 2], v[j + 3], out)
      for (let k = 0; k < 3; k++) a[4 * x + k] = out[k]
    } else for (let k = 0; k < 3; k++) a[4 * x + k] = lut[j + k] * 255
    a[4 * x + 3] = lut[j + 3] * 255
  }
  screenTransform(doc)?.(a)
  for (let y = 1; y < h; y++) pixels.data.set(a, y * w * 4)
  ctx.putImageData(pixels, 0, 0)
  return lut
}
