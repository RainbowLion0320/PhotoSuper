import { contourFunction } from './style-contour.js'
import { clamp01, grainByte, grainPeriod, noise, styleNoise } from './blend.js'
import { cropPlane, inset, maskPlane, readChannel } from './planes.js'
import { colorPixels, fillPixels, gradientPixels, gradientSamples, paintBounds } from './fills.js'
import { contourShape, glowShape, reducedGradient } from './glow.js'
import { chiselHeight, frameCoverage, frameDistance, glowField, strokeCoverage, styleBlur } from './style-distance.js'
import { outlineSilhouette, shapeOpacityBounds } from './shape-paint.js'
import { legacyVectorGrid } from './vector-raster.js'
import { throughCC2017 } from './render-version.js'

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
function styleItems(layer, key) {
  const entries = layer.effects[key]
  const hints = layer.styleOrigin?.opacityTies?.[key]
  const items = list(entries)
  if (!hints || items.length !== 1 || (Array.isArray(entries) && entries.length !== 1)) return items
  // Keep the editable percent intact. Respect the file's tie-break only
  // while that exact percentage is still in use.
  const paint = { ...items[0] }
  for (const [field, byte] of Object.entries(hints))
    if (paint[field] * 255 === byte + 0.5) paint[field] = byte / 255
  return [paint]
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
function bevelSizes(e, doc, center = false) {
  const size = sizePx(e.size, doc)
  const split = center || e.style === 'pillow emboss' || e.style === 'emboss'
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
export function frameBounds(layer, doc, overlay = false) {
  const canvas = layer.canvas
  // Before CS6 the aligned overlay used the integer paint rectangle of
  // a rendered shape. Fractional path bounds can shift a gradient axis
  // by two pixels when the half-vector just misses a scale boundary.
  if (!canvas && !layer.sourcePaintBounds && overlay && layer.vectorFill && layer.vectorMask?.paths?.length &&
      legacyVectorGrid(doc)) {
    if (layer.overlayBounds) return layer.overlayBounds
    return shapeOpacityBounds(doc, layer)
  }
  if (!canvas || layer.sourcePaintBounds || (layer.vectorFill && (!overlay || !legacyVectorGrid(doc))))
    return paintBounds(layer, doc)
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
function overlayPixels(e, b, layer, doc) {
  const hint = layer.overlayPhase
  const bounds = frameBounds(layer, doc, true)
  if (!hint || doc.depth !== 8 || doc.mode !== 'RGB' || hint.canvas !== layer.canvas ||
      hint.gradient !== e.gradient || hint.settings !== JSON.stringify(e))
    return fillPixels(e, { ...layer, sourcePaintBounds: bounds }, b, doc, true)
  const p = gradientPixels({ ...e, dither: false }, b, bounds, doc, true)
  // The run starts at the untrimmed layer origin. Cropping a preview or
  // moving the layer must not change which grain is used at a given texel.
  for (let i = 0; i < p.length; i += 4) {
    const x = b.x + (i / 4) % b.w - layer.left
    const y = b.y + Math.floor(i / 4 / b.w) - layer.top
    if (x < 0 || y < 0 || x >= layer.canvas.width || y >= layer.canvas.height) continue
    for (let k = 0; k < 3; k++) {
      const start = (hint.phases[k] + y * layer.canvas.width) % grainPeriod
      const fixed = Math.round(p[i + k] * 65280)
      p[i + k] = Math.floor((fixed + grainByte(start + x)) / 256) / 255
    }
  }
  return p
}
function effectPixels(e, b, alpha, doc, layer, glowPixels, depth) {
  let p
  if (glowPixels) p = glowPixels
  else if (depth && e.gradient) {
    // Like a glow, a burst averages the gradient around each of its
    // 256 bands. Multi-stop ramps have a wider footprint on thin rims.
    // Reverse the source table before averaging to retain the end bins.
    const samples = gradientSamples(e, doc, true)
    const byte = depth instanceof Uint8Array
    // A one-pixel centered frame has no full interior step. It keeps
    // the narrow sampling window instead of averaging the whole ramp.
    const span = Math.floor(sizePx(e.size, doc) / (e.position === 'center' ? 2 : 1))
    const lut = byte ? reducedGradient(samples, e.gradient, span, !!e.gradient.reverse) : samples
    p = new Float32Array(b.w * b.h * 4)
    for (let i = 0; i < depth.length; i++) {
      const x = b.x + (i % b.w),
        y = b.y + Math.floor(i / b.w)
      const t = e.gradient.reverse ? 1 - depth[i] : depth[i]
      const j = byte ? depth[i] * 4 : Math.round(clamp01(t) * 4096) * 4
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
    // Unaligned frame gradients extend the document bounds by the
    // stroke as well. Apply the extension before scaling and truncation.
    const bounds = e.gradient.align === false
      ? { x: 0, y: 0, w: doc.width, h: doc.height }
      : frameBounds(layer, doc)
    p = gradientPixels(e.gradient, b, inset(bounds, -extension), doc, true)
  } else if (e.fillType === 'pattern') p = fillPixels({ ...e.pattern, type: 'pattern' }, layer, b, doc, true)
  else if (e.gradient && e.align !== false) p = overlayPixels(e, b, layer, doc)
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
  if (satin || doc.depth === 8)
    return contourShape(e, b, a, sample, margin, width, spread, inner, !satin)
  if (spread) {
    a = frameCoverage(a, sample.w, sample.h, spread, true)
    for (let i = 0; i < a.length; i++) a[i] = Math.ceil(a[i] * 255) / 255
  }
  if (width > 0) styleBlur(a, sample.w, sample.h, Math.max(2, width))
  a = cropPlane(a, sample.w, sample.h, margin, margin, b.w, b.h)
  const map = contourFunction(e.contour, e.antialiased)
  for (let i = 0; i < a.length; i++) {
    let v = a[i] > 0 ? map(a[i]) : 0
    if (e.noise && a[i] > 0) {
      v = clamp01(v + styleNoise(b.x + (i % b.w), b.y + Math.floor(i / b.w), e.noise))
      if (!inner) v = Math.min(v, a[i] / 0.12)
    }
    a[i] = v
  }
  return { alpha: a }
}

function lightScale(base, byte, linear) {
  const bright = 1 - base
  if (linear) {
    // On a smooth byte bevel the flat sample starts the bright half.
    // Shadow ends one 8.8 unit earlier. The reciprocal is truncated
    // *before* multiplication, which matters on nearly vertical lights.
    const precision = 2 ** 22
    const mid = Math.round(base * 65280)
    const gap = mid < 65280 ? 1 : 0
    const gain = (range) => range > 0 ? Math.floor((255 * precision) / range) / precision : 0
    const hi = gain(65280 - mid), lo = gain(mid - gap)
    const level = (v, cap) => Math.round(Math.min(255 * clamp01(cap), Math.max(0, v))) / 255
    return {
      highlight: (v, cap) => level(Math.round(v * 65280) * hi, cap),
      shadow: (v, cap) => level((-Math.round(v * 65280) - gap) * lo, cap),
    }
  }
  const level = byte
    ? (v) => Math.floor((clamp01(v) * 65280 + 127) / 256) / 255
    : (v) => Math.round(clamp01(v) * 255) / 255
  return {
    highlight: (v, cap) => bright > 0 ? level(Math.min(v / bright, cap)) : 0,
    shadow: (v, cap) => base > 0 ? level(Math.min(-v / base, cap)) : 0,
  }
}

function bevel(e, b, read, doc, add, l, stroke) {
  const precise = e.technique === 'chisel hard' || e.technique === 'chisel soft'
  const pillow = e.style === 'pillow emboss'
  const { radius, width, smooth, reach } = bevelSizes(e, doc, stroke?.center)
  const margin = sizeMargin(reach + (stroke?.width || 0), b)
  if (margin < 1) return
  const area = inset(b, -margin),
    w = area.w
  const height = read(area)
  const byte = doc.depth === 8
  const fixed = byte && !precise && !e.useTexture && !e.useShape
  if (precise)
    chiselHeight(height, w, area.h, radius, e.technique === 'chisel soft')
  else if (fixed && width > 1) {
    glowField(height, w, area.h, width, 0, false, false, false)
    for (let i = 0; i < height.length; i++) height[i] /= 65280
  }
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
  const altitude = (e.useGlobalLight ? doc.globalAltitude : e.altitude) ?? 30
  const theta = (altitude * Math.PI) / 180
  // The light vector and the flat reference share one scale.
  const horizontal = Math.cos(theta) * 255.9
  const lx = Math.trunc(horizontal * dx),
    ly = Math.trunc(horizontal * dy),
    lz = Math.sin(theta) * 255.9
  // The inner and outer halves of a pillow face in opposite directions.
  // Each facet spans half the bevel. Compute the normal before choosing
  // its sign so that blurring the valley does not invert the inside edge.
  const strength =
    Math.max(1, (e.strength ?? 1) * (precise ? radius : width)) * (e.direction === 'down' ? -0.5 : 0.5)
  // In a smooth byte bevel a normal uses the sum of three height
  // differences in byte units. Its squared Z and light product are
  // truncated independently. Normalizing Z to one first produces sharp
  // stray highlights at high altitudes, especially on wide bevels.
  const z = fixed ? (3 * 255) / Math.abs(strength) : 1
  const quantized = fixed && z >= 1
  const zz = quantized ? Math.floor(z * z) : 1
  const vertical = quantized ? Math.floor(z * lz) : lz
  const component = quantized
    ? (v) => Math.round(v * Math.sign(strength) * 65280) / 256
    : (v) => (v * strength) / 3
  const border = Math.max(0, Math.min(smooth, margin - 1))
  const face = inset(b, -border)
  const highlights = new Float32Array(face.w * face.h),
    shadows = new Float32Array(face.w * face.h)
  const outerHighlights = pillow ? new Float32Array(highlights.length) : null
  const outerShadows = pillow ? new Float32Array(highlights.length) : null
  const map = contourFunction(e.contour, e.antialiasGloss)
  const gloss = byte ? (v) => map(Math.floor(clamp01(v) * 65280) / 65280) : (v) => map(clamp01(v))
  const base = gloss(lz / 255)
  const scale = lightScale(base, byte, fixed && map === clamp01)
  // CC 2017 can store a tight text stencil with an odd Emboss size.
  // Its effect rectangle rounds the signed edges of the half-size
  // separately. Rounding the radius first adds a row above the glyph.
  // Recent Photoshop renders both halves with the full rounded radius.
  let clip
  if (fixed && !smooth && e.style === 'emboss' && l.text && l.canvas &&
      doc.versionInfo?.readerName === 'Adobe Photoshop CC 2017') {
    const half = sizePx(e.size, doc) / 2
    if (half >= 1 && !Number.isInteger(half))
      clip = {
        left: Math.round(l.left - half), right: Math.round(l.left + l.canvas.width + half),
        top: Math.round(l.top - half), bottom: Math.round(l.top + l.canvas.height + half),
      }
  }
  for (let i = 0; i < highlights.length; i++) {
    if (clip) {
      const x = face.x + i % face.w, y = face.y + Math.floor(i / face.w)
      if (x < clip.left || x >= clip.right || y < clip.top || y >= clip.bottom) continue
    }
    const k = (margin - border + Math.floor(i / face.w)) * w + margin - border + (i % face.w)
    // Average each side of the 3x3 neighborhood. Central differences
    // alone overestimate the normals at corners and at thin stems.
    const tl = height[k - w - 1],
      tr = height[k - w + 1]
    const bl = height[k + w - 1],
      br = height[k + w + 1]
    const gx = component(tr + height[k + 1] + br - tl - height[k - 1] - bl)
    const gy = component(bl + height[k + w] + br - tl - height[k - w] - tr)
    if (!gx && !gy) continue
    const slope = lx * gx + ly * gy
    const length = 255 * Math.sqrt(zz + gx * gx + gy * gy)
    const light = (slope + vertical) / length
    const v = gloss(light) - base
    // At the default 30° altitude the linear gloss uses the full
    // derivative. Elsewhere the falloff clips it like an outer glow.
    const cap = stroke || altitude === 30 ? 1 : height[k] / 0.12
    highlights[i] = scale.highlight(v, cap)
    shadows[i] = scale.shadow(v, cap)
    if (pillow) {
      const outside = gloss((vertical - slope) / length) - base
      outerHighlights[i] = scale.highlight(outside, cap)
      outerShadows[i] = scale.shadow(outside, cap)
    }
  }
  const softenLight = (a) =>
    border ? cropPlane(styleBlur(a, face.w, face.h, border), face.w, face.h, border, border, b.w, b.h) : a
  const shadow = { color: e.shadowColor, blendMode: e.shadowBlendMode, opacity: e.shadowOpacity }
  const highlight = { color: e.highlightColor, blendMode: e.highlightBlendMode, opacity: e.highlightOpacity }
  // A partially covered pixel contains both faces of a pillow. Shade the
  // background and the ink separately; the real layer edge joins them.
  if (pillow) {
    add('outerFace', shadow, softenLight(outerShadows))
    add('outerFace', highlight, softenLight(outerHighlights))
  }
  const target = stroke ? stroke.lights : e.style === 'outer bevel' ? 'behind' : e.style === 'emboss' ? 'over' : 'inside'
  add(target, shadow, softenLight(shadows))
  add(target, highlight, softenLight(highlights))
}

export function styleLayers(l, b, doc, read, shape, splitFrame = false, splitShadow = false) {
  const result = { behind: [], inside: [], above: [], over: [] }
  // A shadow concealed by the layer belongs solely to the exterior.
  // Unconcealed shadows paint the underlay and the interior as well.
  if (splitShadow && list(l.effects.dropShadow).some((e) => e.layerConceals !== false))
    result.underlay = []
  const outerFace = []
  let above = false
  function add(target, e, alpha, glowPixels, depth, frameShape, lighting, sharedEdge = false) {
    if (above && target === 'inside') target = 'above'
    const src = effectPixels(e, b, lighting ? null : alpha, doc, l, glowPixels, depth)
    const queue = Array.isArray(target) ? target : target === 'outerFace' ? outerFace : result[target]
    if (src)
      queue.push({
        src,
        frameShape,
        lighting,
        sharedEdge,
        frameMask: lighting || (e.position && !e.overprint && e.fillType !== 'color') ? alpha : undefined,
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
    const items = styleItems(l, key)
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
          if (!glow && result.underlay) {
            add(e.layerConceals === false ? 'underlay' : 'behind', e, p, pixels)
            break
          }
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
          // The relief of a stroke follows the same outline as its
          // paint. A transparent fill must not flatten the light on one
          // side of the shape. The bevel may ask for a wider apron.
          const silhouette = (box) => {
            if (!path) return read(box)
            const trace = edge
              ? outlineSilhouette(doc, l, box)
              : maskPlane({ ...l, forceVector: true, maskDomain: doc }, box, l.effectMaskPart)
            return trace || read(box)
          }
          const a = silhouette(area)
          const outer = e.position === 'inside' ? 0 : e.position === 'center' ? width / 2 : width
          const inner = width - outer
          const center = e.position === 'center'
          const burst = e.fillType === 'gradient' && e.gradient?.style === 'shapeburst'
          const bands = burst && doc.depth === 8 ? new Uint8Array(a.length) : null
          const reader = doc.versionInfo?.readerName
          const legacy = doc.depth === 8 && l.type === 'pixel' && e.position === 'outside' &&
            (throughCC2017(reader) ||
              (/^Adobe Photoshop (CC 201[89]|202[01])(?:\.\d+)?$/.test(reader) && 'rounded'))
          const outside = strokeCoverage(a, area.w, area.h, outer, center, bands, legacy)
          const masked = l.mask?.canvas && !l.mask.disabled && !l.mask.fromVectorData &&
            l.effectMaskPart !== 'none' && l.effectMaskPart !== 'vector'
          const insetGrid = doc.depth === 8 && l.type === 'vector' && e.position === 'inside' &&
            (legacyVectorGrid(doc) || (masked && reader === 'Adobe Photoshop 2020' && 'percent'))
          const inside = strokeCoverage(a, area.w, area.h, -inner, center, bands, insetGrid)
          const p = new Float32Array(b.w * b.h)
          const depth = bands ? new Uint8Array(p.length) : burst ? new Float32Array(p.length) : null
          // Shape burst uses the same chamfer metric as the frame. The
          // two endpoints lie one step beyond the visible stroke.
          const outward = burst && !bands && outer ? frameDistance(a, area.w, area.h) : null
          const inward = burst && !bands && inner ? frameDistance(a, area.w, area.h, true) : null
          const insetStroke = inner && !outer ? new Float32Array(b.w * b.h) : null
          const frameShape = insetStroke && path && !e.overprint ? new Float32Array(insetStroke.length) : null
          for (let y = 0, j = 0; y < b.h; y++)
            for (let x = 0; x < b.w; x++, j++) {
              const k = (y + margin) * area.w + x + margin
              if (bands) depth[j] = bands[k]
              else if (burst) {
                const t = center
                  ? (outer + 1 + (a[k] >= 0.5 ? inward[k] - 1 : -outward[k])) / (width + 2)
                  : outer ? 1 - outward[k] / (width + 1) : inward[k] / (width + 1)
                depth[j] = t
              }
              if (outer && inner) {
                p[j] = clamp01(outside[k] - inside[k])
                continue
              }
              const border = clamp01(outside[k] - a[k])
              // A stroke and the content partition the silhouette at a soft
              // edge. Undo the later source-over attenuation on its outer part.
              const paint = splitFrame ? 1 : l.fillOpacity ?? 1
              let coverage = shape[j] * paint * (l.opacity ?? 1)
              // A raster mask can cut the opacity of a translucent shape.
              // Use the same byte that will cover the frame at paint time.
              if (path && doc.depth === 8 && !splitFrame) coverage = Math.round(coverage * 255) / 255
              p[j] = border > 0 && coverage < 1 ? clamp01(border / (1 - coverage)) : 0
              if (inner) insetStroke[j] = clamp01((a[k] - inside[k]) / (path ? 1 : shape[j] || 1))
              if (frameShape) frameShape[j] = a[k]
            }
          const emboss = styleItems(l, 'bevel').find((f) => f.style === 'stroke emboss')
          // Knockout frames are painted against the original backdrop,
          // then joined to the styled layer through the frame edge. Keep
          // paint alpha (including gradient transparency) out of that edge.
          const separatePaint = doc.depth === 8 && !b.ink && !e.overprint && !splitFrame
          const lights = emboss || (separatePaint && !frameShape) ? [] : null
          if (emboss) bevel(emboss, b, silhouette, doc, add, l, { center, outside: !inner, width, lights })
          if (outer) add(inner ? 'over' : 'behind', e, p, false, depth, null, lights,
            center && separatePaint && !path && !legacyVectorGrid(doc))
          else if (inner) add(path ? 'over' : 'inside', e, insetStroke, false, depth, frameShape, lights)
        }
      }
    }
  }
  result.behind.push(...outerFace)
  return result
}
