import { contourFunction } from './style-contour.js'
import { clamp01, noise } from './blend.js'
import { cropPlane, inset, maskPlane, readChannel } from './planes.js'
import { colorPixels, fillPixels, gradientSamples, paintBounds } from './fills.js'
import { glowShape, satinShape } from './glow.js'
import { chiselHeight, frameCoverage, strokeCoverage, styleBlur } from './style-distance.js'
import { distancePlane } from './distance.js'
import { outlineSilhouette } from './shape-paint.js'

export const effectKeys = [
  'dropShadow',
  'outerGlow',
  'patternOverlay',
  'gradientOverlay',
  'solidFill',
  'satin',
  'innerGlow',
  'innerShadow',
  'bevel',
  'stroke',
]
export const effectNames = {
  dropShadow: '投影',
  outerGlow: '外发光',
  patternOverlay: '图案叠加',
  gradientOverlay: '渐变叠加',
  solidFill: '颜色叠加',
  satin: '光泽',
  innerGlow: '内发光',
  innerShadow: '内阴影',
  bevel: '斜面和浮雕',
  stroke: '描边',
}
function list(e) {
  return e ? (Array.isArray(e) ? e : [e]).filter((v) => v && v.enabled !== false && v.present !== false) : []
}
export function hasStyles(effects) {
  return !!effects && !effects.disabled && effectKeys.some((k) => list(effects[k]).length > 0)
}
function sizePx(unit, doc) {
  const dpi = doc.resolution || 72
  const scale = {
    Points: dpi / 72,
    Distance: dpi / 72,
    Picas: dpi / 6,
    Inches: dpi,
    Millimeters: dpi / 25.4,
    Centimeters: dpi / 2.54,
  }
  return Math.min(1000, Math.max(0, (unit?.value || 0) * (scale[unit?.units] ?? 1)))
}
function bevelSizes(e, doc) {
  const size = sizePx(e.size, doc)
  const split = e.style === 'pillow emboss' || e.style === 'emboss'
  const radius = Math.max(1, Math.round(size / (split ? 2 : 1)))
  const width = size === 0 ? 1 : Math.max(2, radius)
  const soften = sizePx(e.soften, doc)
  const smooth = soften > 0 ? Math.max(2, Math.round(soften)) : 0
  return { radius, width, smooth, reach: width + smooth + 2 }
}
// Largest distance from an output sample at which a layer effect may
// read its coverage. Used by the regional renderer to avoid seams at the
// edge of a cropped layer, including offset shadows and stroked bevels.
export function styleReach(effects, doc) {
  if (!hasStyles(effects)) return 0
  let radius = 0,
    stroke = 0
  for (const e of list(effects.stroke)) stroke = Math.max(stroke, sizePx(e.size, doc))
  for (const key of effectKeys) {
    for (const e of list(effects[key])) {
      const size = sizePx(e.size, doc)
      if (key === 'bevel') {
        radius = Math.max(radius, bevelSizes(e, doc).reach + (e.style === 'stroke emboss' ? stroke : 0))
      } else if (key === 'stroke') radius = Math.max(radius, size + 2)
      else if (['dropShadow', 'outerGlow', 'innerGlow', 'innerShadow', 'satin'].includes(key)) {
        const distance = Math.max(key === 'satin' ? 1 : 0, Math.round(sizePx(e.distance, doc)))
        radius = Math.max(radius, Math.ceil(size) + 3 + distance)
      }
    }
  }
  return Math.ceil(radius)
}
function offset(e, doc, minimum = 0) {
  const angle = (((e.useGlobalLight ? doc.globalAngle : e.angle) ?? 120) * Math.PI) / 180
  const distance = Math.max(minimum, sizePx(e.distance, doc))
  return [-Math.cos(angle) * distance, Math.sin(angle) * distance]
}
// Photoshop rounds a half-pixel shadow away from the origin. Preserve
// exact ties at 30° and 60° despite trig roundoff; bevel lighting still
// uses the continuous unit vector above.
export function stylePixelOffset(e, doc, minimum = 0) {
  return offset(e, doc, minimum).map((v) => Math.sign(v) * Math.floor(Math.abs(v) + 0.50000001))
}
// Aligned overlays and stroke gradients both measure the unmasked half-
// opacity contour, independent of layer opacity. Cache local coordinates
// only, so moving a layer never requires another full-canvas scan.
const gradientBounds = new WeakMap()
function frameBounds(layer, doc, overlay = false) {
  const canvas = layer.canvas
  if (!canvas || layer.vectorFill || layer.sourcePaintBounds) return paintBounds(layer, doc)
  const { width: w, height: h } = canvas
  if (!gradientBounds.has(canvas)) {
    let left = w,
      top = h,
      right = -1,
      bottom = -1,
      lastInk = -1
    const step = Math.max(1, Math.floor(524288 / w))
    for (let y = 0; y < h; y += step) {
      const rows = Math.min(h - y, step)
      const a = readChannel(canvas, 0, 0, { x: 0, y, w, h: rows }, 3)
      for (let j = 0; j < rows; j++) {
        const end = (j + 1) * w
        let i = j * w
        while (i < end && a[i] < 0.5) i++
        if (i === end) {
          // In float documents Photoshop includes the nonzero bottom
          // fringe even though the other three sides use half coverage.
          while (i > j * w && !a[i - 1]) i--
          if (i > j * w) lastInk = y + j
          continue
        }
        lastInk = y + j
        left = Math.min(left, i - j * w)
        i = end - 1
        while (a[i] < 0.5) i--
        right = Math.max(right, i - j * w)
        top = Math.min(y + j, top)
        bottom = y + j
      }
    }
    gradientBounds.set(
      canvas,
      right < left ? null : { left, top, right, bottom, lastInk },
    )
  }
  const b = gradientBounds.get(canvas)
  if (!b) return overlay ? { x: 0, y: 0, w: doc.width, h: doc.height } : paintBounds(layer, doc)
  const bottom = overlay && doc.depth === 32 ? b.lastInk : b.bottom
  return {
    x: b.left + (layer.left || 0), y: b.top + (layer.top || 0),
    w: b.right - b.left + 1, h: bottom - b.top + 1,
  }
}
function effectPixels(e, b, alpha, doc, layer, glowPixels, depth) {
  let p
  if (glowPixels) p = glowPixels
  else if (depth && e.gradient) {
    const lut = gradientSamples(e, doc, true)
    p = new Float32Array(b.w * b.h * 4)
    for (let i = 0; i < alpha.length; i++) {
      const x = b.x + (i % b.w),
        y = b.y + Math.floor(i / b.w)
      const t = e.gradient.reverse ? 1 - depth[i] : depth[i]
      const j = Math.round(clamp01(t) * 4096) * 4
      const offset = e.gradient.dither
        ? (noise(x, y, e.gradient.noisePreSeed) - 0.5) /
          (doc.depth === 32 ? Infinity : doc.depth === 16 ? 32768 : 255)
        : 0
      for (let k = 0; k < 3; k++) p[i * 4 + k] = clamp01(lut[j + k] + offset)
      p[i * 4 + 3] = lut[j + 3]
    }
  } else if (e.fillType === 'gradient') {
    const extension =
      e.position === 'inside' ? 1 : Math.ceil(sizePx(e.size, doc) / (e.position === 'center' ? 2 : 1))
    const sourcePaintBounds = e.gradient.align === false ? null : inset(frameBounds(layer, doc), -extension)
    p = fillPixels(e.gradient, { ...layer, sourcePaintBounds }, b, doc, true)
  } else if (e.fillType === 'pattern') p = fillPixels({ ...e.pattern, type: 'pattern' }, layer, b, doc, true)
  else if (e.gradient && e.align !== false)
    p = fillPixels(e, { ...layer, sourcePaintBounds: frameBounds(layer, doc, true) }, b, doc, true)
  else if (e.pattern || e.gradient) p = fillPixels(e, layer, b, doc, true)
  else p = colorPixels(e.color, b)
  if (!p) return null
  if (alpha) for (let i = 0; i < alpha.length; i++) p[i * 4 + 3] *= alpha[i]
  return p
}
function sizeMargin(size, box) {
  // Bound temporary planes for untrusted descriptors and large canvases.
  return Math.max(0, Math.min(Math.ceil(size), Math.floor((3072 - Math.max(box.w, box.h)) / 2)))
}
function softShape(e, b, read, doc, sign = 1, inner = false, glow = false, satin = false) {
  const radius = Math.round(sizePx(e.size, doc))
  const spread = Math.round(Math.min(radius, Math.max(0, ((e.choke?.value || 0) * radius) / 100)))
  const width = radius - spread
  const margin = sizeMargin(radius + 3, b)
  const sample = inset(b, -margin)
  // A legacy Satin can encode zero distance. Photoshop uses one pixel on import.
  const [dx, dy] = glow ? [0, 0] : stylePixelOffset(e, doc, satin ? 1 : 0)
  sample.x -= dx * sign
  sample.y -= dy * sign
  let a = read(sample)
  if (inner) for (let i = 0; i < a.length; i++) a[i] = 1 - a[i]
  if (glow) return glowShape(e, b, doc, a, sample, margin, width, spread, inner)
  if (satin) return satinShape(e, b, a, sample, margin, width)
  if (spread) {
    a = frameCoverage(a, sample.w, sample.h, spread, true)
    for (let i = 0; i < a.length; i++) a[i] = Math.ceil(a[i] * 255) / 255
  }
  if (width > 0) styleBlur(a, sample.w, sample.h, Math.max(2, width))
  a = cropPlane(a, sample.w, sample.h, margin, margin, b.w, b.h)
  const map = contourFunction(e.contour, e.antialiased)
  for (let i = 0; i < a.length; i++) {
    let v = a[i] > 0 ? map(a[i]) : 0
    if (e.noise) v = clamp01(v + (noise(b.x + (i % b.w), b.y + Math.floor(i / b.w), 142) - 0.5) * e.noise * v)
    a[i] = v
  }
  return { alpha: a }
}

// Distance from the contour in pixels, positive on the filled side.
// A hard edge sits halfway between an empty and an opaque sample.
function signedDistance(a, area) {
  const outside = distancePlane(a, area.w, area.h)
  const inside = distancePlane(a, area.w, area.h, true)
  for (let i = 0; i < a.length; i++)
    outside[i] = a[i] > 0 && a[i] < 1 ? a[i] - 0.5 : a[i] >= 0.5 ? inside[i] - 0.5 : 0.5 - outside[i]
  return outside
}
function bevel(e, b, read, doc, add, l, stroke) {
  const precise = e.technique === 'chisel hard' || e.technique === 'chisel soft'
  const pillow = e.style === 'pillow emboss'
  const { radius, width, smooth, reach } = bevelSizes(e, doc)
  const margin = sizeMargin(reach + (stroke?.width || 0), b)
  if (margin < 1) return
  const area = inset(b, -margin),
    w = area.w
  const height = read(area)
  const inside = pillow ? height.slice() : null
  const distance = stroke ? signedDistance(height, area) : null
  if (stroke)
    for (let i = 0; i < height.length; i++) {
      const z = distance[i]
      height[i] = clamp01(Math.min(stroke.outer + z, stroke.inner - z) / radius)
    }
  else if (precise)
    chiselHeight(height, w, area.h, radius, e.technique === 'chisel soft', e.style === 'outer bevel')
  else styleBlur(height, w, area.h, width)
  if (e.useShape && e.shapeContour) {
    const shape = contourFunction(e.shapeContour, e.antialiased)
    const range = Math.max(0.01, e.range ?? 0.5)
    for (let i = 0; i < height.length; i++) height[i] = shape(height[i] / (range * 2))
  }
  if (e.useTexture && e.pattern) {
    const texture = fillPixels(
      { pattern: e.pattern, align: e.align, scale: e.scale, phase: e.phase },
      l,
      area,
      doc,
    )
    if (texture) {
      const depth = ((e.textureDepth ?? 1) * (e.textureInvert ? -1 : 1)) / Math.max(1, radius)
      for (let i = 0, j = 0; i < height.length; i++, j += 4) {
        const v = texture[j] * 0.2126 + texture[j + 1] * 0.7152 + texture[j + 2] * 0.0722
        height[i] +=
          (v - 0.5) * depth * texture[j + 3] * (e.style === 'inner bevel' ? 1 : clamp01(height[i] * 3))
      }
    }
  }
  const [dx, dy] = offset({ ...e, distance: { value: 1 } }, doc)
  const theta = (((e.useGlobalLight ? doc.globalAltitude : e.altitude) ?? 30) * Math.PI) / 180
  // The horizontal light vector uses signed integer components. Flat
  // regions bypass the highlight curve, including at grazing angles.
  const horizontal = Math.cos(theta) * 255.9
  const lx = Math.trunc(horizontal * dx),
    ly = Math.trunc(horizontal * dy),
    lz = Math.sin(theta)
  // The inner and outer halves of a pillow face in opposite directions.
  // Each facet spans half the bevel. Compute the normal before choosing
  // its sign so that blurring the valley does not invert the inside edge.
  const strength =
    Math.max(1, (e.strength ?? 1) * (precise ? radius : width)) * (e.direction === 'down' ? -0.5 : 0.5)
  const border = Math.max(0, Math.min(smooth, margin - 1))
  const face = inset(b, -border)
  const highlights = new Float32Array(face.w * face.h),
    shadows = new Float32Array(face.w * face.h)
  const map = contourFunction(e.contour, e.antialiasGloss)
  const base = map((lz * 255.9) / 255)
  const brightRange = 1 - base
  const level = (v) => Math.round(clamp01(v) * 255) / 255
  for (let i = 0; i < highlights.length; i++) {
    const k = (margin - border + Math.floor(i / face.w)) * w + margin - border + (i % face.w)
    const power = inside && inside[k] < 0.5 ? -strength : strength
    // Average each side of the 3x3 neighborhood. Central differences
    // alone overestimate the normals at corners and at thin stems.
    const tl = height[k - w - 1],
      tr = height[k - w + 1]
    const bl = height[k + w - 1],
      br = height[k + w + 1]
    const gx = ((tr + height[k + 1] + br - tl - height[k - 1] - bl) * power) / 3
    const gy = ((bl + height[k + w] + br - tl - height[k - w] - tr) * power) / 3
    if (!gx && !gy) continue
    const light = (lx * gx + ly * gy + lz * 256) / (255 * Math.sqrt(1 + gx * gx + gy * gy))
    const v = map(clamp01(light)) - base
    const mask = stroke ? clamp01(0.5 + Math.min(stroke.outer + distance[k], stroke.inner - distance[k])) : 1
    highlights[i] = brightRange > 0 ? level(v / brightRange) * mask : 0
    shadows[i] = base > 0 ? level(-v / base) * mask : 0
  }
  const softenLight = (a) =>
    border ? cropPlane(styleBlur(a, face.w, face.h, border), face.w, face.h, border, border, b.w, b.h) : a
  const target =
    e.style === 'outer bevel'
      ? 'behind'
      : stroke || e.style === 'pillow emboss' || e.style === 'emboss'
        ? 'over'
        : 'inside'
  add(
    target,
    { color: e.shadowColor, blendMode: e.shadowBlendMode, opacity: e.shadowOpacity },
    softenLight(shadows),
  )
  add(
    target,
    { color: e.highlightColor, blendMode: e.highlightBlendMode, opacity: e.highlightOpacity },
    softenLight(highlights),
  )
}

export function styleLayers(l, b, doc, read, shape) {
  const result = { behind: [], inside: [], above: [], over: [] }
  let above = false
  function add(target, e, alpha, glowPixels, depth) {
    if (above && target === 'inside') target = 'above'
    const src = effectPixels(e, b, alpha, doc, l, glowPixels, depth)
    if (src)
      result[target].push({
        src,
        blendMode: e.blendMode || 'normal',
        // Style strength is one byte in the compositor, even in HDR.
        // Keep the percent value intact in the descriptor for editing.
        opacity: Math.round((e.opacity ?? 1) * 255) / 255,
        knockout: !!e.position && !e.overprint,
        overprint: !!e.position && !!e.overprint,
      })
  }
  for (const key of effectKeys) {
    // Only overlays, Satin and Inner Glow blend with the base paint.
    // Inner Shadow, bevel lighting and inside strokes remain separate.
    above = l.blendInteriorElements && (key === 'innerShadow' || key === 'bevel' || key === 'stroke')
    const items = list(l.effects[key])
    for (let i = items.length - 1; i >= 0; i--) {
      const e = items[i]
      switch (key) {
        case 'bevel':
          if (e.style !== 'stroke emboss') bevel(e, b, read, doc, add, l)
          break
        case 'solidFill':
        case 'gradientOverlay':
        case 'patternOverlay':
          add('inside', e)
          break
        case 'dropShadow':
        case 'outerGlow': {
          const glow = key === 'outerGlow'
          const { alpha: p, pixels } = softShape(e, b, read, doc, 1, false, glow)
          if (glow || e.layerConceals !== false) {
            const applied = (l.fillOpacity ?? 1) * (l.opacity ?? 1)
            // Coverage is already applied a second time by source-over.
            for (let j = 0; j < p.length; j++)
              p[j] *= shape[j] === 1 ? 0 : (1 - shape[j]) / (1 - applied * shape[j])
          }
          add('behind', e, p, pixels)
          break
        }
        case 'innerGlow':
        case 'innerShadow': {
          const glow = key === 'innerGlow'
          const { alpha, pixels } = softShape(e, b, read, doc, 1, true, glow)
          add('inside', e, alpha, pixels)
          break
        }
        case 'satin': {
          const { alpha: a } = softShape(e, b, read, doc, 1, false, false, true),
            { alpha: z } = softShape(e, b, read, doc, -1, false, false, true)
          for (let j = 0; j < a.length; j++) {
            // Keep both silhouettes in 8.8 through the subtraction. In a
            // byte document drop the fractional byte only after inversion.
            const v = Math.abs(Math.round(a[j] * 65280) - Math.round(z[j] * 65280))
            const amount = e.invert ? 65280 - v : v
            a[j] = doc.depth === 8 ? (amount >> 8) / 255 : amount / 65280
          }
          add('inside', e, a)
          break
        }
        case 'stroke': {
          const width = sizePx(e.size, doc)
          if (!width) break
          const margin = sizeMargin(width + 2, b),
            area = inset(b, -margin)
          // Vector fills can be transparent inside a completely closed
          // outline. A frame follows that path plus any separate mask,
          // independent of the gradient's own opacity stops.
          const edge = l.vectorStroke?.strokeEnabled && l.vectorStroke
          const path =
            (l.vectorFill?.opacityStops?.some((stop) => stop.opacity < 1) ||
              edge?.opacity < 1 ||
              edge?.content?.opacityStops?.some((stop) => stop.opacity < 1)) &&
            l.vectorMask?.paths?.length &&
            !l.vectorMask.disable &&
            l.effectMaskPart !== 'none'
          const traced =
            path &&
            (edge
              ? outlineSilhouette(doc, l, area)
              : maskPlane({ ...l, forceVector: true }, area, l.effectMaskPart))
          const a = traced || read(area)
          const outer = e.position === 'inside' ? 0 : e.position === 'center' ? width / 2 : width
          const inner = width - outer
          const center = e.position === 'center'
          const outside = strokeCoverage(a, area.w, area.h, outer, center)
          const inside = strokeCoverage(a, area.w, area.h, -inner, center)
          const p = new Float32Array(b.w * b.h)
          const burst = e.fillType === 'gradient' && e.gradient?.style === 'shapeburst'
          const depth = burst ? new Float32Array(p.length) : null
          const distance = burst ? signedDistance(a, area) : null
          const insetStroke = inner && !outer ? new Float32Array(b.w * b.h) : null
          for (let y = 0, j = 0; y < b.h; y++)
            for (let x = 0; x < b.w; x++, j++) {
              const k = (y + margin) * area.w + x + margin
              if (burst) depth[j] = (inner - distance[k]) / (width * Math.max(0.01, e.gradient.scale ?? 1))
              if (outer && inner) {
                p[j] = clamp01(outside[k] - inside[k])
                continue
              }
              const border = clamp01(outside[k] - a[k])
              // A stroke and the content partition the silhouette at a soft
              // edge. Undo the later source-over attenuation on its outer part.
              const coverage = shape[j] * (l.fillOpacity ?? 1) * (l.opacity ?? 1)
              p[j] = border > 0 && coverage < 1 ? clamp01(border / (1 - coverage)) : 0
              if (inner) insetStroke[j] = clamp01((a[k] - inside[k]) / (path ? 1 : shape[j] || 1))
            }
          if (outer) add(inner ? 'over' : 'behind', e, p, false, depth)
          else if (inner) add(path ? 'over' : 'inside', e, insetStroke, false, depth)
          const emboss = list(l.effects.bevel).find((f) => f.style === 'stroke emboss')
          if (emboss) bevel(emboss, b, read, doc, add, l, { outer, inner, width })
        }
      }
    }
  }
  return result
}
