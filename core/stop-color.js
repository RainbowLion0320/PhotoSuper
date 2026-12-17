import { shapeColor, shapeHex, shapeValues, sameSpace } from './shape-color.js'
import { parseHex, hexColor } from './colors.js'
import { check } from './surface.js'

// GRD and JSON palettes have no document. Use the space declared by
// the stop there. In a live layer the document determines the axes.
function context(doc, color) {
  if (doc) return doc
  if (color && typeof color === 'object') {
    if ('c' in color) return { mode: 'CMYK', depth: 16 }
    if ('l' in color) return { mode: 'Lab', depth: 16 }
  }
}

export function readStopColor(s, doc) {
  if (s.nativeColor !== undefined) {
    check(typeof s.color === 'string', '色标只能指定一组分量')
    parseHex(s.color)
  }
  const value = s.nativeColor ?? s.color
  if (typeof value === 'string') return parseHex(value)
  const target = context(doc, value)
  check(target, '请指定十六进制颜色或完整的文档颜色')
  return shapeColor(target, value)
}

export function stopSwatch(color, doc) {
  const target = context(doc, color)
  const swatch = { color: shapeHex(target, color) }
  if (sameSpace(target, color)) swatch.nativeColor = shapeValues(target, color)
  return swatch
}

export function preserveStopColors(stops, source, beforeKey, afterKey = beforeKey) {
  if (!source?.length) return stops
  // Two different separations can be identical on screen. Reserve exact
  // positions before matching moved stops, so an inserted or moved pin
  // cannot steal the original precision of a later untouched stop.
  const groups = new Map()
  for (const s of source) {
    const key = beforeKey(s.color)
    if (!groups.has(key)) groups.set(key, { before: [], after: [] })
    groups.get(key).before.push(s)
  }
  for (const s of stops) groups.get(afterKey(s.color))?.after.push(s)
  for (const { before, after } of groups.values()) {
    const moved = []
    for (const s of after) {
      const at = before.findIndex((v) => v.location === s.location)
      if (at === -1) moved.push(s)
      else s.color = before.splice(at, 1)[0].color
    }
    if (before.length === moved.length) for (const [i, s] of moved.entries()) s.color = before[i].color
  }
  return stops
}

export function vectorStopColors(stops, source, doc) {
  // Use native axes to distinguish separations that share a screen
  // swatch. Numeric edits are explicit even if RGB would not change.
  const key = (c) => {
    const d = context(doc, c)
    return sameSpace(d, c) ? JSON.stringify(shapeValues(d, c)) : hexColor(c)
  }
  // Keep RGB stops as RGB. Converting them through an assumed CMYK
  // profile on a midpoint edit would permanently change the swatch.
  return preserveStopColors(stops, source, key)
}

// Adding a pin on a live ramp samples the actual interpolated plates,
// including black and out-of-display-gamut Lab colors.
export function sampleStop(doc, lut, i) {
  const c = { fr: lut[i], fg: lut[i + 1], fb: lut[i + 2] }
  const v = lut.inks
  if (!v || !doc) return { color: hexColor(c) }
  const axis = (x) => Math.min(127, Math.max(-128, (0.5 - x) * 256))
  const nativeColor =
    doc.mode === 'CMYK'
      ? { c: v[i] * 100, m: v[i + 1] * 100, y: v[i + 2] * 100, k: v[i + 3] * 100 }
      : { l: (1 - v[i]) * 100, a: axis(v[i + 1]), b: axis(v[i + 2]) }
  return stopSwatch(shapeColor(doc, nativeColor), doc)
}
