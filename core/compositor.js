import {
  nativeData,
  decodeLinear,
  encodeLinear,
  straightData,
  capturedData,
  samplePrecise,
  normalizedOutput,
  quantizeTile,
  grayCopy,
} from './precision.js'
import { surface } from './surface.js'
import { photoshopWord } from './precision-word.js'
import {
  clamp01,
  makeBlend,
  blendIf,
  noise,
  mapDither,
  dissolved,
  dissolvedFill,
  processBlend,
  usesBlendFill,
  fill8,
} from './blend.js'
import { boxFor, intersection, readPixels, readChannel, maskPlane } from './planes.js'
import { hasStyles, styleLayers } from './styles.js'
import { passBlend } from './pass-blend.js'
import { floatOver } from './float-blend.js'
import { compositeWords } from './word-blend.js'
import { textColors, textMix, restoreTextPrimaries } from './type-blend.js'
import { legacySampling } from './pattern-origin.js'
import { float2026, throughCC2017, throughCS5 } from './render-version.js'
import { shapeParts, mergeShapeParts, restoreOuterCoverage } from './shape-paint.js'
import { fillPixels } from './fills.js'
import { applyGradientPhase } from './gradient-dither.js'
import { redrawOpacityPhase } from './gradient-opacity.js'
import { pageGrainPixels } from './gradient-page.js'
import { makeColorTransform, processTransform } from './tone.js'
import {
  separatedMode,
  processCodec,
  separate,
  showInks,
  processOutput,
  captureInks,
  storedInks,
} from './process-pixels.js'

const passValue = (v) => v
function blank(b) {
  const a = new Float32Array(b.w * b.h * 4)
  if (b.ink) a.black = new Float32Array(b.w * b.h)
  return a
}
function duplicate(a) {
  const result = a.slice()
  if (a.black) result.black = a.black.slice()
  return result
}
function transferCurve(a, curve) {
  if (a)
    for (let i = 0; i < a.length; i += 4) {
      a[i] = curve(a[i])
      a[i + 1] = curve(a[i + 1])
      a[i + 2] = curve(a[i + 2])
    }
  return a
}
// A newly painted grayscale layer is converted to one channel by the
// PSD layer writer. Use the same samples for blending now as after reopen.
// In a 32-bit document the luminance of a byte source is computed BEFORE
// decoding its transfer curve. Native floats already represent linear light.
function graySamples(a, depth, float = false) {
  if (!a) return a
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] === a[i + 1] && a[i] === a[i + 2]) continue
    let v = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]
    if (depth === 8) v = Math.round(v * 255) / 255
    else if (depth === 16 && !float) v = photoshopWord(Math.round(v * 65535)) / 65535
    a[i] = a[i + 1] = a[i + 2] = v
  }
  return a
}
function pixels(canvas, x, y, b, linear = false) {
  const data = straightData(canvas) || capturedData(canvas)
  if (data) {
    const a = samplePrecise(data, x, y, b, linear)
    if (b.gray) graySamples(a, b.depth, data.data instanceof Float32Array)
    return linear && !(data.data instanceof Float32Array) ? transferCurve(a, decodeLinear) : a
  }
  const p = readPixels(canvas, x, y, b)
  if (!p) return null
  const a = blank(b)
  if (p.w === b.w && p.h === b.h) for (let i = 0; i < a.length; i++) a[i] = p.data[i] / 255
  else
    for (let row = 0; row < p.h; row++) {
      const start = 4 * ((p.y - b.y + row) * b.w + p.x - b.x)
      for (let i = 0; i < p.w * 4; i++) a[start + i] = p.data[4 * row * p.w + i] / 255
    }
  if (b.gray) graySamples(a, b.depth)
  return linear ? transferCurve(a, decodeLinear) : a
}

function solid(b, color, alpha = 1) {
  const a = blank(b)
  for (let i = 0; i < a.length; i += 4) {
    a[i] = color.r / 255
    a[i + 1] = color.g / 255
    a[i + 2] = color.b / 255
    a[i + 3] = alpha
  }
  return a
}
function interpolate(back, src, weight, mask, text, byte = false) {
  for (let i = 0, j = 0; i < back.length; i += 4, j++) {
    const t = weight * (mask ? mask[j] : 1)
    if (!t) continue
    if (byte && !back.black) {
      // A pass-through folder interpolates two complete states. Quantize
      // their contributions separately before normalizing the color.
      const m = Math.round(t * 255)
      const v = Math.round(m * src[i + 3])
      const a = Math.round((255 - m) * back[i + 3]) + v
      const mix = a ? Math.round((255 * v) / a) : 0
      for (let k = i; k < i + 3; k++)
        back[k] = Math.round(back[k] * (255 - mix) + src[k] * mix) / 255
      back[i + 3] = a / 255
      continue
    }
    const u = (1 - t) * back[i + 3],
      v = t * src[i + 3],
      a = u + v
    if (text && v && u) {
      for (let k = 0; k < 3; k++)
        back[i + k] = textMix(text, k, back[i + k], src[i + k], v / a)
    } else if (a > 0) {
      back[i] = (back[i] * u + src[i] * v) / a
      back[i + 1] = (back[i + 1] * u + src[i + 1] * v) / a
      back[i + 2] = (back[i + 2] * u + src[i + 2] * v) / a
      if (back.black) back.black[j] = (back.black[j] * u + src.black[j] * v) / a
    }
    back[i + 3] = a
  }
}

// Blend straight RGBA with byte-precision intermediates. Photoshop
// rounds the uncovered and overlapping contributions independently.
// Ordinary modes paint the backdrop before adding the exposed source.
function ordinary(back, src, i, d, s, blend, tmp) {
  const a = s + Math.round((d * (255 - s)) / 255)
  if (!blend || !d) {
    const t = Math.round((255 * s) / a)
    for (let k = i; k < i + 3; k++) back[k] = Math.round(back[k] * (255 - t) + src[k] * t) / 255
    if (back.black) {
      const j = i / 4
      back.black[j] = Math.round(back.black[j] * (255 - t) + src.black[j] * t) / 255
    }
  } else {
    blend(tmp, back[i], back[i + 1], back[i + 2], src[i], src[i + 1], src[i + 2], 1)
    const t = Math.round((255 * (a - d)) / a)
    for (let k = 0; k < 3; k++) {
      const c = Math.round(tmp[k] * 255) / 255
      const overlap = Math.round(back[i + k] * (255 - s) + c * s) / 255
      back[i + k] = Math.round(overlap * (255 - t) + src[i + k] * t) / 255
    }
  }
  back[i + 3] = a / 255
}

// The eight Fill-sensitive modes first mix the modified backdrop
// with the uncovered source. Then fade that complete state by q.
function scaled(back, src, i, d, f, q, mode) {
  const painted = d + Math.round(((255 - d) * f) / 255)
  const exposed = Math.round(((painted - d) * 255) / painted)
  const v = Math.round((q * painted) / 255)
  const a = Math.round(((255 - q) * d) / 255) + v
  const mix = a ? Math.round((255 * v) / a) : 0
  for (let k = i; k < i + 3; k++) {
    const b = Math.round(back[k] * 255)
    const s = Math.round(src[k] * 255)
    const blend = fill8(mode, b, s, f)
    const c = Math.round((blend * (255 - exposed) + s * exposed) / 255)
    back[k] = Math.round((b * (255 - mix) + c * mix) / 255) / 255
  }
  back[i + 3] = a / 255
}

function fadeByte(back, i, weight, r, g, b, alpha) {
  const added = Math.round(weight * back[i + 3])
  const total = Math.round((255 - weight) * alpha) + added
  const t = total ? Math.round((255 * added) / total) : 0
  back[i] = Math.round(r * (255 - t) + back[i] * t) / 255
  back[i + 1] = Math.round(g * (255 - t) + back[i + 1] * t) / 255
  back[i + 2] = Math.round(b * (255 - t) + back[i + 2] * t) / 255
  back[i + 3] = total / 255
}

// Knockout draws on the saved backdrop first. Shape and opacity then
// replace that share of the *current* stack, including any earlier cut.
function knockoutByte(back, base, src, i, q, fill, mode, blend, special, tmp) {
  if (!q) return
  const r = back[i], g = back[i + 1], b = back[i + 2], alpha = back[i + 3]
  const f = Math.round(255 * fill), d = Math.round(255 * base[i + 3])
  for (let k = i; k < i + 4; k++) back[k] = base[k]
  if (f) {
    if (special) scaled(back, src, i, d, f, 255, mode)
    else ordinary(back, src, i, d, f, blend, tmp)
  }
  if (q < 255) fadeByte(back, i, q, r, g, b, alpha)
}

// "This Layer" attenuates coverage for ordinary modes and Fill for
// special modes. "Underlying Layer" acts on the finished composition.
// A transparent backdrop cannot reject the incoming paint.
function compositeByte(back, src, i, mask, opacity, fill, mode, blend, special, shapes, gate, tmp, base) {
  const d = Math.round(back[i + 3] * 255)
  const source = gate?.source, underlying = gate?.underlying
  const strength = Math.round(255 * opacity)
  const fade = underlying
    ? strength - Math.round(d * (strength / 255 - underlying(back, i, opacity)))
    : 255
  if (!fade) return
  const r = back[i], g = back[i + 1], b = back[i + 2]
  const alpha = underlying ? 1 : opacity
  const intrinsic = src[i + 3]
  if (special || base) {
    // With Transparency Shapes Layer off only the layer's own alpha
    // moves into Fill, even at 100% Fill. Masks stay with opacity.
    const f = fill * (shapes ? 1 : intrinsic)
    const cut = Math.round(255 * (source ? source(src, i, f) : f))
    const q = Math.round(255 * alpha * mask * (shapes ? intrinsic : 1))
    if (!q) return
    if (base) knockoutByte(back, base, src, i, q, cut / 255, mode, blend, special, tmp)
    else if (cut) scaled(back, src, i, d, cut, q, mode)
    else return
  } else {
    let s = Math.round(intrinsic * mask * Math.round(255 * alpha * fill))
    if (source) s = Math.round(255 * source(src, i, s / 255))
    if (!s) return
    ordinary(back, src, i, d, s, blend, tmp)
  }
  if (fade !== 255) fadeByte(back, i, fade, r, g, b, d / 255)
}

// Porter-Duff source-over for non-premultiplied colors. A knockout replaces
// the destination with a saved group or document backdrop within its shape.
export function compositeOver(back, src, l, b, mask = null, base = null) {
  const fill = l.fillOpacity ?? 1,
    opacity = l.opacity ?? 1
  const mode = l.blendMode,
    blend = (b.ink ? processBlend : makeBlend)(mode, fill, l.transparencyShapesLayer !== false, b.depth)
  const shapeTest = blendIf(l.blendingRanges, b.linear, b.ink, b.depth),
    dissolve = mode === 'dissolve'
  const restricted = l.channelBlendingRestrictions
  const red = !restricted?.includes(0),
    green = !restricted?.includes(1),
    blue = !restricted?.includes(2),
    black = b.ink && !restricted?.includes(3)
  const tmp = [0, 0, 0]
  // A translucent style pass uses the same byte overlap as a pixel
  // layer. Special Fill modes still need the unscaled style strength.
  const byteLayer = b.depth === 8 && !b.ink &&
    (l.id != null || (l.isStylePaint && !usesBlendFill(mode)))
  const compareByte = byteLayer && (mode === 'lighter color' || mode === 'darker color')
  const type = l.text && b.typeDoc && !base && !dissolve && textColors(b.typeDoc, l)
  const special = usesBlendFill(mode)
  // Normal compositing rounds every process channel at the layer
  // boundary, including Lab axes and the edges of overlapping shapes.
  const inkNormal = b.depth === 8 && b.ink && mode === 'normal' &&
    (l.type === 'pixel' || l.type === 'vector') && !shapeTest && !l.isStylePaint
  const useBytes = (byteLayer || inkNormal) && !type && !dissolve && !base && !restricted?.length
  const knockout = byteLayer && base && !l.isStylePaint && !dissolve && !restricted?.length
  const shapes = l.transparencyShapesLayer !== false
  if (b.depth === 16 && !b.ink?.lab && !base && !shapeTest && !restricted?.length &&
      l.type === 'pixel' && !l.isStylePaint &&
      !(mode === 'normal' && !mask && opacity === 1 && fill === 1 && l === b.typeDoc?.layers[0]) &&
      compositeWords(back, src, l, mask, blend, tmp)) return
  if (b.depth === 32 && float2026(b.typeDoc) &&
      !b.ink && !b.gray && !base && !shapeTest && !restricted?.length &&
      (l.type === 'pixel' || l.type === 'vector') && shapes &&
      mode === 'normal' && fill === 1 && Number.isInteger(opacity * 255))
    return floatOver(back, src, l, b.typeDoc, mask)
  for (let i = 0, j = 0; i < src.length; i += 4, j++) {
    const intrinsic = src[i + 3]
    if (intrinsic <= 0 && !l.frameMask?.[j] && !(knockout && !shapes)) continue
    const coverage = mask ? intrinsic * mask[j] : intrinsic
    let shape = coverage * opacity
    let amount = fill
    if (dissolve) {
      const x = b.x + (j % b.w),
        y = b.y + Math.floor(j / b.w)
      // On a shape, vector antialiasing is applied after the stochastic
      // visibility decision. Pixel-layer transparency is sampled as grain.
      shape = l.isStylePaint
        ? dissolvedFill(x, y, Math.round(255 * coverage * opacity) / 255)
        : l.vectorFill && l.vectorMask?.paths?.length
          ? dissolved(x, y, opacity, 1, b.depth) * coverage
          : dissolved(x, y, opacity, coverage, b.depth)
      amount = l.isStylePaint ? 1 : dissolvedFill(x, y, fill)
    }
    // The surviving part of a dissolved shape still has byte coverage.
    if (dissolve && l.vectorFill && l.vectorMask?.paths?.length &&
        byteLayer && !base && !shapeTest && !restricted?.length && !l.isStylePaint) {
      const s = Math.round(255 * shape * amount)
      if (s) ordinary(back, src, i, Math.round(255 * back[i+3]), s, null, tmp)
      continue
    }
    // An opaque legacy Multiply frame mixes the solid stroke toward
    // white before the byte multiply. Keep normal source-over alpha
    // when the paint or its backdrop is translucent.
    const tintFrame = l.tintFrame && shape === 1 && back[i + 3] === 1
    if (knockout || (useBytes && !tintFrame && (shapeTest || fill !== 1 || shape < 1 || (blend && back[i + 3] < 1)))) {
      compositeByte(back, src, i, mask ? mask[j] : 1, opacity, fill, mode, blend, special, shapes, shapeTest, tmp, base)
      continue
    }
    if (shapeTest) shape *= shapeTest(src, back, i)
    if (compareByte || (type && byteLayer)) shape = Math.round(255 * shape) / 255
    if (!shape && !l.frameMask?.[j]) continue
    if (tintFrame) amount = 1
    const a = shape * amount
    // The frame path knocks out lower effects even at a transparent
    // gradient stop. Paint opacity controls only the new color.
    if (base && l.frameMask) shape = l.frameMask[j] * opacity
    // A frame and a translucent vector fill share the same antialiased
    // contour. Knock out the fraction of the contour that the frame
    // occupies, while painting only its absolute pixel coverage.
    if (base && l.frameShape?.[j]) shape = clamp01(shape / l.frameShape[j])
    if (!base && !a) continue
    const origin = base || back,
      da = origin[i + 3],
      prev = back[i + 3]
    const x = tintFrame ? 1 - (1 - src[i]) * fill : src[i],
      y = tintFrame ? 1 - (1 - src[i + 1]) * fill : src[i + 1],
      z = tintFrame ? 1 - (1 - src[i + 2]) * fill : src[i + 2]
    const r = origin[i],
      g = origin[i + 1],
      k = origin[i + 2]
    const before = base ? prev * (1 - shape) : da * (1 - a)
    if (base && !da && l.isStylePaint && !b.ink && b.depth === 8 &&
        !l.frameMask && fill === 1 && mode === 'normal') {
      // On transparent paper the frame and the remaining paint are
      // two independent coverage bytes, even along a shared outline.
      const edge = Math.round(a * 255)
      const total = edge + Math.round(before * 255)
      const mix = total ? Math.round(edge * 255 / total) : 0
      for (let k = i; k < i + 3; k++)
        back[k] = Math.round(back[k] * (255 - mix) + src[k] * mix) / 255
      back[i + 3] = total / 255
      continue
    }
    const under = base ? da * (shape - a) : 0
    const alpha = a + before + under
    let pr = x,
      pg = y,
      pb = z
    if (blend && da) {
      if (b.ink) blend(tmp, r, g, k, x, y, z, intrinsic, origin.black[j], src.black[j])
      else blend(tmp, r, g, k, x, y, z, intrinsic)
      pr += da * (tmp[0] - x)
      pg += da * (tmp[1] - y)
      pb += da * (tmp[2] - z)
    }
    if (type && alpha > 0 && da && a < 1) {
      // On opaque paper the Fill slider changes glyph paint before its
      // antialiased edge is blended. On transparent paper normalize by
      // the actual rounded output alpha, as for ordinary byte layers.
      const tint = byteLayer && fill !== 1 && da === 1
      const total = byteLayer ? Math.round(alpha * 255) / 255 : alpha
      const t = tint ? shape : total ? a / total : 0
      const color = (k, v) => {
        const bg = back[i + k]
        const paint = tint ? textMix(type, k, bg, v, fill) : v
        const mixed = textMix(type, k, bg, paint, t)
        return byteLayer ? Math.round(255 * mixed) / 255 : mixed
      }
      if (red) back[i] = color(0, pr)
      if (green) back[i + 1] = color(1, pg)
      if (blue) back[i + 2] = color(2, pb)
    } else if (alpha > 0) {
      const output = blend && !b.linear ? clamp01 : passValue
      if (red) back[i] = output((back[i] * before + pr * a + r * under) / alpha)
      if (green) back[i + 1] = output((back[i + 1] * before + pg * a + g * under) / alpha)
      if (blue) back[i + 2] = output((back[i + 2] * before + pb * a + k * under) / alpha)
      if (black) {
        const dst = origin.black[j],
          s = src.black[j]
        const pk = blend && da ? s + da * (tmp[3] - s) : s
        back.black[j] = output((back.black[j] * before + pk * a + dst * under) / alpha)
      }
    }
    back[i + 3] = alpha
    if (l.isStylePaint && b.depth === 8 && !b.ink) {
      for (let k = i; k < i + 4; k++) back[k] = Math.round(back[k] * 255) / 255
    }
  }
}

function adjustment(back, l, b, mask, doc) {
  const transform = b.ink ? processTransform(l.adjustment, doc, b.ink) : makeColorTransform(l.adjustment, doc)
  if (!transform) return
  const fill = l.fillOpacity ?? 1,
    opacity = fill * (l.opacity ?? 1)
  const blend = (b.ink ? processBlend : makeBlend)(
      l.blendMode,
      fill,
      l.transparencyShapesLayer !== false,
      b.depth,
    ),
    tmp = [0, 0, 0],
    adjusted = [0, 0, 0]
  const gate = blendIf(l.blendingRanges, b.linear, b.ink, b.depth)
  const restrictions = l.channelBlendingRestrictions
  // An adjustment produces a device sample at the document's depth.
  // Keep the same value when a later layer blends over that adjustment
  // directly or over its smart-object preview on the same pixel grid.
  const max = doc.depth === 8 ? 255 : 65535
  // LUT export also runs through this function. Its continuous sample
  // coordinates do not cross a raster layer boundary.
  const bound = b.ink || (doc.depth === 8 && !b.grade)
    ? (v) => Math.round(Math.fround(clamp01(v)) * max) / max
    : doc.depth === 32 ? passValue : clamp01
  const dither =
    !b.grade &&
    doc.depth !== 32 &&
    (l.adjustment.type === 'color lookup' || l.adjustment.type === 'gradient map') &&
    l.adjustment.dither
  for (let i = 0, j = 0; i < back.length; i += 4, j++) {
    if (!back[i + 3]) continue
    const coverage = mask ? mask[j] : 1
    let t = opacity * coverage
    if (l.blendMode === 'dissolve') {
      const x = b.x + (j % b.w), y = b.y + Math.floor(j / b.w)
      t = dissolved(x, y, l.opacity ?? 1, coverage, doc.depth) * dissolvedFill(x, y, fill)
    }
    if (gate) t *= gate(back, back, i)
    if (!t) continue
    const r = back[i],
      g = back[i + 1],
      k = back[i + 2]
    const processBlack = back.black?.[j]
    const jitter = dither && l.adjustment.type === 'gradient map'
      ? mapDither(b.x + (j % b.w), b.y + Math.floor(j / b.w), doc)
      : 0
    transform(adjusted, r, g, k, processBlack, jitter)
    if (!b.grade && doc.depth === 8 && l.adjustment.type === 'exposure')
      for (let c = 0; c < 3; c++) adjusted[c] = bound(adjusted[c])
    if (dither && l.adjustment.type === 'color lookup') {
      const delta =
        (noise(b.x + (j % b.w), b.y + Math.floor(j / b.w), l.id) - 0.5) /
        (doc.depth === 16 ? 32768 : 255)
      for (let c = 0; c < (b.ink ? 4 : 3); c++) adjusted[c] += delta
    }
    const rgb = blend
      ? blend(tmp, r, g, k, adjusted[0], adjusted[1], adjusted[2], 1, processBlack, adjusted[3])
      : adjusted
    if (b.ink && !restrictions?.includes(3))
      back.black[j] = bound(processBlack + (rgb[3] - processBlack) * t)
    if (!restrictions?.includes(0)) back[i] = bound(r + (rgb[0] - r) * t)
    if (!restrictions?.includes(1)) back[i + 1] = bound(g + (rgb[1] - g) * t)
    if (!restrictions?.includes(2)) back[i + 2] = bound(k + (rgb[2] - k) * t)
  }
}

function isolateSource(l, b, state) {
  if (l.children) {
    const board = l.artboard
    const color =
      board?.backgroundType === 1
        ? { r: 255, g: 255, b: 255 }
        : board?.backgroundType === 2
          ? { r: 0, g: 0, b: 0 }
          : board?.backgroundType === 4
            ? board.color
            : null
    const src = color ? separate(solid(b, color), b) : blank(b)
    if (color && state.doc.depth === 32) transferCurve(src, decodeLinear)
    const rect = board?.rect
    if (rect && (rect.left >= b.x + b.w || rect.top >= b.y + b.h || rect.right <= b.x || rect.bottom <= b.y))
      return null
    // An isolated group starts a new compositing context. Neither shallow
    // nor deep knockout inside can reach the document backdrop through it.
    const initial = duplicate(src)
    stack(src, l.children, b, { ...state, shallow: initial, deep: initial })
    if (rect)
      for (let y = 0; y < b.h; y++)
        for (let x = 0; x < b.w; x++) {
          if (x + b.x < rect.left || y + b.y < rect.top || x + b.x >= rect.right || y + b.y >= rect.bottom)
            src[(y * b.w + x) * 4 + 3] = 0
        }
    return src
  }
  if (l.pageGrain) {
    const ramp = pageGrainPixels(state.doc, l, b)
    if (ramp) return ramp
  }
  if (l.vectorFill && (!l.canvas || l.forceVector)) {
    if (liveOutline(l)) {
      const phased = redrawOpacityPhase(state.doc, l, b)
      if (phased) return phased
      const src = mergeShapeParts(outlineParts(l, b, state))
      return l.gradientPhase?.redraw ? applyGradientPhase(src, state.doc, l, b) : src
    }
    if (l.vectorStroke?.fillEnabled === false) return blank(b)
    const fill = fillPixels(l.vectorFill, l, b, state.doc)
    const src = state.doc.depth === 32
      ? transferCurve(fill, decodeLinear)
      : fill?.black
        ? fill
        : separate(fill, b)
    return l.gradientPhase?.redraw ? applyGradientPhase(src, state.doc, l, b) : src
  }
  if (l.canvas) {
    const src = separate(pixels(l.canvas, l.left || 0, l.top || 0, b, state.doc.depth === 32), b, l.canvas, l)
    // With Transparency Shapes Layer off a cut can reach a whole
    // tile outside the layer raster. Its mask still limits that area.
    if (!src) return l.knockout && l.transparencyShapesLayer === false ? blank(b) : null
    if (l.text && state.doc.mode === 'RGB' && state.doc.depth === 8)
      restoreTextPrimaries(l.text, straightData(l.canvas) || capturedData(l.canvas), src)
    if (liveOutline(l) && !l.gradientPhase) restoreOuterCoverage(src, state.doc, l, b)
    return l.gradientPhase ? applyGradientPhase(src, state.doc, l, b) : src
  }
  return null
}

function applyClips(src, clips, b, state) {
  // The clipped stack changes the base's color, never its silhouette.
  const opaque = duplicate(src)
  for (let i = 3; i < opaque.length; i += 4) opaque[i] = 1
  for (const clip of clips) paint(opaque, clip, [], b, state)
  if (src.black) src.black.set(opaque.black)
  for (let i = 0; i < opaque.length; i += 4) {
    src[i] = opaque[i]
    src[i + 1] = opaque[i + 1]
    src[i + 2] = opaque[i + 2]
  }
}

function sourceMask(l, b, part) {
  if (part === 'none') return null
  // A rebuilt outline already contains the vector silhouette. Reapplying it
  // here would square edge coverage and clip away exterior strokes.
  if (liveOutline(l) && (!l.canvas || l.forceVector))
    return part === 'vector' ? null : maskPlane(l, b, 'user')
  return maskPlane(l, b, part)
}
function effectShape(l, b, state, src = null, mask = undefined) {
  const m = mask === undefined ? sourceMask(l, b, l.effectMaskPart) : mask
  const p = new Float32Array(b.w * b.h)
  if (l.transparencyShapesLayer === false) {
    // With Transparency Shapes Layer off, pixel extents no longer
    // constrain independent clips or ungrouped interior effects.
    // User and vector masks still gate the result.
    p.fill(1)
  } else if (!src && l.canvas && !l.forceVector) {
    p.set(readChannel(l.canvas, l.left || 0, l.top || 0, b, 3))
  } else {
    const rgba = src || isolateSource(l, b, state)
    if (rgba) for (let i = 0; i < p.length; i++) p[i] = rgba[i * 4 + 3]
  }
  if (m) for (let i = 0; i < p.length; i++) p[i] *= m[i]
  return p
}

function liveOutline(l) {
  return l.vectorFill && l.vectorStroke?.strokeEnabled && l.vectorMask?.paths?.length && !l.vectorMask.disable
}

function outlineParts(l, b, state) {
  const parts = shapeParts(state.doc, l, b)
  const { fill, stroke } = parts
  if (state.doc.depth === 32) {
    transferCurve(fill, decodeLinear)
    if (stroke) transferCurve(stroke, decodeLinear)
  }
  return parts
}

// A cached shape is already painted with its outline. Clipping and
// interior effects only modify its fill. Recover a separate outline
// without applying antialiasing to the layer's silhouette twice.
function splitOutline(l, b, state, source) {
  if (!liveOutline(l)) return
  let parts
  try {
    parts = outlineParts(l, b, state)
  } catch {
    // A pattern or legacy paint may have no decodable definition.
    // In that case retain the imported raster fallback.
    return
  }
  if (!parts.coverage) return
  const { fill, stroke, coverage } = parts
  if (
    state.doc.depth !== 32 &&
    !b.ink &&
    l.canvas &&
    !l.forceVector &&
    l.vectorStroke.fillEnabled !== false &&
    l.vectorFill.type === 'color' &&
    l.vectorStroke.content?.type === 'color'
  ) {
    // For two constant colors, the native cache also tells us the exact
    // subpixel coverage along the inner edge and every dash.
    const x = stroke[0] - fill[0],
      y = stroke[1] - fill[1],
      z = stroke[2] - fill[2]
    const norm = x * x + y * y + z * z
    if (norm > 0.01) {
      for (let i = 0, j = 0; j < coverage.length; i += 4, j++) {
        if (source[i + 3] <= 0) continue
        const r = source[i] - fill[0],
          g = source[i + 1] - fill[1],
          b = source[i + 2] - fill[2]
        const t = clamp01((r * x + g * y + b * z) / norm)
        const residual = Math.max(Math.abs(r - t * x), Math.abs(g - t * y), Math.abs(b - t * z))
        if (residual * source[i + 3] <= 2 / 255) coverage[j] = t
      }
    }
  }
  // A fully covered pixel is entirely from the outline. Keep its native
  // color, including baked gradient, pattern and older blend semantics.
  if (l.canvas && !l.forceVector) {
    for (let i = 0, j = 0; j < coverage.length; i += 4, j++) {
      if (coverage[j] !== 1 || !source[i + 3]) continue
      for (let k = i; k < i + 3; k++) stroke[k] = source[k]
      if (b.ink) stroke.black[j] = source.black[j]
    }
  }
  return parts
}

function paintStyled(back, src, l, b, state, mask, base, clips, groupOpacity = 1) {
  // Layer opacity fades the assembled style once, including portions
  // where shadows, fills and strokes overlap.
  if (l.opacity < 1 && l.blendMode !== 'dissolve') {
    const work = duplicate(back)
    paintStyled(work, src, { ...l, opacity: 1 }, b, state, mask, base, clips, l.opacity)
    interpolate(back, work, l.opacity, null, null, b.depth === 8)
    return
  }
  const shape = effectShape(l, b, state, src, mask)
  const independent = clips.length && l.blendClippendElements === false
  // For independent clips, paint the interior on the original backdrop
  // and the outside stroke on a separate copy. Only then interpolate
  // along the common edge. Attenuating the frame by the layer's Fill
  // would round both contributions against an already tinted background.
  const splitFrame = independent && l.blendInteriorElements && l.fillOpacity < 1 &&
    l.effects?.stroke?.some(e => e.enabled !== false && e.present !== false &&
      !e.overprint && e.position === 'outside')
  // The larger tile used by a shadow must retain the document's
  // precision. A folder can itself contain translucent styled children.
  const readShape = (q) => effectShape(l, { ...b, ...q }, state)
  const splitShadow = b.depth === 8 && !b.ink && !l.blendInteriorElements &&
    l.transparencyShapesLayer !== false && !independent && !base && !liveOutline(l) &&
    l.blendMode !== 'dissolve'
  const fx = hasStyles(l.effects)
    ? styleLayers(l, b, state.doc, readShape, shape, splitFrame, splitShadow)
    : { behind: [], inside: [], above: [], over: [] }
  const outline = splitOutline(l, b, state, src)
  const knockout = (v) => v.knockout
  const before = [fx.behind, fx.inside, fx.above, fx.over].some((rows) => rows.some(knockout))
    ? duplicate(back) : null
  // A centered frame on the same silhouette as the layer paint
  // participates on both sides of that edge. Interpolating the shape
  // first changes byte rounding, particularly at a one-pixel border.
  const splitCenter = !l.blendInteriorElements && fx.over.length && fx.over.every(v => v.sharedEdge)
  const draw = (into, items, opacity = 1, otherSide) => {
    for (const v of items) {
      // A non-overprinting frame replaces the content and other effects
      // under its coverage, even if its own paint is partly transparent.
      // Photoshop uses effect opacity and the falloff as Fill for
      // special blend modes. This moves the source toward the neutral
      // color before burn/dodge clipping. Overprint also mixes in the
      // layer opacity before the finished layer is faded as a whole.
      const fill = v.opacity * (v.overprint ? groupOpacity : 1)
      // Style colors are byte paints before their own opacity is applied.
      // A fractional swatch can otherwise tint every translucent edge.
      if (b.depth === 8 && !b.ink)
        for (let i = 0; i < v.src.length; i += 4)
          for (let k = i; k < i + 3; k++) v.src[k] = Math.round(Math.fround(v.src[k] * 255)) / 255
      // A style uses a single, opacity-scaled mask. Dissolve applies
      // the Fill grain to this mask, not independent layer thresholds.
      const fold = b.depth === 8 && !b.ink && !v.knockout
      if (fold)
        for (let i = 3; i < v.src.length; i += 4)
          v.src[i] = Math.round(Math.round(Math.fround(v.src[i] * 255)) * fill) / 255
      const amount = fold ? 1 : fill
      const options = v.blendMode === 'dissolve'
        ? { blendMode: v.blendMode, opacity: amount * opacity, isStylePaint: true }
        : { blendMode: v.blendMode, fillOpacity: amount, opacity, transparencyShapesLayer: false, isStylePaint: true }
      if (v.lighting) {
        // Shade the frame paint and its backdrop before mixing a
        // partially covered edge into the rest of the styled layer.
        const work = duplicate(v.knockout ? before : into)
        const reader = state.doc.versionInfo?.readerName
        if (v.knockout && v.blendMode === 'multiply' && fill < 1 && b.depth === 8 && !b.ink &&
            (throughCS5(reader) || (v.sharedEdge && throughCC2017(reader)))) options.tintFrame = true
        compositeOver(work, separate(v.src, b), options, b)
        draw(work, v.lighting)
        if (v.frameShape) {
          // Clip the lit paint to the original vector outline first.
          // Its share of that outline replaces the fill, so a soft
          // boundary must not attenuate the light a second time.
          for (let j = 0; j < v.frameMask.length; j++) {
            const coverage = v.frameShape[j]
            if (coverage) v.frameMask[j] = clamp01(v.frameMask[j] / coverage)
            v.frameShape[j] = 1 - coverage
          }
          interpolate(work, before, 1, v.frameShape, null, b.depth === 8)
        }
        interpolate(into, work, 1, v.frameMask, null, b.depth === 8)
        if (otherSide) interpolate(otherSide, work, 1, v.frameMask, null, true)
        continue
      }
      if (v.frameShape) options.frameShape = v.frameShape
      if (v.frameMask) options.frameMask = v.frameMask
      compositeOver(into, separate(v.src, b), options, b, null, v.knockout ? before : null)
    }
  }
  let interior
  if (fx.underlay) {
    // Both passes use the original mask. draw folds opacity into its
    // own copy and must not scale the mask again on the second pass.
    draw(back, fx.underlay.map((v) => ({ ...v, src: v.src.slice() })))
    interior = duplicate(back)
    draw(interior, fx.underlay)
  }
  draw(back, fx.behind, l.opacity ?? 1)
  if (!interior && !fx.inside.length && !fx.above.length && !outline && !splitCenter) {
    paintContent(back, src, l, b, state, mask, base, clips, splitFrame && before)
  } else {
    // All interior styles share the shape's coverage and layer opacity.
    // With "Blend Interior Effects as Group", the layer blend runs last.
    const isolated = l.blendInteriorElements ? blank(b) : interior || duplicate(back)
    if (outline) src = outline.fill
    // Grouped clips change the source color before the base's blend.
    if (clips.length && !independent) applyClips(src, clips, b, state)
    const retain = l.blendInteriorElements && l.transparencyShapesLayer === false
      ? new Float32Array(src.length / 4) : null
    if (retain || l.transparencyShapesLayer !== false) {
      for (let i = 3, j = 0; i < src.length; i += 4, j++) {
        if (retain) retain[j] = src[i]
        src[i] = 1
      }
    }
    compositeOver(
      isolated,
      src,
      {
        ...l,
        opacity: 1,
        fillOpacity: l.blendInteriorElements ? 1 : l.fillOpacity,
        blendMode: l.blendInteriorElements ? 'normal' : l.blendMode,
      },
      b,
      null,
      base,
    )
    // Independent clips sit above the blended base. Ungrouped interior
    // effects remain above those clips. When grouped, they travel with
    // the base instead and are covered by independent clips.
    if (independent && !l.blendInteriorElements)
      for (const clip of clips) paint(isolated, clip, [], b, state)
    if (outline) {
      // Photoshop paints the vector edge above interior overlays but
      // below the separate frame style. It follows layer Opacity, not Fill.
      const frame = (v) => v.knockout || v.overprint
      draw(
        isolated,
        fx.inside.filter((v) => !frame(v)),
      )
      const edge = l.blendInteriorElements ? blank(b) : duplicate(back)
      compositeOver(
        edge,
        outline.stroke,
        {
          ...l,
          fillOpacity: 1,
          opacity: 1,
          blendMode: l.blendInteriorElements ? 'normal' : l.blendMode,
        },
        b,
        null,
        base,
      )
      interpolate(isolated, edge, 1, outline.coverage)
      draw(isolated, fx.inside.filter(frame))
    } else draw(isolated, fx.inside)
    if (l.blendInteriorElements) {
      // Grouped interior effects change the base's paint. Its original
      // transparency applies once before any independent clipping.
      if (retain) for (let i = 3, j = 0; i < isolated.length; i += 4, j++) isolated[i] *= retain[j]
      if (independent || fx.above.length) {
        const work = duplicate((splitFrame && before) || back)
        compositeOver(work, isolated, { ...l, opacity: 1 }, b, null, base)
        if (independent) for (const clip of clips) paint(work, clip, [], b, state)
        draw(work, fx.above)
        interpolate(back, work, l.opacity ?? 1, shape)
      } else compositeOver(back, isolated, l, b, shape)
    } else {
      // An interior effect changes the glyph paint, not its coverage.
      // Apply the text transfer curve once, at the edge of the final ink.
      if (splitCenter) draw(back, fx.over, l.opacity ?? 1, isolated)
      const text = l.text && b.typeDoc && !base && textColors(b.typeDoc, l)
      interpolate(back, isolated, l.opacity ?? 1, shape, text, !text && b.depth === 8)
    }
  }
  if (!splitCenter) draw(back, fx.over, l.opacity ?? 1)
}

function paint(back, l, clips, b, state) {
  if (l.hidden || l.outsideClip || l.opacity === 0) return
  // The stored raster of an old fill can use newer resampling than
  // the merged page. Rebuild only this placement, keeping its PSD cache.
  if (l.patternSampling?.target === 'fill' && !l.vectorMask && !l.vectorStroke?.strokeEnabled &&
      legacySampling(state.doc, l, l.vectorFill))
    l = { ...l, forceVector: true, fillDomain: state.doc }
  // The cache of a fill can be cropped to its opaque mask bounds.
  // Feather and density reveal pixels outside it. A solid fill has
  // additional coverage beyond the document for shadow calculations.
  const m = l.mask
  if(m?.userMaskFeather) l={...l,maskDomain:state.doc}
  // Photoshop can keep a mask-sized cache even when its softness or
  // density exposes the fill outside that box. Recreate the paint without
  // baking the user mask into the descriptor or extending a missing preset.
  if (
    m &&
    l.canvas &&
    !l.vectorMask &&
    !l.vectorStroke?.strokeEnabled &&
    (m.userMaskFeather || m.userMaskDensity < 1 || m.disabled || m.defaultColor) &&
    (l.left > 0 ||
      l.top > 0 ||
      (l.left || 0) + l.canvas.width < state.doc.width ||
      (l.top || 0) + l.canvas.height < state.doc.height) &&
    (['solid', 'noise'].includes(l.vectorFill?.type) ||
      (l.vectorFill?.type === 'color' && state.doc.mode !== 'CMYK') ||
      (l.vectorFill?.type === 'pattern' && state.doc.patterns?.some((p) => p.id === l.vectorFill.id)))
  )
    l = { ...l, forceVector: true, fillDomain: state.doc }
  if (
    l.vectorFill?.type === 'color' &&
    m &&
    !l.vectorStroke?.strokeEnabled &&
    state.doc.mode !== 'CMYK' &&
    ((!l.vectorMask?.paths?.length && (l.effects || m.userMaskFeather || m.userMaskDensity < 1)) ||
      m.vectorMaskFeather ||
      m.vectorMaskDensity < 1)
  )
    l = { ...l, forceVector: true, fillDomain: state.doc }
  const user = !!(l.layerMaskAsGlobalMask && l.mask)
  const vector = !!(l.vectorMaskAsGlobalMask && l.vectorMask)
  const styled = (user || vector) && hasStyles(l.effects)
  const outer = styled ? sourceMask(l, b, user && vector ? 'both' : user ? 'user' : 'vector') : null
  const pass = l.children && l.blendMode === 'pass through' && !l.artboard
  const restrictions = pass || l.effects ? l.channelBlendingRestrictions : null
  const gate = pass && blendIf(l.blendingRanges, b.linear, b.ink, b.depth)
  if (!outer && !restrictions?.length && !gate) return paintLayer(back, l, clips, b, state)
  const work = duplicate(back)
  const part = user && vector ? 'none' : user ? 'vector' : 'user'
  paintLayer(work, outer ? { ...l, effectMaskPart: part } : l, clips, b, state)
  if (restrictions)
    for (const channel of restrictions)
      if (channel >= 0 && channel <= 2) for (let i = channel; i < work.length; i += 4) work[i] = back[i]
  if (b.ink && restrictions?.includes(3)) work.black.set(back.black)
  if (gate) {
    const mask = outer || new Float32Array(b.w * b.h).fill(1)
    for (let i = 0, j = 0; i < work.length; i += 4, j++) mask[j] *= gate(work, back, i)
    interpolate(back, work, 1, mask)
  } else if (outer) interpolate(back, work, 1, outer)
  else {
    back.set(work)
    if (b.ink) back.black.set(work.black)
  }
}
function attenuateByte(src, mask) {
  if (!mask) return
  for (let i = 3, j = 0; i < src.length; i += 4, j++)
    src[i] = Math.round(255 * mask[j] * src[i]) / 255
}

function paintLayer(back, l, clips, b, state) {
  // In byte documents first apply the pixel mask to intrinsic alpha,
  // then the vector mask, then layer strength. A Fill-sensitive blend
  // with Transparency Shapes Layer off keeps intrinsic alpha in Fill.
  const byteMask = b.depth === 8 && !b.ink && l.type === 'pixel' && (l.mask || l.vectorMask) &&
    !l.effectMaskPart && !l.knockout && !clips.length && !hasStyles(l.effects)
  const fold = byteMask && (l.transparencyShapesLayer !== false || !usesBlendFill(l.blendMode))
  const split = fold && l.mask && l.vectorMask?.paths?.length && !l.vectorMask.disable
  let mask = sourceMask(l, b, split ? 'vector' : l.effectMaskPart)
  if (l.adjustment) {
    adjustment(back, l, b, mask, state.doc)
    if (clips.length) applyClips(back, clips, b, state)
    return
  }
  // A clipping stack isolates the folder even when its only clip is hidden.
  // Like reduced Fill, blend inputs are limited to the folder's coverage.
  // A mask or reduced Opacity on its own still uses direct pass-through.
  if (l.children && l.blendMode === 'pass through' && !l.knockout && !l.artboard && !hasStyles(l.effects)) {
    if (clips.length || (l.fillOpacity ?? 1) < 1) {
      const group = blank(b)
      const clear = blank(b)
      stack(group, l.children, b, {
        ...state,
        shallow: clear,
        deep: clear,
        fillGroup: { group, backdrop: back },
      })
      if (clips.length) applyClips(group, clips, b, state)
      compositeOver(back, group, { ...l, blendMode: 'normal', blendingRanges: null }, b, mask)
    } else {
      const t = l.opacity ?? 1
      const src = t !== 1 || mask ? duplicate(back) : back
      stack(src, l.children, b, { ...state, shallow: duplicate(back) })
      if (src !== back) interpolate(back, src, t, mask, null, b.depth === 8 && !b.grade)
    }
    return
  }
  let src = isolateSource(l, b, state)
  const styles = hasStyles(l.effects)
  if (!src && !styles) return
  if (!src) src = blank(b)
  if (fold) {
    if (split) attenuateByte(src, sourceMask(l, b, 'user'))
    attenuateByte(src, mask)
    mask = null
  } else if (byteMask && mask) {
    for (let j = 0; j < mask.length; j++) mask[j] = Math.round(255 * mask[j]) / 255
  }
  const base = l.knockout ? (l.knockoutDepth === 2 ? state.deep : state.shallow) : null
  if (styles || (liveOutline(l) && (clips.length || (l.fillOpacity ?? 1) < 1)))
    return paintStyled(back, src, l, b, state, mask, base, clips)
  // A live stroke and its enabled fill form one paint group. On a
  // partial edge Photoshop resolves both paints on the backdrop before
  // fading the group. A stroke alone uses the ordinary source opacity.
  const paints = l.opacity < 1 && liveOutline(l) && l.vectorStroke.fillEnabled !== false
  if ((l.children || paints) && b.depth === 8 && !b.ink && !base && !clips.length &&
      !l.artboard && l.transparencyShapesLayer !== false && l.blendMode !== 'dissolve' &&
      !l.channelBlendingRestrictions?.length && !blendIf(l.blendingRanges, false, false, 8) &&
      (mask || l.opacity < 1 || l.fillOpacity < 1)) {
    // With full Fill a group fades the finished composite, including
    // any rounding where children overlap a translucent background.
    // Reduced Fill or a Fill-sensitive mode uses the folder's coverage
    // to fade the blend instead. Masks precede the Opacity slider.
    const work = duplicate(back)
    if (l.fillOpacity < 1 || usesBlendFill(l.blendMode)) {
      const coverage = new Float32Array(src.length / 4)
      for (let i = 3, j = 0; i < src.length; i += 4, j++) {
        coverage[j] = mask ? Math.round(255 * src[i] * mask[j]) / 255 : src[i]
        src[i] = 1
      }
      mask = coverage
    }
    paintContent(work, src, { ...l, opacity: 1 }, b, state, null, base, clips)
    interpolate(back, work, l.opacity ?? 1, mask, null, true)
    return
  }
  paintContent(back, src, l, b, state, mask, base, clips)
}

// For a solid inner/outer border, the stroke and fill can both end in
// the same pixel. Resolve each paint on opaque paper first. The relative
// edge coverage then mixes the paints inside the outline's silhouette.
// Check the painted sample, too. An old raster may have other geometry.
function mixOutlinedPaints(back, src, l, b, doc) {
  const samples = new Uint8Array(src.length)
  const { fill, stroke, coverage } = shapeParts(doc, l, b, samples)
  if (!coverage) return
  for (let i = 0, j = 0; i < samples.length; i += 4, j++) {
    const alpha = samples[i], weight = samples[i + 1]
    if (!alpha || !weight || back[i + 3] !== 1 ||
        Math.round(255 * src[i + 3]) !== Math.round(255 * fill[i + 3])) continue
    const ratio = Math.round(255 * coverage[j])
    const a = samples[i + 2], c = samples[i + 3]
    if (a === 255 && c === 255) continue
    let matches = true
    for (let k = i; k < i + 3; k++) {
      const cached = Math.round(fill[k] * (255 - ratio) + stroke[k] * ratio)
      if (cached !== Math.round(src[k] * 255)) matches = false
    }
    if (!matches) continue
    for (let k = i; k < i + 3; k++) {
      const interior = Math.round(back[k] * (255 - a) + fill[k] * a)
      const border = Math.round(back[k] * (255 - c) + stroke[k] * c)
      src[k] = Math.round((interior * (255 - weight) + border * weight) / 255) / 255
    }
    src[i + 3] = alpha / 255
  }
}

// With an opaque backdrop Photoshop blends a translucent stroke with the
// backdrop *before* mixing the outline with the fill. The editable layer's
// straight-alpha cache cannot encode that intermediate byte rounding. Keep
// it intact, and use geometric coverage only for this simple display case.
function resolveOutlineColor(back, src, l, b, doc) {
  const s = l.vectorStroke
  if (doc.depth !== 8 || doc.mode !== 'RGB' || b.ink || !liveOutline(l) ||
    s.fillEnabled === false ||
    (l.blendMode ?? 'normal') !== 'normal' || (l.opacity ?? 1) !== 1 ||
    (l.fillOpacity ?? 1) !== 1 || l.transparencyShapesLayer === false ||
    l.channelBlendingRestrictions?.length || blendIf(l.blendingRanges, false, false)) return
  const translucent = (p) => p?.type === 'solid' && p.opacityStops?.some(t => t.opacity < 1)
  if ((s.opacity ?? 1) >= 1 && !translucent(l.vectorFill) && !translucent(s.content)) return
  if (['inside', 'outside'].includes(s.lineAlignment) && !s.lineDashSet?.length &&
      !l.vectorMask.paths.some(p => p.open) && !l.gradientPhase &&
      [l.vectorFill, s.content].every(p => p?.type === 'color' || (p?.type === 'solid' && !p.dither)))
    return mixOutlinedPaints(back, src, l, b, doc)
  if (l.vectorFill.type !== 'color' || s.content?.type !== 'color') return
  const amount = Math.round(255 * s.opacity)
  const { fill, stroke, coverage } = shapeParts(doc, { ...l, vectorStroke: { ...s, opacity: 1 } }, b)
  if (!coverage) return
  for (let i = 0, j = 0; j < coverage.length; i += 4, j++) {
    if (!coverage[j] || back[i + 3] !== 1 || !fill[i + 3]) continue
    const alpha = Math.round(255 * fill[i + 3])
    const weight = Math.round(255 * coverage[j])
    // Changed or unavailable native geometry keeps its original cache.
    const rim = Math.round(alpha * weight / 255)
    const edge = Math.round(rim * amount / 255)
    const sum = alpha - rim + edge
    if (Math.round(255 * src[i + 3]) !== sum) continue
    const ratio = sum ? Math.round(255 * edge / sum) : 0
    let matches = true
    for (let k = i; sum && k < i + 3; k++) {
      const cached = Math.round(fill[k] * (255 - ratio) + stroke[k] * ratio)
      if (cached !== Math.round(src[k] * 255)) matches = false
    }
    if (!matches) continue
    for (let k = i; k < i + 3; k++) {
      const tint = Math.round(back[k] * (255 - amount) + stroke[k] * amount)
      src[k] = Math.round(fill[k] * (255 - weight) + (tint * weight) / 255) / 255
    }
    src[i + 3] = fill[i + 3]
  }
}

function paintContent(back, src, l, b, state, mask, base, clips, interior) {
  if (!mask && !base && !clips.length && l.vectorStroke?.strokeEnabled)
    resolveOutlineColor(back, src, l, b, state.doc)
  const independent = clips.length && l.blendClippendElements === false
  if (clips.length && !independent) applyClips(src, clips, b, state)
  if (independent) {
    const isolated = duplicate(interior || back)
    // Keep the backdrop's real alpha. A partly filled base and each
    // independent clip build opacity within the base's silhouette.
    const alpha = effectShape(l, b, state, src, mask)
    if (l.transparencyShapesLayer !== false) for (let i = 3; i < src.length; i += 4) src[i] = 1
    compositeOver(isolated, src, { ...l, opacity: 1 }, b, null, base)
    for (const clip of clips) paint(isolated, clip, [], b, state)
    interpolate(back, isolated, l.opacity ?? 1, alpha)
  } else {
    if (
      state.fillGroup?.group === back &&
      !base &&
      !l.channelBlendingRestrictions?.length &&
      !blendIf(l.blendingRanges, b.linear, b.ink) &&
      passBlend(back, state.fillGroup.backdrop, src, l, b, mask)
    )
      return
    compositeOver(back, src, l, b, mask, base)
  }
}

function stack(back, layers, b, state) {
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i]
    if (l.clipping) continue
    const clips = []
    while (layers[i + 1]?.clipping) clips.push(layers[++i])
    paint(back, l, clips, b, state)
    if (l.background && state.root === layers) state.deep = duplicate(back)
  }
}

const binaryCoverage = new WeakMap()
// A Canvas draw rounds premultiplied channels. Only take the multi-layer
// shortcut when no translucent pixels can change the result. Canvases in
// document history are immutable. Read an unknown surface in small strips.
function binaryAlpha(canvas) {
  if (binaryCoverage.has(canvas)) return binaryCoverage.get(canvas)
  const bytes = straightData(canvas)?.data || capturedData(canvas)?.data
  const ctx = bytes ? null : canvas.getContext('2d')
  const rows = bytes ? canvas.height : Math.max(1, Math.floor(131072 / canvas.width))
  for (let y = 0; y < canvas.height; y += rows) {
    const data = bytes || ctx.getImageData(0, y, canvas.width, Math.min(rows, canvas.height - y)).data
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] !== 0 && data[i] !== 255) {
        binaryCoverage.set(canvas, false)
        return false
      }
    }
  }
  binaryCoverage.set(canvas, true)
  return true
}
function simple(l, single = false) {
  return (
    !l.clipping &&
    (l.hidden ||
      (!l.mask &&
        !l.patternSampling && !l.gradientPhase && !l.pageGrain &&
        !l.vectorMask &&
        !l.adjustment &&
        !l.effects &&
        !l.artboard &&
        !l.knockout &&
        !l.channelBlendingRestrictions?.length &&
        !blendIf(l.blendingRanges) &&
        (l.children
          ? l.blendMode === 'pass through' &&
            l.opacity === 1 &&
            (l.fillOpacity ?? 1) === 1 &&
            l.children.every((child) => simple(child))
          : l.canvas &&
            l.blendMode === 'normal' &&
            (l.opacity ?? 1) === 1 &&
            (l.fillOpacity ?? 1) === 1 &&
            (single || binaryAlpha(l.canvas)))))
  )
}
function fast(ctx, layers) {
  for (const l of layers) {
    if (l.hidden || l.outsideClip) continue
    if (l.children) fast(ctx, l.children)
    else {
      ctx.globalAlpha = (l.opacity ?? 1) * (l.fillOpacity ?? 1)
      ctx.drawImage(l.canvas, l.left || 0, l.top || 0)
    }
  }
  ctx.globalAlpha = 1
}

// Restore the imported merged image before painting any additional top
// layers. Keep native precision, straight alpha and process black intact.
function restoreMerged(back, edits, b, doc) {
  const merged = separate(pixels(doc.composite, 0, 0, b, b.linear), b, doc.composite)
  if (!merged) return back
  for (const r of edits) {
    for (let y = r.y; y < r.y + r.h; y++) {
      const i = (y - b.y) * b.w + r.x - b.x
      merged.set(back.subarray(i * 4, (i + r.w) * 4), i * 4)
      if (b.ink) merged.black.set(back.black.subarray(i, i + r.w), i)
    }
  }
  return merged
}
function preservedStack(doc, layers) {
  if (!doc.composite || !doc.recompose?.areas || doc.layers[doc.baseCount]?.clipping) return
  const added = layers.slice(doc.baseCount)
  const knockout = (l) => l.knockout || l.children?.some(knockout)
  if (added.some(knockout)) return
  return { original: layers.slice(0, doc.baseCount), added, areas: doc.recompose.areas }
}
export function renderTile(doc, b, layers = doc.layers, base = null, native = false, process = false, keep) {
  const linear = doc.depth === 32
  b = { ...b, depth: doc.depth, linear, gray: doc.mode === 'Grayscale', typeDoc: doc }
  if (separatedMode(doc)) b = { ...b, ink: processCodec(doc), document: doc }
  let edits
  if (keep && b.x >= 0 && b.y >= 0 && b.x + b.w <= doc.width && b.y + b.h <= doc.height) {
    const hits = keep.areas.map((r) => intersection(b, r)).filter(Boolean)
    if (!hits.length) {
      base = doc.composite
      layers = keep.added
    } else if (!hits.some((r) => r.w === b.w && r.h === b.h)) {
      edits = hits
      layers = keep.original
    }
  }
  let back = base ? separate(pixels(base, 0, 0, b, linear), b, base) || blank(b) : blank(b)
  const clear = blank(b)
  const state = { doc, root: layers, shallow: clear, deep: clear }
  stack(back, layers, b, state)
  if (edits) {
    back = restoreMerged(back, edits, b, doc)
    stack(back, keep.added, b, state)
  }
  if (b.ink && !process) return showInks(back, b.ink, native ? 0 : b.depth)
  return linear && !native ? transferCurve(back, encodeLinear) : back
}

// A cached Photoshop composite is an optimization for a completely untouched
// prefix only. A clipping layer inserted above that prefix requires the base's
// original alpha, so force the full stack in that case.
function quantizedLayers(layers) {
  return layers.map((l) => {
    const f = l.fillOpacity ?? 1,
      o = l.opacity ?? 1
    if (!l.children && Number.isInteger(f * 255) && Number.isInteger(o * 255)) return l
    return {
      ...l,
      fillOpacity: Math.round(f * 255) / 255,
      opacity: Math.round(o * 255) / 255,
      children: l.children && quantizedLayers(l.children),
    }
  })
}
// A merged PSD preview can contain white-matted, rounded colors. For a
// single visible pixel layer its straight samples are more accurate at
// partial alpha. A 32-bit Photoshop composite can also round linear
// samples even under fully opaque pixels. For those pixels only, consult
// the plain top layer. Never change the preview used to save the file.
const sampleTop = Symbol('opaque pixels for sampling')
export function samplingDocument(doc) {
  if (!doc.composite || (doc.recompose && !doc.recompose.areas) || !doc.baseCount) return doc
  const layers = doc.layers.slice(0, doc.baseCount).filter((l) => !l.hidden)
  const top = layers.at(-1)
  if (top?.type !== 'pixel' || !simple(top, true)) return doc
  if (layers.length === 1 && !doc.recompose) return { ...doc, recompose: true }
  if (doc.depth !== 32 || doc.layers.length !== doc.baseCount || top.outsideClip ||
      !Number.isInteger(top.left) || !Number.isInteger(top.top)) return doc
  return { ...doc, [sampleTop]: top }
}
function sampleOpaque(data, top, b, gray) {
  const src = pixels(top.canvas, top.left, top.top, { ...b, gray, depth: 32 }, true)
  if (!src) return
  for (let i = 0; i < data.length; i += 4) {
    if (src[i + 3] !== 1) continue
    data[i] = src[i]
    data[i + 1] = src[i + 1]
    data[i + 2] = src[i + 2]
    data[i + 3] = 1
  }
}
export function eachComponentTile(doc, visit, process = true, region) {
  const left = region?.x ?? 0,
    top = region?.y ?? 0
  const width = region ? Math.min(doc.width, left + region.width) : doc.width
  const height = region ? Math.min(doc.height, top + region.height) : doc.height
  const base = doc.composite && !doc.recompose && !doc.layers[doc.baseCount]?.clipping ? doc.composite : null
  const layers = quantizedLayers(base ? doc.layers.slice(doc.baseCount) : doc.layers)
  const keep = preservedStack(doc, layers)
  for (let y = top; y < height; y += 512)
    for (let x = left; x < width; x += 512) {
      const b = boxFor(x, y, Math.min(512, width - x), Math.min(512, height - y))
      const data = renderTile(doc, b, layers, base, true, process, keep)
      if (doc[sampleTop]) sampleOpaque(data, doc[sampleTop], b, doc.mode === 'Grayscale')
      visit(data, b)
    }
}
export function renderPrecise(doc, process = false) {
  process = process && separatedMode(doc)
  const { width, height, depth } = doc
  const base = doc.composite && !doc.recompose && !doc.layers[doc.baseCount]?.clipping ? doc.composite : null
  const layers = quantizedLayers(base ? doc.layers.slice(doc.baseCount) : doc.layers)
  const keep = preservedStack(doc, layers)
  if (!process && !layers.length && nativeData(base)) return nativeData(base)
  if (process && !layers.length && base) {
    const stored = storedInks(doc, base)
    if (stored) return stored
  }
  const result = process ? processOutput(doc) : normalizedOutput(width, height, depth)
  for (let y = 0; y < height; y += 512)
    for (let x = 0; x < width; x += 512) {
      const b = boxFor(x, y, Math.min(512, width - x), Math.min(512, height - y))
      const rgba = renderTile(doc, b, layers, base, true, process, keep)
      if (process) captureInks(result, b, rgba)
      else quantizeTile(result, b, rgba, true)
    }
  return result
}
// Region coordinates can fall outside the document. Evaluate layer effects,
// vectors and adjustments in document space, without translating any layer.
export function renderRegion(doc, { x: left, y: top, width, height }, source = doc.layers) {
  const canvas = surface(width, height),
    ctx = canvas.getContext('2d')
  const layers = quantizedLayers(source)
  const keep = source === doc.layers ? preservedStack(doc, layers) : null
  for (let y = 0; y < height; y += 512) {
    for (let x = 0; x < width; x += 512) {
      const b = boxFor(x + left, y + top, Math.min(512, width - x), Math.min(512, height - y))
      const values = renderTile(doc, b, layers, null, false, false, keep)
      const data = ctx.createImageData(b.w, b.h)
      for (let i = 0; i < values.length; i++) data.data[i] = Math.round(values[i] * 255)
      ctx.putImageData(data, x, y)
    }
  }
  return doc.mode === 'Grayscale' || doc.mode === 'Duotone' ? grayCopy(canvas) : canvas
}
export function renderDocument(doc) {
  const { width, height } = doc
  const canvas = surface(width, height),
    ctx = canvas.getContext('2d')
  const base = doc.composite && !doc.recompose && !doc.layers[doc.baseCount]?.clipping ? doc.composite : null
  const layers = quantizedLayers(base ? doc.layers.slice(doc.baseCount) : doc.layers)
  const keep = preservedStack(doc, layers)
  const direct = !base && layers.length === 1
  if (
    !keep &&
    (!layers.length || (!separatedMode(doc) && doc.depth === 8 && layers.every((l) => simple(l, direct))))
  ) {
    if (base) ctx.drawImage(base, 0, 0)
    fast(ctx, layers)
  } else {
    const size = 512
    for (let y = 0; y < height; y += size)
      for (let x = 0; x < width; x += size) {
        const b = boxFor(x, y, Math.min(size, width - x), Math.min(size, height - y))
        const rgba = renderTile(doc, b, layers, base, false, false, keep)
        const p = ctx.createImageData(b.w, b.h)
        for (let i = 0; i < rgba.length; i++) p.data[i] = Math.round(rgba[i] * 255)
        ctx.putImageData(p, x, y)
      }
  }
  return (doc.mode === 'Grayscale' || doc.mode === 'Duotone') && layers.length ? grayCopy(canvas) : canvas
}

// A colour lookup table describes a point transform. Its input pixels
// are opaque samples (including process black for CMYK), independent of
// the dimensions of the source document. Run the same paint path as PSD.
export function gradeSamples(doc, layers, back) {
  const b = boxFor(0, 0, back.length / 4, 1)
  b.grade = true
  b.depth = doc.depth
  if (doc.depth === 32) b.linear = true
  if (separatedMode(doc)) b.ink = processCodec(doc)
  const clear = blank(b)
  const root = quantizedLayers(layers)
  stack(back, root, b, { doc, root, shallow: clear, deep: clear })
  return back
}
