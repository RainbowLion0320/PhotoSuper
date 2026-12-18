// A cached vector layer and its parent can have different transparency
// dithers. Resolve the two seeds independently, including when a frame
// hides part of the fill. Keep only the two scalar phases and strides.
import { grainByte, grainPeriod } from './blend.js'
import { rgb } from './colors.js'
import { shapeTile } from './shape-paint.js'
import { gradientPixels, gradientPaintBounds } from './fills.js'
import { maskPlane, intersection } from './planes.js'
import { strokeCoverage } from './style-distance.js'
import { cornerCoverage, splitDitheredEdge, insetUnchanged } from './outline-paint.js'
import { straightData, capturedData } from './precision.js'

function paints(l, generated = false) {
  const fill = l.vectorFill
  const edge = l.vectorStroke?.strokeEnabled && l.vectorStroke
  if (fill.type !== 'solid' || fill.noisePreSeed != null || !fill.colorStops?.length ||
      (fill.interpolationMethod && fill.interpolationMethod !== 'classic') ||
      !l.vectorMask?.paths?.length || l.vectorMask.disable || (!generated && (l.forceVector || !l.canvas)) ||
      l.mask || l.clipping || l.opacity !== 1 || (l.fillOpacity ?? 1) !== 1 || l.blendMode !== 'normal') return
  const ink = rgb(fill.colorStops[0].color)
  if (fill.colorStops.some((s) => rgb(s.color).some((v, k) => v !== ink[k]))) return
  if (!edge) return { ink }
  if (edge.fillEnabled === false || edge.content?.type !== 'color' || edge.opacity !== 1 ||
      edge.lineDashSet?.length || edge.lineWidth?.units !== 'Pixels' ||
      !['outside', 'inside'].includes(edge.lineAlignment)) return
  // At least one full-contrast channel is needed to recover the
  // unmodified stroke contribution from the native layer color.
  const border = rgb(edge.content.color)
  const channel = ink.findIndex((v, k) => Math.abs(v - border[k]) === 1)
  if (channel < 0) return
  const expansion = edge.lineAlignment === 'outside' ? Math.ceil(edge.lineWidth.value) : 0
  return { ink, border, channel, expansion }
}

function planes(doc, l, box, paint) {
  const bounds = l.vectorFill.align === false
    ? { x: 0, y: 0, w: doc.width, h: doc.height }
    : gradientPaintBounds(l, doc)
  const mask = maskPlane({ ...l, forceVector: true, maskDomain: doc }, box)
  const ramp = gradientPixels(l.vectorFill, box, bounds, doc)
  return { mask, ramp }
}

// Return the alpha of an isolated shape on transparency after its
// frame. A fully hidden sample cannot vote for a phase.
function frameAlpha(l, mask, box) {
  const frames = l.effects?.disabled ? [] :
    l.effects?.stroke?.filter((e) => e.enabled !== false && e.present !== false)
  if (!frames?.length) return (_, a) => a
  const e = frames[0]
  const width = e.size?.value
  if (frames.length !== 1 || e.overprint || e.size?.units !== 'Pixels' || !(width > 0) ||
      e.opacity !== 1 || e.blendMode !== 'normal') return
  if (e.position === 'outside') return (j, a) => Math.round(a + 255 * (1 - mask[j]))
  const center = e.position === 'center'
  const inside = strokeCoverage(mask, box.w, box.h, center ? -width / 2 : -width, center)
  if (center) {
    const outside = strokeCoverage(mask, box.w, box.h, width / 2, true)
    return (j, a) => Math.round(a + (255 - a) * (outside[j] - inside[j]))
  }
  return (j, a) => Math.round(255 * (mask[j] - inside[j]) + a * inside[j] / mask[j])
}

function rim(paint, alpha, color) {
  return Math.round(alpha * Math.abs(color - paint.ink[paint.channel]))
}

function opacity(parameters, x, y, value) {
  const row = (parameters.phase + y * parameters.stride) % grainPeriod
  return Math.floor(value + grainByte(row + x) / 256)
}

export function detectOpacityPhase(doc, l, fit, remaining) {
  const paint = paints(l)
  if (!paint) return
  const { width: w, height: h } = l.canvas
  if (w < 8 || h < 8 || w > 512 || h > 512 || w * h > remaining.pixels) return
  remaining.pixels -= w * h
  const box = { x: l.left, y: l.top, w, h }
  const { mask, ramp } = planes(doc, l, box, paint)
  if (!mask) return
  const resolve = frameAlpha(l, mask, box)
  if (!resolve) return
  const layer = l.canvas.getContext('2d').getImageData(0, 0, w, h).data
  const merged = doc.composite.getContext('2d').getImageData(l.left, l.top, w, h).data
  const local = [], visible = []
  for (let j = 0, i = 3; j < mask.length; j++, i += 4) {
    if (!mask[j]) continue
    const value = 255 * ramp[i], low = Math.floor(value), frac = value - low
    if (frac < 0.12 || frac > 0.88) continue
    const edge = paint.border ? rim(paint, layer[i], layer[i - 3 + paint.channel] / 255) : 0
    const area = paint.border ? 1 - edge / 255 : mask[j]
    const a = Math.round(low * area) + edge, b = Math.round((low + 1) * area) + edge
    if (a === b || (layer[i] !== a && layer[i] !== b)) continue
    const point = { x: j % w, y: Math.floor(j / w), threshold: Math.ceil((1 - frac) * 256) }
    local.push({ ...point, high: layer[i] === b })
    const from = resolve(j, a), to = resolve(j, b)
    if (from !== to && (merged[i] === from || merged[i] === to))
      visible.push({ ...point, high: merged[i] === to })
  }
  const input = fit(local, w, new Map(), null, 48)
  if (!input) return
  const output = fit(visible, w, new Map(), null, 48)
  if (!output || (output.phase === input.phase && output.stride === input.stride)) return
  l.gradientPhase = {
    opacity: true, input, output, canvas: l.canvas, fill: l.vectorFill,
    width: w, height: h,
    path: l.vectorMask, stroke: l.vectorStroke, left: l.left, top: l.top,
  }
}

// A live redraw has no source pixels. Rebuild the layer phase from its
// own editable path, then apply the separate document phase. Regenerating
// a one-pixel margin keeps corner estimates independent of tile edges.
export function redrawOpacityPhase(doc, l, b) {
  const phase = l.gradientPhase
  if (!phase?.redraw || !phase.opacity || !phase.input || !phase.output ||
      phase.fill !== l.vectorFill || phase.stroke !== l.vectorStroke || phase.path !== l.vectorMask ||
      phase.left !== l.left || phase.top !== l.top || doc.depth !== 8 || doc.mode !== 'RGB' ||
      l.vectorStroke?.lineAlignment !== 'outside' || !paints(l, true)) return
  const bounds = { x: l.left, y: l.top, w: phase.width, h: phase.height }
  const region = intersection(bounds, { x: b.x - 1, y: b.y - 1, w: b.w + 2, h: b.h + 2 })
  if (!region) return
  const layer = { ...l, gradientPhase: { ...phase, output: phase.input } }
  const values = shapeTile(doc, layer, { ...region, layerPaint: true })
  const image = {
    width: region.w, height: region.h, left: region.x, top: region.y,
    data: Uint8ClampedArray.from(values, v => Math.round(v * 255)),
  }
  const out = new Float32Array(b.w * b.h * 4)
  const clip = intersection(b, region)
  if (clip) for (let y = clip.y; y < clip.y + clip.h; y++) {
    const i = 4 * ((y - region.y) * region.w + clip.x - region.x)
    const o = 4 * ((y - b.y) * b.w + clip.x - b.x)
    out.set(values.subarray(i, i + 4 * clip.w), o)
  }
  return paintOpacityPhase(out, doc, l, b, phase, image)
}

export function paintOpacityPhase(src, doc, l, b, source, generated) {
  if (source.path !== l.vectorMask || source.stroke !== l.vectorStroke || doc.mode !== 'RGB' ||
      source.left !== l.left || source.top !== l.top) return src
  const domain = generated || l.canvas
  const x0 = generated?.left ?? l.left, y0 = generated?.top ?? l.top
  const box = intersection(b, { x: x0, y: y0, w: domain.width, h: domain.height })
  const paint = box && paints(l, !!generated)
  if (!paint) return src
  const { mask, ramp } = planes(doc, l, box, paint)
  if (!mask) return src
  const outline = paint.border && l.vectorStroke.lineWidth.value <= 1 &&
    !l.vectorMask.paths.some((row) => row.open)
  const image = outline && (generated || straightData(l.canvas) || capturedData(l.canvas) ||
    l.canvas.getContext('2d').getImageData(0, 0, l.canvas.width, l.canvas.height))
  for (let j = 0; j < mask.length; j++) {
    if (!mask[j]) continue
    const x = box.x + j % box.w, y = box.y + Math.floor(j / box.w)
    const value = ramp[j * 4 + 3] * 255
    const initial = opacity(source.input, x - l.left, y - l.top, value)
    const current = opacity(source.output, x - l.left, y - l.top, value)
    const p = ((y - b.y) * b.w + x - b.x) * 4
    const corner = image && initial !== current
      ? cornerCoverage(image, x - x0, y - y0, paint.border) : undefined
    if (outline && paint.expansion === 1 && mask[j] < 1 &&
        splitDitheredEdge(src, p, paint, Math.round(mask[j] * 255), initial, current, corner)) continue
    if (initial === current) continue
    const a = Math.round(src[p + 3] * 255)
    const edge = paint.border ? rim(paint, a, src[p + paint.channel]) : 0
    const area = paint.border ? 1 - edge / 255 : mask[j]
    // Preserve painted overrides, holes and any other shape coverage
    // that the layer's own independent dither cannot explain.
    if (Math.round(initial * area) + edge !== a) continue
    let matches = true
    for (let k = 0; k < 3; k++) {
      const expected = (a - edge) * paint.ink[k] + (edge ? edge * paint.border[k] : 0)
      if (Math.abs(src[p + k] * a - expected) > 1) matches = false
    }
    if (!matches) continue
    const alpha = Math.round(current * area) + edge
    if (alpha === a) continue
    if (edge && !paint.expansion && mask[j] === 1 && corner !== undefined &&
        insetUnchanged(src, p, paint, edge, initial, current, corner)) continue
    const weight = alpha ? Math.round(255 * edge / alpha) / 255 : 0
    for (let k = 0; k < 3; k++)
      src[p + k] = weight ? paint.ink[k] * (1 - weight) + paint.border[k] * weight : paint.ink[k]
    src[p + 3] = alpha / 255
  }
  return src
}
