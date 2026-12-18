import { nativeData } from './precision.js'

const f = Math.fround
const opaquePlanes = new WeakMap()

// Treat a layer as solid only when its entire plane is opaque. Deciding
// this from a single tile would cause seams at zoom and export boundaries.
function opaquePixel(l, doc) {
  if (l?.type !== 'pixel' || l.left > 0 || l.top > 0 || l.mask || l.vectorMask ||
      l.hidden || l.clipping || l.effects || l.knockout) return false
  const frame = nativeData(l.canvas)
  if (!frame || frame.width + l.left < doc.width || frame.height + l.top < doc.height) return false
  const data = frame.data
  if (!opaquePlanes.has(data)) {
    let solid = true
    for (let i = 3; i < data.length; i += 4)
      if (data[i] !== 1) {
        solid = false
        break
      }
    opaquePlanes.set(data, solid)
  }
  return opaquePlanes.get(data)
}

// Photoshop 2026 uses separate normal-blend paths for an opaque base
// and one with transparency. Their opacity conversion and the rounding
// of the intermediate products differ even when the input byte is equal.
// Keep the straight RGB values here. White association is a file operation.
export function floatOver(back, src, l, doc, mask) {
  const base = doc.layers[0]
  const solid = base !== l && (base?.opacity ?? 1) === 1 &&
    (base?.fillOpacity ?? 1) === 1 && opaquePixel(base, doc)
  const uniform = solid && !mask && opaquePixel(l, doc)
  const strength = l.opacity ?? 1
  const gradient = strength === 1 && l.vectorFill?.type === 'solid'
  const scale = f(strength)
  const faded = f(1 - scale)
  const coverage = f(Math.round(255 * strength) * f(1 / 255))
  for (let i = 0, j = 0; i < src.length; i += 4, j++) {
    const paint = mask ? f(src[i + 3] * mask[j]) : src[i + 3]
    // A transparent pixel in the first raster still supplies the starting
    // RGB in the host's interpolation. It stays hidden behind zero alpha.
    if (!paint) {
      if (l === base && l.type === 'pixel' && !mask && !back[i + 3]) {
        back[i] = src[i]
        back[i + 1] = src[i + 1]
        back[i + 2] = src[i + 2]
      }
      continue
    }
    // An opaque gradient replaces the previous pixel. Subtracting
    // a much brighter background first loses low-light float bits.
    if (gradient && paint === 1) {
      for (let k = i; k < i + 3; k++) back[k] = src[k]
      back[i + 3] = 1
      continue
    }
    const below = back[i + 3]
    if (solid && below === 1) {
      const weight = f(paint * scale)
      for (let k = i; k < i + 3; k++)
        back[k] = uniform && paint === 1
          ? back[k] * faded + f(src[k] * scale)
          : back[k] + f(f(src[k]) - back[k]) * weight
    } else {
      const alpha = f(paint * coverage)
      if (!alpha) continue
      const total = f(f(below + alpha) - f(below * alpha))
      const weight = Math.min(1, f(alpha / total))
      for (let k = i; k < i + 3; k++)
        back[k] = back[k] + f(f(src[k]) - back[k]) * weight
      back[i + 3] = total
    }
  }
}
