import { surface, check, maxCanvasPixels, maxCanvasSide } from './surface.js'
import { boxFor, intersection, pathPlane, maskPlane, tracePath } from './planes.js'
import { resolveOuterEdge } from './outline-paint.js'
import { rgb } from './colors.js'
import { filePathMask, pathBounds } from './paths.js'
import { strokePlane } from './vector-stroke.js'
import { pixelAlignment } from './vector-align.js'
import { curvedStroke } from './bezier-stroke.js'
import { vectorCoverage } from './vector-raster.js'
import { strokeDashes } from './stroke-pattern.js'
import { fillPixels, gradientPixels, gradientPaintBounds, paintBounds } from './fills.js'
import { visibleMaskBox } from './mask-bounds.js'
import { clamp01 } from './blend.js'
import { separatedMode, separate, attachProcess, processCodec, showInks } from './process-pixels.js'
import { maxSample, sampleType } from './channel-bytes.js'
import {
  attachData, needsStraightAlpha, normalizedOutput, quantizeTile, decodeLinear, encodeLinear,
} from './precision.js'

import { dashPixels, unitPixels } from './units.js'
export { unitPixels }
function rectFor(doc, l, stroke) {
  const path = l.vectorMask,
    m = l.mask
  // A pixel-masked fill without a vector path covers the document, but its
  // PSD compatibility raster only needs to cover visible mask pixels. Keep
  // the mask as a separate channel, including its original soft coverage.
  if (
    stroke &&
    l.vectorFill &&
    !path &&
    m?.canvas &&
    m.defaultColor === 0 &&
    !m.disabled &&
    !m.fromVectorData &&
    !m.userMaskFeather &&
    (m.userMaskDensity ?? 1) === 1 &&
    !l.layerMaskAsGlobalMask
  )
    return visibleMaskBox(m) || boxFor(m.left || 0, m.top || 0, m.canvas.width, m.canvas.height)
  const b = pathBounds(path?.paths)
  const clip =
    path?.invert || path?.disable || path?.paths?.[0]?.operation === 'subtract' || m?.vectorMaskDensity < 1
  if (!b || clip) return boxFor(0, 0, doc.width, doc.height)
  const s = l.vectorStroke
  const side =
    path?.paths?.some((p) => p.open) && s?.lineAlignment === 'inside'
      ? 'center'
      : s?.lineAlignment || 'center'
  const margin =
    stroke && s?.strokeEnabled
      ? unitPixels(s.lineWidth, doc) * (side === 'center' ? 0.5 : side === 'outside' ? 1 : 0)
      : 0
  const pad =
    1 +
    Math.ceil(
      (m?.vectorMaskFeather || 0) * 3 +
        margin * (s?.lineJoinType === 'miter' ? Math.min(8, Math.max(1, s?.miterLimit || 4)) : 1.5),
    )
  const x = Math.floor(b.x + 0.00001), y = Math.floor(b.y + 0.00001)
  const w = Math.ceil(b.x + b.w - 0.00001) - x, h = Math.ceil(b.y + b.h - 0.00001) - y
  // A full-width rectangle may already occupy the entire canvas budget.
  // Drop only the empty guard ring. Never trim a stroke, a feather or
  // content that the author positioned outside the document.
  const width = w + 2 * pad, height = h + 2 * pad
  if (pad === 1 && (width > maxCanvasSide || height > maxCanvasSide || width * height > maxCanvasPixels))
    return boxFor(x, y, Math.max(1, w), Math.max(1, h))
  return boxFor(x - pad, y - pad, Math.max(1, width), Math.max(1, height))
}
function* tiles(bounds) {
  for (let y = 0; y < bounds.h; y += 384)
    for (let x = 0; x < bounds.w; x += 384) {
      const w = Math.min(384, bounds.w - x),
        h = Math.min(384, bounds.h - y)
      yield [boxFor(x, y, w, h), boxFor(bounds.x + x, bounds.y + y, w, h)]
    }
}
function maskAt(l, b) {
  const v = l.vectorMask
  if (!v?.paths?.length || v.disable) return null
  const m = l.mask
  if (m?.vectorMaskFeather || m?.vectorMaskDensity != null)
    return maskPlane(
      {
        vectorMask: v,
        mask: {
          disabled: true,
          vectorMaskDensity: m.vectorMaskDensity,
          vectorMaskFeather: m.vectorMaskFeather,
        },
      },
      b,
    )
  return pathPlane(v, b)
}
export function maskCache(d, l, composite = false) {
  const bounds = rectFor(d, l, false)
  l = { ...l, vectorMask: filePathMask(l.vectorMask, d) }
  const { x: left, y: top, w, h } = bounds
  const canvas = surface(w, h),
    ctx = canvas.getContext('2d')
  const precise = d.depth > 8 ? normalizedOutput(w, h, d.depth) : null
  const pathTransform = pixelAlignment(l, d)
  for (const [tile, b] of tiles(bounds)) {
    if (pathTransform) b.pathTransform = pathTransform
    const mask = composite
      ? maskPlane({ ...l, canvas: null, forceVector: true, maskDomain: d }, b)
      : pathPlane(l.vectorMask, b, d)
    const im = ctx.createImageData(b.w, b.h)
    for (let p = 0, i = 0; i < im.data.length; i += 4, p++) {
      const c = mask ? mask[p] : 1
      im.data[i] = im.data[i + 1] = im.data[i + 2] = Math.round(c * 255)
      im.data[i + 3] = 255
      if (precise) {
        const k = 4 * ((tile.y + Math.floor(p / b.w)) * w + tile.x + (p % b.w))
        const max = d.depth === 32 ? 1 : 65535
        precise.data[k] = precise.data[k + 1] = precise.data[k + 2] = d.depth === 32 ? c : Math.round(c * max)
        precise.data[k + 3] = max
      }
    }
    ctx.putImageData(im, tile.x, tile.y)
  }
  if (precise) attachData(canvas, precise)
  return { canvas, left, top, right: left + w, bottom: top + h, defaultColor: l.vectorMask?.invert ? 255 : 0 }
}
// A sided stroke follows the resolved outline. Its dash run starts at
// the right end of the bottom edge, while a centered stroke follows the
// original knot order. Only rotate the drawing copy, never the PSD path.
function contour(path) {
  const knots = path.knots
  const hole = path.operation === 'subtract'
  let start = 0,
    area = 0
  for (let i = 0; i < knots.length; i++) {
    const a = knots[i].points,
      b = knots[start].points
    const next = knots[(i + 1) % knots.length].points
    area += a[2] * next[3] - a[3] * next[2]
    const delta = a[3] - b[3] || a[2] - b[2]
    if (hole ? delta < 0 : delta > 0) start = i
  }
  if (area < 0 !== hole) {
    return {
      ...path,
      knots: knots.map((_, i) => {
        const knot = knots[(start + knots.length - i) % knots.length]
        const [a, b, x, y, c, d] = knot.points
        return { ...knot, points: [c, d, x, y, a, b] }
      }),
    }
  }
  return start ? { ...path, knots: knots.slice(start).concat(knots.slice(0, start)) } : path
}
function strokeCoverage(d, l, b, area, maskPlane) {
  const st = l.vectorStroke
  const width = unitPixels(st.lineWidth, d)
  if (!st.strokeEnabled || width <= 0 || !l.vectorMask?.paths?.length) return null
  const c = surface(b.w, b.h),
    g = c.getContext('2d')
  g.translate(-b.x, -b.y)
  const pos = st.lineAlignment || 'center'
  g.lineJoin = st.lineJoinType || 'miter'
  g.lineCap = st.lineCapType || 'butt'
  g.miterLimit = st.miterLimit ?? 100
  const offset = unitPixels(st.lineDashOffset, d)
  g.lineDashOffset = offset
  const dashValues = dashPixels(st, d)
  const buffer = new Float32Array(b.w * b.h)
  for (const open of [false, true]) {
    const paths = l.vectorMask.paths.filter((p) => !!p.open === open)
    if (!paths.length) continue
    g.clearRect(b.x, b.y, b.w, b.h)
    const center = open || pos === 'center'
    g.lineWidth = width * (center ? 1 : 2)
    const usePath =
      !l.mask?.vectorMaskFeather &&
      (l.mask?.vectorMaskDensity ?? 1) === 1 &&
      !l.vectorMask.invert &&
      !l.vectorMask.paths.some((p) => p.open)
    const native = strokePlane(
      paths,
      b,
      g.lineWidth / 2,
      st,
      dashValues,
      offset,
      center,
      usePath ? maskPlane : null,
    )
    if (native) {
      if (native.silhouette) buffer.silhouette = native.silhouette
      for (let i = 0; i < buffer.length; i++) {
        const a = area?.[i] ?? 1
        const mask = center ? 1 : pos === 'inside' ? a : 1 - a
        buffer[i] += native[i] * mask * (1 - buffer[i])
      }
      continue
    }
    const dash = strokeDashes(dashValues, st.lineCapType, center) || []
    g.setLineDash(dash)
    if (dash.length) {
      // The dash phase carries across closed contours, including holes.
      // Canvas normally resets it at every moveTo.
      const period = dash.reduce((a, b) => a + b, 0) * (dash.length % 2 ? 2 : 1)
      let phase = offset
      for (const path of paths) {
        g.beginPath()
        g.lineDashOffset = phase
        const length = tracePath(g, center ? path : contour(path), true)
        g.stroke()
        phase = (phase + length) % period
      }
    } else {
      g.beginPath()
      for (const path of paths) tracePath(g, path)
      g.stroke()
    }
    const coverage = g.getImageData(0, 0, b.w, b.h).data
    for (let i = 0; i < buffer.length; i++) {
      const a = area?.[i] ?? 1
      const mask = center ? 1 : pos === 'inside' ? a : 1 - a
      const t = (coverage[4 * i + 3] / 255) * mask
      buffer[i] += t * (1 - buffer[i])
    }
  }
  return buffer
}

function strokeDomain(d, l, b) {
  const s = l.vectorStroke
  const border = curvedStroke(l, d)
  const pathTransform = pixelAlignment(l, d, border)
  if (pathTransform) b = { ...b, pathTransform }
  const mask = maskAt(l, b.typeDoc ? b : { ...b, typeDoc: d })
  const sided = mask && s?.strokeEnabled && !l.vectorMask.paths.some((p) => p.open)
  const inside = sided && s.lineAlignment === 'inside'
  const outside = sided && s.lineAlignment === 'outside'
  if (border && sided) {
    // The rasterizer sees the fill and the complete border as separate
    // paths. Union them on the subpixel grid before separating the
    // paints. Clipping the border by the old mask would lose edge pixels.
    const outline = vectorCoverage(border, b)
    const silhouette = outline && vectorCoverage(l.vectorMask.paths.concat(border), b)
    if (silhouette) {
      outline.silhouette = silhouette
      outline.sided = true
      return { mask, inside: false, outside, coverage: outline }
    }
  }
  const coverage = s?.strokeEnabled && strokeCoverage(d, l, b, inside ? null : mask, mask)
  // A separately rasterized dash has absolute coverage. Its silhouette
  // already includes the fill. Multiplying by the mask again clips it.
  return { mask, inside: inside && !coverage?.silhouette, outside, coverage }
}

// A frame tracks the geometric silhouette even where the stroke or
// the shape fill is translucent. Keep a separate pixel mask effective.
export function outlineSilhouette(d, l, b) {
  const { mask, inside, outside, coverage } = strokeDomain(d, l, b)
  if (!coverage) return null
  const paint = l.vectorStroke.fillEnabled !== false
  const user = l.effectMaskPart === 'vector' ? null : maskPlane(l, b, 'user')
  for (let j = 0; j < coverage.length; j++) {
    const area = mask?.[j] ?? 1
    const edge = coverage[j]
    const center = paint
      ? coverage.silhouette
        ? Math.max(0, coverage.silhouette[j] - edge)
        : area * (outside ? 1 : 1 - edge)
      : 0
    const total = center + edge * (inside ? area : 1)
    coverage[j] = Math.min(1, total) * (user?.[j] ?? 1)
  }
  return coverage
}

function outlinePaint(l, d, region) {
  const g = l.vectorFill
  if (g.type === 'color') return { ink: rgb(g.color), level: 255 }
  if (g.type !== 'solid' || !g.colorStops?.length ||
      (g.interpolationMethod || 'classic') !== 'classic') return
  const ink = rgb(g.colorStops[0].color)
  if (g.colorStops.some(s => rgb(s.color).some((v, k) => v !== ink[k]))) return
  const opacity = g.opacityStops?.[0]?.opacity ?? 1
  if (!g.opacityStops?.some(s => s.opacity !== opacity))
    return { ink, level: Math.round(opacity * 255) }
  // A layer-aligned ramp includes the outer frame in its paint box.
  const bounds = g.align === false ? boxFor(0, 0, d.width, d.height) : gradientPaintBounds(l, d)
  return { ink, ramp: gradientPixels(g, region, bounds, d), dither: g.dither }
}

// In an outside stroke the saved shape raster uses the original path
// coverage, whereas the merged image uses its share of the expanded
// outline. These differ when the fill and the outer edge end in the same
// pixel. Only adjust samples explained by the native layer bytes.
export function restoreOuterCoverage(src, d, l, box) {
  const s = l.vectorStroke
  if (d.mode !== 'RGB' || d.depth !== 8 || d.versionInfo?.writerName !== 'Adobe Photoshop' ||
      s.lineAlignment !== 'outside' || s.fillEnabled === false || s.opacity !== 1 ||
      s.content?.type !== 'color' || s.lineDashSet?.length ||
      unitPixels(s.lineWidth, d) >= Math.SQRT2 || l.vectorMask.paths.some(p => p.open) ||
      l.mask?.vectorMaskFeather || l.mask?.vectorMaskDensity < 1) return
  const region = intersection(box, boxFor(l.left, l.top, l.canvas.width, l.canvas.height))
  const paint = region && outlinePaint(l, d, region)
  if (!paint) return
  const stroke = rgb(s.content.color)
  const { mask, coverage } = strokeDomain(d, l, { ...box, ...region })
  if (!mask || !coverage) return
  for (let j = 0; j < mask.length; j++) {
    if (!mask[j] || mask[j] >= 1) continue
    const x = region.x + j % region.w, y = region.y + Math.floor(j / region.w)
    const i = ((y - box.y) * box.w + x - box.x) * 4
    const area = Math.round(mask[j] * 255)
    const value = paint.ramp ? paint.ramp[4 * j + 3] * 255 : paint.level
    const low = paint.dither ? Math.floor(value) : Math.round(value)
    const high = paint.dither ? Math.ceil(value) : low
    const shape = paint.ramp ? undefined : coverage.silhouette
      ? Math.round(255 * coverage.silhouette[j]) : area + Math.round(255 * coverage[j])
    resolveOuterEdge(src, i, paint.ink, stroke, area, low, high, shape)
  }
}

// Photoshop partitions the shape into fill and outline. Transparent
// stroke pixels expose the document below, not the shape's own paint.
// Keep the relative contribution for clips and live style overlays.
export function shapeParts(d, l, b, partitions) {
  const s = l.vectorStroke
  const { mask, inside, outside, coverage } = strokeDomain(d, l, b)
  // A disabled fill still supplies the destination for the encoded
  // stroke. Keep its HDR precision until the final linear-light write.
  const Blank = d.depth === 32 ? Float64Array : Float32Array
  const fill = s?.fillEnabled === false ? new Blank(4 * b.w * b.h) : fillPixels(l.vectorFill, l, b, d)
  check(fill, '无法读取矢量填充，请选择文稿内可用的图案')
  if (b.ink && !fill.black) separate(fill, b)
  if (!coverage) {
    if (mask) for (let i = 0; i < mask.length; i++) fill[4 * i + 3] *= mask[i]
    return { fill }
  }
  const stroke = fillPixels(s.content || { type: 'color', color: { r: 0, g: 0, b: 0 } }, l, b, d)
  check(stroke, '描边图案不可用')
  if (b.ink && !stroke.black) separate(stroke, b)
  // Keep strokeStyleBlendMode in the native descriptor. Photoshop paints
  // the vector stroke independently of the fill for every mode. The layer's
  // own blend mode and any stroke layer effects are applied separately.
  // Photoshop resolves the percentage in a vector stroke to one byte,
  // even on a high-depth canvas. Keep the editable percentage untouched.
  const byteOpacity = Math.round((s.opacity ?? 1) * 255) / 255
  const opacity = d.depth > 8 ? Math.round(byteOpacity * 32768) / 32768 : byteOpacity
  for (let i = 0, j = 0; j < coverage.length; i += 4, j++) {
    const area = mask?.[j] ?? 1
    const t = coverage[j]
    const interior = coverage.silhouette
      ? Math.max(0, coverage.silhouette[j] - t)
      : area * (outside ? 1 : 1 - t)
    const a = fill[i + 3] * interior
    const strength = stroke[i + 3] * opacity
    const outline = t * (inside ? area : 1)
    const edge = outline * strength
    stroke[i + 3] = 1
    if (d.depth === 8 && d.mode === 'RGB' && (inside || outside || coverage.sided) &&
        s.fillEnabled !== false && !s.lineDashSet?.length) {
      // Rasterize the two paints *within* the combined silhouette. A
      // thin border and its fill can both end partway through a texel.
      // Resolve their relative share before applying that silhouette.
      const shape = Math.round(255 * Math.min(1, interior + outline))
      // A Photoshop compatibility layer with a dithered outer frame
      // resolves the fill on the full pixel before clipping both paints.
      // Its parent composite has its own dither and coverage rounding.
      const layerPaint = outside && b.layerPaint
      const border = layerPaint ? 255 - Math.round(interior * 255)
        : shape ? Math.round(255 * Math.round(outline * 255) / shape) : 0
      const rim = Math.round(strength * border)
      const level = Math.round(fill[i + 3] * 255)
      if (partitions) {
        partitions[i] = shape
        partitions[i + 1] = border
        partitions[i + 2] = level
        partitions[i + 3] = Math.round(255 * strength)
      }
      const total = Math.round(level * (255 - border) / 255) + rim
      fill[i + 3] = Math.round(shape * total / 255) / 255
      const ratio = !total ? 0 : layerPaint
        ? 255 - Math.round(255 * (total - rim) / total)
        : Math.round(255 * rim / total)
      coverage[j] = ratio / 255
    } else if (d.depth === 8) {
      // The two coverage bytes are resolved separately. Photoshop then
      // quantizes their ratio to a byte before interpolating the colors.
      // Using one floating-point lerp changes very faint colored edges.
      const rim = Math.round(edge * 255)
      const total = Math.round(a * 255) + rim
      fill[i + 3] = Math.min(255, total) / 255
      coverage[j] = total ? Math.round((rim * 255) / total) / 255 : edge || s.fillEnabled === false ? 1 : 0
    } else {
      const total = a + edge
      fill[i + 3] = Math.min(1, total)
      coverage[j] = total > 0 ? edge / total : s.fillEnabled === false ? 1 : 0
    }
  }
  return { fill, stroke, coverage, byte: d.depth === 8 }
}

export function shapeTile(d, l, b) {
  return mergeShapeParts(shapeParts(d, l, b), d.depth === 32)
}

// Legacy overlays align to the half-opaque pixels of the painted shape.
// When the raster is absent, measure that contour in tiles. Rounding the
// path's extrema cannot handle pointed ends or a transparent interior.
export function shapeOpacityBounds(d, l) {
  const bounds = rectFor(d, l, true)
  if (!(bounds.w > 0 && bounds.h > 0 && bounds.w <= maxCanvasSide && bounds.h <= maxCanvasSide &&
    bounds.w * bounds.h <= maxCanvasPixels)) return paintBounds(l, d)
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, last = -Infinity
  for (const [, b] of tiles(bounds)) {
    const rgba = shapeTile(d, l, b)
    for (let i = 3, p = 0; i < rgba.length; i += 4, p++) {
      if (!(rgba[i] > 0)) continue
      const y = b.y + Math.floor(p / b.w)
      if (y > last) last = y
      if (rgba[i] < 0.5) continue
      const x = b.x + p % b.w
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
    }
  }
  if (right < left) return boxFor(0, 0, d.width, d.height)
  return boxFor(left, top, right - left + 1, (d.depth === 32 ? last : bottom) - top + 1)
}

export function mergeShapeParts({ fill, stroke, coverage, byte }, encodedHDR = false) {
  if (coverage) {
    for (let i = 0, j = 0; j < coverage.length; i += 4, j++) {
      const edge = coverage[j]
      if (!edge) continue
      for (let k = i; k < i + 3; k++) {
        if (encodedHDR) {
          // Shape preview bytes are encoded, HDR coverage is linear.
          const base = decodeLinear(fill[k])
          fill[k] = encodeLinear(base + (decodeLinear(stroke[k]) - base) * edge)
        } else {
          const paint = fill[k] + (stroke[k] - fill[k]) * edge
          fill[k] = byte ? Math.round(paint * 255) / 255 : paint
        }
      }
      if (fill.black && stroke.black) {
        const paint = fill.black[j] + (stroke.black[j] - fill.black[j]) * edge
        fill.black[j] = byte ? Math.round(paint * 255) / 255 : paint
      }
    }
  }
  return fill
}
// Photoshop itself stores cropped fill caches. A newly revealed area must
// be reconstructed from the descriptor, including after loading a PSD.
// Painting within the same bounds keeps the original color planes intact.
export function refreshMaskedFill(d, l, prior, mark) {
  if (!l.vectorFill || l.vectorMask || l.type !== 'vector') return
  const b = rectFor(d, l, true)
  const matches =
    l.canvas &&
    (l.left || 0) === b.x &&
    (l.top || 0) === b.y &&
    l.canvas.width === b.w &&
    l.canvas.height === b.h
  if (matches) {
    if (l.vectorFill.align === false || !['solid', 'noise'].includes(l.vectorFill.type)) return
    const from = paintBounds({ ...l, mask: prior }, d)
    const to = paintBounds(l, d)
    if (from.x === to.x && from.y === to.y && from.w === to.w && from.h === to.h) return
  }
  Object.assign(l, shapePixels(d, l))
  mark(l, 'pixels')
}

// Save both native vector descriptors and a pixel cache for readers that
// only understand the raster channel records. Avoid a full floating working
// canvas for an 8-bit, full-canvas fill.
export function shapePixels(d, l) {
  const bounds = rectFor(d, l, true)
  if (l.vectorMask) l = { ...l, vectorMask: filePathMask(l.vectorMask, d) }
  const { x: left, y: top, w, h } = bounds
  const canvas = surface(w, h),
    g = canvas.getContext('2d')
  const precise = d.depth > 8 ? normalizedOutput(w, h, d.depth) : null
  let straight
  const ink = separatedMode(d) && processCodec(d)
  const max = ink && maxSample(d.depth)
  const Plane = ink && sampleType(d.depth)
  const planes = ink && Array.from({ length: ink.lab ? 3 : 4 }, () => new Plane(w * h))
  for (const [tile, b] of tiles(bounds)) {
    if (ink) Object.assign(b, { ink, depth: d.depth, document: d })
    const rgba = shapeTile(d, l, b)
    if (ink) {
      // Keep straight layer samples. A saturated press color cannot be
      // reconstructed from the RGB cache, even with the same ICC file.
      for (let y = 0, j = 0; y < tile.h; y++) {
        let p = (tile.y + y) * w + tile.x
        for (let x = 0; x < tile.w; x++, j++, p++) {
          for (let c = 0; c < 3; c++) {
            const v = Math.round(max * clamp01(rgba[j * 4 + c]))
            planes[c][p] = v
            rgba[j * 4 + c] = v / max
          }
          if (planes[3]) {
            planes[3][p] = Math.round(max * clamp01(rgba.black[j]))
            rgba.black[j] = planes[3][p] / max
          }
        }
      }
      showInks(rgba, ink)
    }
    if (precise) quantizeTile(precise, tile, rgba)
    const im = g.createImageData(tile.w, tile.h)
    for (let i = 0; i < rgba.length; i++) im.data[i] = rgba[i] * 255
    // A canvas premultiplies RGB by alpha. At alpha 1/255 even a saturated
    // stroke would otherwise round to a primary color on export. Keep the
    // original bytes for translucent RGB and gray layers, reusing small
    // tiles and deferring a full-size copy until the first non-opaque tile.
    if (!precise && !ink && (straight || needsStraightAlpha(im.data))) {
      if (tile.w === w && tile.h === h) straight = im
      else {
        // Any earlier tiles were opaque, so the canvas still has exact RGB.
        straight ??= tile.x || tile.y ? g.getImageData(0, 0, w, h) : g.createImageData(w, h)
        const stride = tile.w * 4
        for (let y = 0; y < tile.h; y++) {
          const row = im.data.subarray(y * stride, (y + 1) * stride)
          straight.data.set(row, 4 * ((tile.y + y) * w + tile.x))
        }
      }
    }
    g.putImageData(im, tile.x, tile.y)
  }
  if (precise || straight) attachData(canvas, precise || straight)
  if (planes) attachProcess(canvas, planes, d.depth)
  return { canvas, left, top, right: left + w, bottom: top + h }
}
