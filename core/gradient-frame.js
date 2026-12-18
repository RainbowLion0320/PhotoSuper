// Old live shapes can have a separate dither run for their outline
// or the fourth (opacity) channel of a transparent noise gradient.
// Recover the geometry from the layer alone. Accept a phase only if
// it predicts every color byte throughout its whole region.
import { grainByte, grainPeriod } from './blend.js'
import { paintBounds, gradientSamples } from './fills.js'
import { gradientAxis, gradientIndex } from './gradient-grid.js'
import { intersection } from './planes.js'

const fixed = (table, j, k) => Math.round(table[4 * j + k] * 65280)
const frame = (x, y, w, h, thickness) =>
  x < thickness || y < thickness || x >= w - thickness || y >= h - thickness

function parameters(l, doc) {
  const s = l.vectorStroke
  const noise = l.vectorFill.type === 'noise' && l.vectorFill.addTransparency
  if (doc.mode !== 'RGB' || (l.mask && !l.mask.fromVectorData) || l.clipping || !l.canvas ||
      l.forceVector || l.effects || l.opacity !== 1 || (l.fillOpacity ?? 1) !== 1 ||
      l.blendMode !== 'normal' || l.vectorMask?.paths?.length !== 1) return
  const paints = [l.vectorFill]
  let thickness = 0
  if (noise) {
    if (s?.strokeEnabled || l.vectorFill.align === false) return
  } else {
    if (s.lineAlignment !== 'inside' || s.fillEnabled === false || s.lineDashSet?.length ||
        s.opacity !== 1) return
    paints.push(s.content)
    if (paints.some(g => g.type !== 'solid' || g.align === false || g.noisePreSeed != null ||
        !g.colorStops?.length || g.opacityStops?.some(p => p.opacity !== 1) ||
        (g.interpolationMethod || 'classic') !== 'classic')) return
    const { value, units } = s.lineWidth
    thickness = units === 'Pixels' ? value : units === 'Points' ? value * (doc.resolution || 72) / 72 : 0
    if (thickness < 1) return
  }
  const bounds = paintBounds(l, doc)
  const { x, y, w, h } = bounds
  if (![x, y, w, h, thickness].every(Number.isInteger) ||
      w - 2 * thickness < 16 || h - 2 * thickness < 16 || x < 0 || y < 0 ||
      x + w > doc.width || y + h > doc.height || l.canvas.width > 1024 ||
      l.canvas.height > 1024 || w * h > 262144) return
  return { bounds, thickness, paints, noise }
}

// A transformed radial fill can retain a rounded angle/scale pair that
// no longer reproduces its integer radius. For a monotonic channel,
// invert the one-byte dither interval at each pixel. Only use a radius
// when the intersection admits a single integer squared length.
function radiusOf(fill, box, t, table, pixels) {
  const { ox, oy, vx, vy } = gradientAxis(fill, box, false)
  const size = vx * vx + vy * vy
  let lo = 0.75 * size, hi = 1.25 * size
  const { x, y, w, h } = box
  for (let k = 0; k < 3; k++) {
    const delta = fixed(table, 4096, k) - fixed(table, 0, k)
    if (Math.abs(delta) < 64 * 256) continue
    const sign = Math.sign(delta)
    const values = Int32Array.from({ length: 4097 }, (_, j) =>
      sign * fixed(table, fill.reverse ? 4096 - j : j, k) * (fill.reverse ? -1 : 1))
    if (values.some((v, j) => j && v < values[j - 1])) continue
    let samples = 0
    function lowerBound(v) {
      let a = 0, b = values.length
      while (a < b) {
        const mid = (a + b) >>> 1
        if (values[mid] < v) a = mid + 1
        else b = mid
      }
      return a
    }
    for (let row = t; row < h - t; row++) {
      for (let col = t; col < w - t; col++) {
        const value = pixels[4 * (row * w + col) + k] * 256 * (fill.reverse ? -sign : sign)
        const first = lowerBound(value - 255), end = lowerBound(value + 256)
        if (!first || end >= 4097 || first === end) continue
        const square = ((x + col - ox) ** 2 + (y + row - oy) ** 2) * 4096 ** 2
        lo = Math.max(lo, square / (end * end))
        hi = Math.min(hi, square / (first * first))
        if (lo >= hi) return
        samples++
      }
    }
    if (samples >= 256 && Math.floor(lo) + 1 === Math.floor(hi)) return Math.floor(hi)
  }
}

function paint(paints, box, tables, radius) {
  const index = paints.map((g, k) => gradientIndex(g, box, k ? undefined : radius))
  return (x, y, edge, k) => fixed(tables[edge], index[edge](x, y), k)
}

function phaseByte(phase, x, y, stride) {
  const start = phase + y * stride
  // On the wrap row the old scan converter still reads the tail.
  return grainByte((start ? start % grainPeriod || grainPeriod : 0) + x)
}

export function detectFramedRamp(doc, l, fit, remaining) {
  const info = parameters(l, doc)
  if (!info) return
  const { bounds, thickness, paints, noise } = info
  const { x, y, w, h } = bounds
  if (w * h > remaining.pixels) return
  remaining.pixels -= w * h
  const dx = x - l.left, dy = y - l.top, stride = l.canvas.width
  const input = l.canvas.getContext('2d').getImageData(dx, dy, w, h).data
  const output = doc.composite.getContext('2d').getImageData(x, y, w, h).data
  // Only an intact, pixel-aligned rectangle qualifies. No inference
  // across rounded corners, partially covered pixels or clipped borders.
  if (!noise) {
    for (let i = 3; i < input.length; i += 4)
      if (input[i] !== 255 || output[i] !== 255) return
  }
  const tables = paints.map(g => gradientSamples(g, doc, !noise))
  const radius = paints[0].style === 'radial' && !paints[0].aspectRatio
    ? radiusOf(paints[0], bounds, thickness, tables[0], input) : undefined
  const sample = paint(paints, bounds, tables, radius)
  const phases = []
  for (const layer of [input, output]) {
    // Keep fixed and dithered samples separate, checking both. A
    // constant channel needs no seed, e.g. pure red along an outline.
    const seeds = []
    for (let k = 0; k < (noise ? 4 : 3); k++) {
      const samples = [[], []]
      for (let j = 0; j < w * h; j++) {
        const u = j % w, v = Math.floor(j / w)
        const edge = Number(frame(u, v, w, h, thickness))
        const q = sample(u + x, v + y, edge, k)
        // Only a visible difference can vote on a partially covered pixel.
        const alpha = k === 3 ? 255 : layer[4 * j + 3]
        const low = Math.round((q >> 8) * alpha / 255)
        const high = Math.round(Math.ceil(q / 256) * alpha / 255)
        const color = Math.round(layer[4 * j + k] * alpha / 255)
        if (color !== low && color !== high) return
        if (low !== high) samples[edge].push({
          x: dx + u, y: dy + v, threshold: 256 - (q & 255), high: color !== low,
        })
      }
      for (let edge = 0; edge < 2; edge++) {
        const rows = samples[edge]
        if (!rows.length) continue
        const result = fit(rows, stride, new Map(), stride, 32, true, true)
        if (!result || rows.some(p =>
          (phaseByte(result.phase, p.x, p.y, stride) >= p.threshold) !== p.high)) return
        seeds[edge * 3 + k] = result.phase
      }
    }
    phases.push(seeds)
  }
  l.gradientPhase = {
    framed: true, bounds, thickness, noise, phases, radius, stride, canvas: l.canvas, path: l.vectorMask,
    stroke: l.vectorStroke, fill: l.vectorFill, left: l.left, top: l.top,
  }
}

export function paintFramedRamp(src, doc, l, b, source) {
  if (doc.mode !== 'RGB' || source.path !== l.vectorMask || source.stroke !== l.vectorStroke ||
      source.left !== l.left || source.top !== l.top || (l.forceVector && !source.redraw)) return src
  const { bounds, thickness, noise, phases, radius, stride } = source
  const box = intersection(bounds, b)
  if (!box) return src
  const paints = noise ? [l.vectorFill] : [l.vectorFill, l.vectorStroke.content]
  const sample = paint(paints, bounds, paints.map(g => gradientSamples(g, doc, !noise)), radius)
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      const j = 4 * ((y - b.y) * b.w + x - b.x)
      if (!noise && src[j + 3] !== 1) continue
      const edge = Number(frame(x - bounds.x, y - bounds.y, bounds.w, bounds.h, thickness))
      const alpha = Math.round(255 * src[j + 3])
      for (let k = 0; k < (noise ? 4 : 3); k++) {
        const channel = edge * 3 + k
        if (phases[1][channel] == null || phases[0][channel] == null) continue
        const q = sample(x, y, edge, k)
        const at = (seed) => (q + phaseByte(seed, x - l.left, y - l.top, stride)) >> 8
        const weight = k === 3 ? 255 : alpha
        if (source.redraw || Math.round(src[j + k] * weight) === Math.round(at(phases[0][channel]) * weight / 255))
          src[j + k] = at(phases[1][channel]) / 255
      }
    }
  }
  return src
}
