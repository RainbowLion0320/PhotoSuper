import { shiftedFigure, paintFigure } from './type-subpixel.js'
import { figureSlots, figureRegions } from './type-digits.js'
import { retainNativeSamples, straightData } from './precision.js'

// Keep the authored raster only where the text and placement agree.
// Require an actual gap in both bitmaps. Never join through a glyph,
// depend on the presence of a font or assume a fixed character width.
function frame(layer) {
  const { canvas, left, top } = layer
  const { width, height } = canvas
  const context = canvas.getContext('2d')
  const pixels = context.getImageData(0, 0, width, height)
  return {
    context,
    pixels,
    raw: straightData(canvas)?.data,
    data: pixels.data,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
  }
}
function emptyLine(f, y) {
  if (y < f.top || y >= f.bottom) return true
  const end = (y - f.top + 1) * f.width * 4
  for (let i = end - f.width * 4 + 3; i < end; i += 4) if (f.data[i]) return false
  return true
}
function emptyColumn(f, x, y, bottom) {
  if (x < f.left || x >= f.right) return true
  for (let j = Math.max(f.top, y); j < Math.min(f.bottom, bottom); j++)
    if (f.data[4 * ((j - f.top) * f.width + x - f.left) + 3]) return false
  return true
}
function gap(near, range, test) {
  const center = Math.round(near)
  if (test(center)) return center
  for (let n = 1; n <= range; n++) {
    if (test(center - n)) return center - n
    if (test(center + n)) return center + n
  }
}
function prefix(a, b, xs) {
  let n = 0
  while (n < a.length && a[n] === b[n]) n++
  // Tabular numbers have safe boundaries. Else stay on the previous
  // side of whitespace, clear of kerning, ligatures and joined scripts.
  if (n && /[0-9]/.test(a[n - 1]) && /[0-9]/.test(a[n] || '') && /[0-9]/.test(b[n] || '')) return xs[n]
  while (n > 0 && !/\s/.test(a[n - 1])) n--
  if (n > 1) return (xs[n] + xs[n - 1]) / 2
}

// Row bytes are copied from the immutable source, so a swap can never
// copy a newly painted digit back over the next one.
function retainRegion(before, after, from, bottom, region, saved) {
  const { dx, src } = region
  const l = Math.max(after.left, region.l),
    r = Math.min(after.right, region.r)
  const x0 = Math.max(before.left, src?.l ?? l),
    x1 = Math.min(before.right, src?.r ?? r)
  if (l >= r || x0 >= x1) return
  if (region.phase) {
    const shifted = shiftedFigure(before, from, bottom, x0, x1, l, r, dx, region.phase)
    if (shifted) {
      paintFigure(shifted, after, after.data)
      saved.push({ shifted })
    }
    return
  }
  if (src) {
    // Only an isolated, nonempty source figure that fits in the entire
    // destination gap is eligible. A clipped or touching figure is not.
    let visible = false
    for (let i = x0; i < x1; i++) {
      if (emptyColumn(before, i, from, bottom)) continue
      if (i + dx < l || i + dx >= r) return
      visible = true
    }
    if (!visible) return
  }
  const left = Math.max(x0, l - dx),
    end = Math.min(x1, r - dx)
  if (end <= left) return
  for (let y = Math.max(from, after.top); y < Math.min(bottom, after.bottom); y++) {
    const offset = (y - after.top) * after.width - after.left
    after.data.fill(0, 4 * (offset + l), 4 * (offset + r))
    if (y < before.top || y >= before.bottom) continue
    const start = 4 * ((y - before.top) * before.width + left - before.left)
    after.data.set(before.data.subarray(start, start + (end - left) * 4), 4 * (offset + left + dx))
  }
  saved.push({
    left,
    end,
    l,
    r,
    from: Math.max(after.top, from),
    bottom: Math.min(after.bottom, bottom),
    dx,
  })
}
function restoreSamples(before, after, saved) {
  const src = before.raw ?? before.data,
    dst = after.raw
  if (!dst || src.BYTES_PER_ELEMENT !== dst.BYTES_PER_ELEMENT) return
  for (const { left, end, from, bottom, dx, shifted, l, r } of saved) {
    if (shifted) {
      paintFigure(shifted, after, dst, shifted.maximum)
      continue
    }
    for (let j = from; j < bottom; j++) {
      const offset = (j - after.top) * after.width - after.left
      dst.fill(0, 4 * (offset + l), 4 * (offset + r))
      if (j < before.top || j >= before.bottom) continue
      const a = 4 * ((j - before.top) * before.width + left - before.left)
      dst.set(src.subarray(a, a + (end - left) * 4), 4 * (offset + left + dx))
    }
  }
}
// Repeated edits must start from the same authored stencil. Reusing an
// already shifted edge compounds small fractional errors. A later font,
// geometry or style change gives the layer a new text object or canvas.
const originalInk = new WeakMap()

function remember(old, result) {
  const { id, source, left, top, canvas, text, prePaint, resampled, overset } = old
  const pristine = source != null && (old.pristine ?? !old.fields?.length)
  originalInk.set(result.canvas, {
    text: result.text,
    base: { id, source, left, top, canvas, text, prePaint, resampled, overset, pristine },
  })
}

export function retainTypeInk(old, result, baselines) {
  const savedOrigin = originalInk.get(old?.canvas)
  if (
    savedOrigin &&
    savedOrigin.text === old.text &&
    savedOrigin.base.id === old.id &&
    savedOrigin.base.source === old.source
  ) {
    old = savedOrigin.base
    if (result.text.text === old.text.text) {
      const { canvas, left, top, text, prePaint, overset } = old
      Object.assign(result, {
        canvas,
        left,
        top,
        right: left + canvas.width,
        bottom: top + canvas.height,
        text,
        prePaint,
        overset,
        restoredText: old.pristine,
      })
      return
    }
  }
  const t = old?.text,
    hints = t?.composedLines
  if (
    !hints ||
    !old.canvas ||
    t.sourceUnits ||
    result.overset ||
    t.styleRuns?.length ||
    hints.length !== baselines.length ||
    t.paragraphStyleRuns?.length ||
    (t.paragraphStyle?.justification || 'left') !== 'left' ||
    t.style?.underline ||
    t.style?.strikethrough ||
    t.style?.strokeFlag ||
    old.canvas.width * old.canvas.height + result.canvas.width * result.canvas.height > 12000000
  )
    return
  const [sx, b, c, sy, x, y] = t.transform
  if (
    Math.abs(b) > 1e-6 ||
    Math.abs(c) > 1e-6 ||
    sx <= 0 ||
    sy <= 0 ||
    hints.some((h, i) => Math.abs((baselines[i] - h.baseline) * sy) > 0.25)
  )
    return
  const prev = t.text.split('\n'),
    next = result.text.text.split('\n')
  if (prev.length !== hints.length || next.length !== hints.length) return
  remember(old, result)
  const before = frame(old),
    after = frame(result)
  const size = t.style?.fontSize || 16
  const cuts = [after.top]
  for (let i = 1; i < hints.length; i++) {
    const h = hints[i - 1],
      distance = hints[i].baseline - h.baseline
    const target = y + (h.baseline + 0.32 * distance) * sy
    cuts.push(
      gap(target, Math.min(18, 0.18 * distance * sy), (at) => emptyLine(before, at) && emptyLine(after, at)),
    )
  }
  cuts.push(after.bottom)
  const saved = []
  for (let i = 0; i < hints.length; i++) {
    const from = cuts[i],
      bottom = cuts[i + 1]
    if (from == null || bottom == null || from >= bottom) continue
    let right = after.right
    if (prev[i] !== next[i]) {
      const slots = figureSlots(t, prev[i], next[i], hints[i])
      if (
        slots &&
        before.top >= after.top &&
        before.bottom <= after.bottom &&
        (slots.parts || (before.left >= after.left && before.right <= after.right))
      ) {
        const boundary = (j, dest) => {
          const values = dest ? slots.ys : slots.xs
          const frame = dest ? after : before
          if (j === 0) return frame.left
          if (j === values.length - 1) return frame.right
          const width = Math.min(values[j + 1] - values[j], values[j] - values[j - 1])
          return gap(values[j], Math.min(9, width * 0.22), (u) => emptyColumn(frame, u, from, bottom))
        }
        const regions = figureRegions(prev[i], next[i], slots, boundary)
        for (const part of regions) retainRegion(before, after, from, bottom, part, saved)
        continue
      }
      const at = prefix(prev[i], next[i], hints[i].lengths)
      if (!Number.isFinite(at)) continue
      right = gap(
        x + sx * at,
        Math.min(8, 0.11 * size * sx),
        (u) => emptyColumn(before, u, from, bottom) && emptyColumn(after, u, from, bottom),
      )
      if (right == null || right <= after.left || right >= after.right) continue
    }
    retainRegion(before, after, from, bottom, { l: after.left, r: right, dx: 0 }, saved)
  }
  if (!saved.length) return
  after.context.putImageData(after.pixels, 0, 0)
  retainNativeSamples(old, result)
  after.raw ??= straightData(result.canvas)?.data
  restoreSamples(before, after, saved)
  if (old.source != null && !old.resampled)
    result.prePaint = old.prePaint || { canvas: old.canvas, left: old.left, top: old.top }
}
