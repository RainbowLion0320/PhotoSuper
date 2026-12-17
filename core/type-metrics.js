import { fontCSS } from './text-style.js'

// Modern Photoshop engines retain line origins in the Txt2 composition.
// Read only recognized horizontal frames with validated local geometry.
// Layout hints are editor data only. Never persist stale glyph arrays.
export function rememberComposition(t, object) {
  if (t.orientation === 'vertical' || t.textPath?.data?.type === 2 ||
      (t.warp?.style && t.warp.style !== 'none')) return
  const frame = object?.[1]?.[2]?.[0]
  if (frame?.[99] !== '/PC') return
  const lines = []
  function collect(item, level = 0) {
    if (item?.[99] === '/L') lines.push(item)
    else if (level < 7 && Array.isArray(item?.[6])) for (const child of item[6]) collect(child, level + 1)
  }
  collect(frame)
  if (!lines.length) return
  const first = t.styleRuns?.[0]?.style
  const style = { ...t.style, ...first }
  const y = lines[0][10] ?? lines[0][0]?.[0]?.[1]
  if (t.shapeType === 'box' && Number.isFinite(y) && style.fontSize > 0) {
    const size = style.fontSize * (style.verticalScale || 1)
    const cap = (y - (style.baselineShift || 0)) / size
    if (cap > 0.25 && cap <= 1.6) t.firstBaseline = { cap, font: style.font?.name }
  }
  if (lines.length > 2048 || lines.length !== t.text.split('\n').length) return
  const spans = []
  let index = 0
  for (const line of lines) {
    const segment = line[6]?.[0], glyph = segment?.[6]?.[0], lengths = glyph?.[21]?.[1]
    const end = t.text.indexOf('\n', index)
    const count = (end < 0 ? t.text.length : end) - index
    if (line[6]?.length !== 1 || segment?.[6]?.length !== 1 || !Array.isArray(lengths) ||
        (segment[20] ?? index) !== index || glyph[99] !== '/G' ||
        lengths.length < count + 1 || lengths.length > count + 2 ||
        !lengths.every((n, j) => Number.isFinite(n) && n >= (lengths[j - 1] ?? -1e6) && n < 1e6)) return
    const baseline = line[10] ?? line[0]?.[0]?.[1] ?? 0
    if (!Number.isFinite(baseline) || spans.length && baseline <= spans.at(-1).baseline) return
    spans.push({ baseline, lengths })
    index += count + 1
  }
  t.composedLines = spans
}

// Cap height at a large reference size avoids rounding to the current
// font's hinted integer height. Cache by CSS face including local aliases.
// First-baseline-to-em ratios from paired point/area type at 12, 24,
// 37 and 80 px. Photoshop does not always use the OS/2 cap height.
const baselineRatios = new Map(Object.entries({
  ArialMT: 0.716, 'Arial-BoldMT': 0.716, TimesNewRomanPSMT: 0.695, 'TimesNewRomanPS-ItalicMT': 0.7,
  SegoeUI: 0.7402, Consolas: 0.69, MicrosoftYaHei: 0.7993, SimSun: 0.715, SimHei: 0.6885,
  DengXian: 0.67, Georgia: 0.756, CourierNewPSMT: 0.613, Verdana: 0.76, Tahoma: 0.76,
}))
const heights = new Map()
export function capHeight(ctx, style, t) {
  const known = t.firstBaseline
  if (known && known.font === style.font?.name) return known.cap
  const value = baselineRatios.get(style.font?.name)
  if (value) return value
  const key = fontCSS(style.font?.name, 1000, style)
  if (!heights.has(key)) {
    const old = ctx.font
    ctx.font = key
    const height = ctx.measureText('H').actualBoundingBoxAscent / 1000
    ctx.font = old
    if (heights.size > 2048) heights.clear()
    heights.set(key, height >= 0.3 && height < 1.6 ? height : 0.72)
  }
  return heights.get(key)
}
