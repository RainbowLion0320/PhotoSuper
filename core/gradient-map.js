// A grdm stop contains both a color space and 16-bit components. A UI
// hex swatch cannot stand in for those values after a midpoint-only edit.
import { check } from './surface.js'
import { mapInkByte } from './map-ink.js'
import { preserveStopColors } from './stop-color.js'
import { hexColor } from './colors.js'
import { sameSpace, shapeValues, shapeHex } from './shape-color.js'
import { paintInfo, gradientFill } from './shape-edit.js'
import { byteToPhotoshop } from './precision-word.js'
import { mapDisplayColor, nativeMapColor } from './map-space.js'
const q = (n, res) => Math.round(n * res) / res
const flags = ['dither', 'reverse']
const options = ['roughness', 'colorModel', 'min', 'max', 'restrictColors', 'addTransparency', 'randomSeed']
export function mapPaint(a) {
  const noise = a.gradientType === 'noise'
  return {
    ...a,
    type: noise ? 'noise' : 'solid',
    interpolationMethod: a.method ?? 'classic',
    ...(noise ? { colorStops: undefined, opacityStops: undefined, randomSeed: a.randomSeed | 0 } : {}),
  }
}
export function mapRamp(a, doc) {
  const value = mapPaint(a)
  if (value.colorStops)
    value.colorStops = value.colorStops.map((s) => ({ ...s, color: mapDisplayColor(s.color, doc) }))
  const { name, noise, stops, opacityStops, smoothness, reverse, dither, method } = paintInfo(value).gradient
  if (stops)
    for (const [i, s] of stops.entries()) {
      const raw = a.colorStops[i].color
      if (sameSpace(doc, raw)) s.nativeColor = shapeValues(doc, raw)
    }
  return {
    name,
    ...(noise ? { noise } : { stops, opacityStops, smoothness }),
    reverse: !!reverse,
    dither: !!dither,
    method,
  }
}
// Keep the original words when a user moves a pin, including two
// visually identical separations. A changed channel must not quantize
// its neighbours to the two decimals shown by the editor.
function previousColors(stops, source, doc) {
  if (!source?.length) return stops
  const native = stops.filter((s) => sameSpace(doc, s.color))
  const display = stops.filter((s) => !sameSpace(doc, s.color))
  const old = source.filter((s) => sameSpace(doc, s.color))
  const key = (color) => JSON.stringify(shapeValues(doc, color))
  preserveStopColors(native, old, key)
  const reused = new Set(native.map((s) => s.color))
  const remaining = source.filter((s) => !reused.has(s.color))
  preserveStopColors(display, remaining, (color) => hexColor(mapDisplayColor(color, doc)), hexColor)
  for (const s of display) reused.add(s.color)
  const originals = new Set(old.map((s) => s.color))
  for (const s of native) {
    if (originals.has(s.color)) continue
    const same = old.filter((v) => v.location === s.location && !reused.has(v.color))
    if (same.length !== 1) continue
    const prior = same[0].color
    const before = shapeValues(doc, prior),
      after = shapeValues(doc, s.color)
    for (const k of Object.keys(before)) if (before[k] === after[k]) s.color[k] = prior[k]
  }
  return stops
}

// Older clients update only the hex swatch on a stop from inspect.
// Respect that edit if its device fields and location are untouched.
// A native edit still wins even when two inks display as the same RGB.
function mapInputs(g, source, doc) {
  if (!Array.isArray(g.stops) || !source.colorStops?.length) return g
  const stops = g.stops.map((s, i) => {
    if (!sameSpace(doc, s.nativeColor) || typeof s.color !== 'string') return s
    const p = source.colorStops[i]
    if (!p || s.offset !== p.location || !sameSpace(doc, p.color)) return s
    const v = shapeValues(doc, p.color)
    if (
      Object.keys(s.nativeColor).length !== Object.keys(v).length ||
      !Object.keys(v).every((k) => s.nativeColor[k] === v[k])
    )
      return s
    const hex = s.color.toLowerCase()
    if (hex === hexColor(mapDisplayColor(p.color, doc)) || hex === shapeHex(doc, p.color)) return s
    const out = { ...s }
    delete out.nativeColor
    return out
  })
  return { ...g, stops }
}
function stop(s) {
  const row = { location: q(s.location, 4096), midpoint: q(s.midpoint, 100) }
  if (s.color) {
    row.color = s.color
    if ('c' in s.color)
      row.color = Object.fromEntries(Object.entries(s.color).map(([k, v]) => [k, mapInkByte(v)]))
    // Hex input maps to three working-space words. previousColors restores
    // the exact original color (including non-RGB stops) for existing swatches.
    if (['r', 'g', 'b'].every((k) => Number.isInteger(s.color[k]) && s.color[k] >= 0 && s.color[k] <= 255)) {
      row.color = { ...s.color }
      for (const k of ['r', 'g', 'b']) row.color[k] = byteToPhotoshop[s.color[k]] / 257
    }
  } else row.opacity = q(s.opacity, 255)
  return row
}
export function setMapRamp(a, gradient, settings, doc) {
  const g = gradient
  check(g && typeof g === 'object' && !Array.isArray(g), '需要渐变映射参数')
  check(
    !['style', 'angle', 'scale', 'align', 'aspectRatio', 'offsetX', 'offsetY'].some(
      (k) => g[k] !== undefined,
    ),
    '渐变映射只按亮度取色，请移除几何参数',
  )
  check(settings.from === undefined && settings.to === undefined, '指定色标时请在 gradient 内设置两端颜色')
  for (const k of [...flags, 'method'])
    check(g[k] === undefined || settings[k] === undefined, '渐变映射选项重复 · ' + k)
  const source = mapPaint(a)
  // grdm uses different swatches than vector descriptors. Defer matching
  // to previousColors after converting positions to the map's 4096 grid.
  const f = gradientFill(mapInputs(g, source, doc), g.stops ? { ...source, colorStops: [] } : source, doc)
  if (g.type != null) check(f.type === g.type, '渐变类型与色标或杂色设置冲突')
  check(!f.name?.includes('\0'), '渐变名称不能包含空字符')
  const next = { ...a, name: f.name, gradientType: f.type }
  for (const k of flags) if (f[k] != null) next[k] = !!f[k]
  // A version-1 gradient without a method is already Classic.
  if (a.method != null || f.interpolationMethod !== 'classic') next.method = f.interpolationMethod
  if (f.type === 'noise') {
    check(f.colorModel !== 'hsl', 'PSD 的渐变映射支持 RGB、HSB 和 Lab 杂色')
    for (const k of options) next[k] = f[k]
    next.randomSeed = f.randomSeed >>> 0
    next.roughness = q(f.roughness, 4096)
    for (const k of ['min', 'max']) next[k] = f[k].map((v) => q(v, 32768))
    // Keep any dormant color/opacity table on the original map intact.
    if (a.gradientType !== 'noise' && g.smoothness != null) next.smoothness = q(g.smoothness, 4096)
  } else {
    const changed = g.stops != null
    if (changed) next.colorStops = previousColors(f.colorStops.map(stop), a.colorStops, doc)
    if (
      g.opacityStops != null ||
      (changed && g.stops.some((s) => s.opacity != null)) ||
      a.gradientType === 'noise'
    )
      next.opacityStops = f.opacityStops.map(stop)
    next.smoothness = q(f.smoothness ?? 1, 4096)
  }
  return next
}
export function mapDifference(a, b) {
  if (a.gradientType !== b.gradientType) return 'gradientType'
  if ((a.name || '') !== (b.name || '')) return 'name'
  if ((a.method ?? 'classic') !== (b.method ?? 'classic')) return 'method'
  for (const key of flags) if (!!a[key] !== !!b[key]) return key
  const unequal = (x, y, k) => Math.round(x * k) !== Math.round(y * k)
  if (unequal(a.smoothness ?? 1, b.smoothness ?? 1, 4096)) return 'smoothness'
  if (a.gradientType === 'noise') {
    if (a.randomSeed >>> 0 !== b.randomSeed >>> 0) return 'randomSeed'
    if (a.colorModel !== b.colorModel) return 'colorModel'
    if (unequal(a.roughness, b.roughness, 4096)) return 'roughness'
    for (const k of ['restrictColors', 'addTransparency']) if (!!a[k] !== !!b[k]) return k
    for (const k of ['min', 'max']) if (a[k]?.some((x, i) => unequal(x, b[k]?.[i], 32768))) return k
  }
  for (const key of ['colorStops', 'opacityStops']) {
    const before = a[key] || [],
      after = b[key] || []
    if (before.length !== after.length) return key + '.length'
    for (let i = 0; i < before.length; i++) {
      const x = before[i],
        y = after[i],
        label = key + '.' + i
      if (unequal(x.location, y.location, 4096)) return label + '.location'
      if (unequal(x.midpoint, y.midpoint, 100)) return label + '.midpoint'
      if (key === 'opacityStops') {
        if (unequal(x.opacity, y.opacity, 255)) return label + '.opacity'
      } else {
        const u = x.color,
          v = y.color
        if (!u || !v) return label + '.color'
        for (const k of Object.keys(u)) {
          const eps = 'r' in u || 'c' in u ? 1 / 257 : 'l' in u ? 0.00011 : 'h' in u ? 1 / 65535 : 0.026
          if (!(k in v) || Math.abs(u[k] - v[k]) > eps) return label + '.' + k
        }
      }
    }
  }
}

// Keep untouched stop objects, including their original PSD color space
// and precision, through midpoint, location and option edits.
export function prepareMapStops(a, old, doc) {
  if (
    a.gradientType === 'noise' ||
    !a.colorStops ||
    doc.depth === 32 ||
    !['Lab', 'CMYK', 'Grayscale'].includes(doc.mode)
  )
    return
  const existing = new Set(old?.colorStops?.map((s) => s.color))
  a.colorStops = a.colorStops.map((s) =>
    existing.has(s.color) ? s : { ...s, color: nativeMapColor(doc, s.color) },
  )
}
