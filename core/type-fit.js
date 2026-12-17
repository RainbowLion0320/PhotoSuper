import { check } from './surface.js'

export const fitModes = ['height', 'shrink', 'error']
export function isParagraph(t) {
  return (
    t?.shapeType === 'box' &&
    t.boxBounds?.length === 4 &&
    t.textPath?.data?.type !== 2 &&
    t.orientation !== 'vertical' &&
    (!t.warp?.style || t.warp.style === 'none')
  )
}

function scaleStyle(s = {}, factor) {
  const out = { ...s }
  for (const k of ['fontSize', 'leading', 'baselineShift', 'outlineWidth']) {
    if (Number.isFinite(s[k])) out[k] = Math.round(s[k] * factor * 10000) / 10000
  }
  return out
}

// Keep the page transform, frame and character runs editable. Tracking and
// kerning are already in em units. Indents and paragraph gaps stay fixed.
function shrink(t, factor) {
  return {
    ...t,
    style: scaleStyle({ ...t.style, fontSize: t.style?.fontSize ?? 48 }, factor),
    styleRuns: t.styleRuns?.map((run) => ({ ...run, style: scaleStyle(run.style, factor) })),
  }
}
function sizes(t) {
  const values = [t.style?.fontSize, ...(t.styleRuns || []).map((r) => r.style?.fontSize)].filter(
    (v) => v > 0,
  )
  return values.length ? values : [48]
}
export function fitParagraph(t, mode, metrics) {
  if (mode === undefined) return t
  const measure = (model) => metrics(model, mode !== 'error')
  check(fitModes.includes(mode), '文字框适配方式应为 height、shrink 或 error')
  check(isParagraph(t), '请选择普通横排段落文字，路径、竖排和变形文字需手动排版')
  const [x, y, r, b] = t.boxBounds
  check(r > x && b > y, '请设置有效的文字框尺寸')
  if (mode === 'height') {
    const layout = measure({ ...t, boxBounds: [x, y, r, y + 16384] })
    check(!layout.tooWide, '文字宽度超出当前框，请加宽文字框或缩小字号')
    const height = Math.max(1, Math.ceil(layout.height))
    check(!layout.overflow && height <= 16384, '文字所需高度超过 16384 px，请增加宽度或缩小字号')
    return { ...t, boxBounds: [x, y, r, y + height] }
  }
  const layout = measure(t)
  if (mode === 'error') {
    check(!layout.overflow, '文字超出段落框，请加大文字框或缩小字号')
    return t
  }
  // The host recomposes lines using its own baseline and font metrics.
  // Include the final line's descent before accepting a size.
  const fits = (m) => !m.overflow && m.height <= b - y + 0.00001
  if (fits(layout)) return t
  const minimum = sizes(t).reduce((scale, size) => Math.max(scale, 0.1 / size), 0)
  let low = minimum,
    high = 1
  let best = low <= 1 && shrink(t, low)
  check(best && fits(measure(best)), '缩至最小字号后仍有溢出，请加大文字框或调整段落留白')
  // Wrapping is discontinuous. Keep only measured, non-overflowing
  // candidates rather than extrapolating from a single rendered height.
  for (let i = 0; i < 16; i++) {
    const factor = (low + high) / 2
    const p = shrink(t, factor)
    if (!fits(measure(p))) high = factor
    else {
      low = factor
      best = p
    }
  }
  // The file stores fractional type sizes and advances. Leave a fraction
  // of a point for serialization at a discontinuous wrap boundary.
  const stable = shrink(t, Math.max(minimum, low * 0.9999))
  return fits(measure(stable)) ? stable : best
}
