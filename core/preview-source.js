import { fontCSS } from './text-style.js'

// A third-party writer may leave a solid placeholder in the merged image
// without clearing hasRealMergedData. Never replace the original on open.
// The hint and the explicit edit stay separate, so legitimate flat artwork
// and effects that require the source application remain under user control.
export function rebuildIssue(d) {
  if (!d.compatibility?.editable) return '当前文档为只读，无法更新预览。'
  if (d.missingLayers || d.flattened || !d.layers?.length)
    return '没有可用于重建预览的独立图层。'
  if (d.fixedChannels) return '此颜色模式使用固定通道，无法按图层重建预览。'
}

export const missingTextPixels = (l) =>
  l.type === 'text' && !l.canvas && typeof l.text?.text === 'string' && !!l.text.text.trim()

export function restorableText(doc) {
  const out = []
  function visit(layers) {
    for (const l of layers) {
      if (l.locked || l.textProtected || l.protected?.all || l.protected?.composite || l.protected?.transparency ||
          l.transparencyProtected) continue
      if (l.children) visit(l.children)
      else if (missingTextPixels(l)) out.push(l)
    }
  }
  visit(doc.layers)
  return out
}

// Hinting can make a small title one pixel taller in a WebView than in
// the CLI. Set the baseline from design metrics at a common em. Actual
// painted bounds still decide if the text needs moving and constrain the
// result, including any antialiased pixels outside the design bounds.
function pointBaseline(ctx, type, y, h, height, pad, fallback) {
  const s = type?.style
  if (!fallback || !s?.fontSize || type.shapeType !== 'point' || type.styleRuns?.length ||
      type.orientation === 'vertical' || type.textPath || (type.warp?.style && type.warp.style !== 'none') ||
      type.text.length > 1024 || /[\n\r]/.test(type.text) || s.strokeFlag || s.underline || s.strikethrough ||
      s.fontCaps || s.fontBaseline || s.baselineShift) return fallback
  const [, b, c, d, , baseline] = type.transform
  if (b || c || d <= 0) return fallback
  ctx.save()
  try {
    const ref = 1024
    ctx.font = fontCSS(s.font?.name, ref, s)
    const metrics = ctx.measureText(type.text)
    const factor = s.fontSize * (s.verticalScale || 1) * d / ref
    const edge = y < 0 ? metrics.actualBoundingBoxAscent : -metrics.actualBoundingBoxDescent
    const target = (y < 0 ? pad : height - pad) + edge * factor
    const dy = Math.round(target - baseline)
    if (Number.isFinite(dy) && Math.abs(dy - fallback) <= 1 && y + dy >= 0 && y + dy + h <= height)
      return dy
  } finally {
    ctx.restore()
  }
  return fallback
}

// Ignore empty space above and below the font's line box. A baseline
// outside the page may still paint entirely inside it, and vice versa.
export function fitMissingType(doc, layer, placement) {
  const { canvas, left, top } = layer
  const { width, height } = doc
  if (left >= 0 && top >= 0 && left + canvas.width <= width && top + canvas.height <= height) return
  let x0 = canvas.width, y0 = canvas.height, x1 = 0, y1 = 0, visible = false
  const ctx = canvas.getContext('2d')
  for (let y = 0; y < canvas.height; y += 32) {
    const h = Math.min(32, canvas.height - y)
    const p = ctx.getImageData(0, y, canvas.width, h).data
    for (let j = 0, i = 3; j < h; j++)
      for (let x = 0; x < canvas.width; x++, i += 4) {
        if (!p[i]) continue
        if (!visible && x + left >= 0 && x + left < width && y + j + top >= 0 && y + j + top < height)
          visible = true
        x0 = Math.min(x0, x)
        x1 = Math.max(x1, x + 1)
        y0 = Math.min(y0, y + j)
        y1 = Math.max(y1, y + j + 1)
      }
  }
  if (x1 <= x0 || y1 <= y0) return
  if (!visible && placement) placement.outside = (placement.outside || 0) + 1
  const x = x0 + left, y = y0 + top, w = x1 - x0, h = y1 - y0
  if (x >= 0 && y >= 0 && x + w <= width && y + h <= height) return
  // Preserve a fitting axis and keep the original scale whenever possible.
  // Never enlarge text. Give shrunk glyphs a small antialiasing margin.
  const pad = Math.min(8, Math.floor(Math.min(width, height) / 20))
  const scale = w <= width && h <= height ? 1 :
    Math.min((width - 2 * pad) / w, (height - 2 * pad) / h)
  function offset(position, length, size) {
    if (scale === 1 && position >= 0 && position + length <= size) return 0
    const gap = size - scale * length
    const margin = Math.min(pad, Math.floor(gap / 2))
    return Math.round(Math.max(margin, Math.min(gap - margin, position)) - position * scale)
  }
  const dy = offset(y, h, height)
  return [scale, 0, 0, scale, offset(x, w, width),
    scale === 1 ? pointBaseline(ctx, layer.text, y, h, height, pad, dy) : dy]
}

export function textPlacement(before, after) {
  const source = new Map(before.map(l => [l.id, l.text.transform]))
  const counts = { moved: 0, clipped: 0 }
  function visit(layers) {
    for (const l of layers) {
      if (l.children) visit(l.children)
      const matrix = source.get(l.id)
      if (!matrix || !l.canvas || !l.text) continue
      if (matrix.some((v, i) => v !== l.text.transform[i])) counts.moved++
      if (fitMissingType(after, l, counts)) counts.clipped++
    }
  }
  visit(after.layers)
  return counts
}

export function previewState(d) {
  if (!d.original || rebuildIssue(d)) return
  if (d.rebuiltComposite) return 'rebuilt'
  if (d.compositeIncomplete || d.versionInfo?.hasRealMergedData === false) return 'missing'
  if (d.recompose !== true) return d.previewIssue
}

export const previewNotice = {
  solid: '文件预览是纯色，图层里有不同的画面。',
  matte: '文件预览的透明边缘可能叠了白色，图层里没有这圈白边。',
  paper: '文件预览铺了白底，图层保留了透明区域。',
  text: '文字图层缺少画面，可按原位置重新绘制。',
}

export function needsPreviewCheck(state) {
  return state === 'missing' || Object.hasOwn(previewNotice, state)
}

// Short-circuit on the first nonconstant row. Check alpha separately and
// ignore color hidden by full transparency. Bound scratch space to one strip.
function solidColor(canvas) {
  const { width, height } = canvas
  const ctx = canvas.getContext('2d')
  const first = ctx.getImageData(0, 0, 1, 1).data
  for (let y = 0; y < height;) {
    const rows = Math.min(y ? 64 : 1, height - y)
    const p = ctx.getImageData(0, y, width, rows).data
    for (let i = 0; i < p.length; i += 4) {
      if (p[i + 3] !== first[3] || (first[3] &&
          (p[i] !== first[0] || p[i + 1] !== first[1] || p[i + 2] !== first[2]))) return
    }
    y += rows
  }
  return first
}

// Find a strong signature of a second white matte, or a flattened white
// paper preview of a transparent painting. The first case retains alpha.
// Compare premultiplied values so hidden RGB and faint antialiasing cannot
// dominate the decision. A hint never changes which planes are displayed.
function suspectWhitePreview(d, renderRegion) {
  const { width, height, layers } = d
  if (d.mode !== 'RGB' || width * height > 1048576 || layers.length > 16) return
  const visible = layers.filter((l) => !l.hidden)
  if (visible.some((l) => l.children || l.background)) return
  const merged = d.composite.getContext('2d').getImageData(0, 0, width, height).data
  let opaque = true, candidates = 0, unlikely = 0
  for (let i = 0; i < merged.length; i += 4) {
    const a = merged[i + 3]
    if (a !== 255) opaque = false
    if (a < 26 || a > 242) continue
    // Against white no component can fall below the white contribution.
    const min = Math.min(merged[i], merged[i + 1], merged[i + 2])
    if ((255 - a - min) * a > 4 * 255) unlikely++
    candidates++
  }
  const layer = visible[0]
  if (opaque) {
    if (visible.length !== 1 || layer.type !== 'pixel' || !layer.canvas ||
        layer.effects || layer.blendMode !== 'normal') return
  } else if (candidates < 24 || unlikely > candidates * 0.02) return

  // Prefer tiles with many independent edge samples. Limit both rendering
  // work and temporary buffers even on a mostly transparent document.
  const regions = []
  for (let y = 0; y < height; y += 64)
    for (let x = 0; x < width; x += 64) {
      const w = Math.min(width - x, 64), h = Math.min(height - y, 64)
      let score = 0
      for (let row = y; row < y + h; row++)
        for (let i = 4 * (row * width + x), end = i + w * 4; i < end; i += 4) {
          if (opaque ? Math.min(merged[i], merged[i + 1], merged[i + 2]) >= 250
            : merged[i + 3] >= 26 && merged[i + 3] <= 242) score++
        }
      if (opaque) score = Math.min(score, w * h - score)
      if (score) regions.push({ x, y, width: w, height: h, score })
    }
  let support = 0, conflicts = 0
  for (const r of regions.sort((a, b) => b.score - a.score).slice(0, 3)) {
    const tile = renderRegion(d, r)
    const p = tile.getContext('2d').getImageData(0, 0, r.width, r.height).data
    for (let i = 0, y = 0; y < r.height; y++)
      for (let j = ((y + r.y) * width + r.x) * 4, x = 0; x < r.width; x++, i += 4, j += 4) {
        const a = p[i + 3] / 255, b = merged[j + 3] / 255
        let error = Math.abs((opaque ? 1 : a) - b) * 255
        let difference = 0
        for (let k = 0; k < 3; k++) {
          const paint = p[i + k] * a
          error = Math.max(error, Math.abs(paint + 255 * (1 - a) - merged[j + k]) * b)
          difference = Math.max(difference, Math.abs(paint - merged[j + k] * b))
        }
        if (error > 4) conflicts++
        else if (a >= 0.1 && a <= 0.95 && difference > 8) support++
      }
  }
  if (support >= 24 && conflicts <= support * 0.02) return opaque ? 'paper' : 'matte'
}

export function detectPreviewIssue(d, renderRegion) {
  // The 8-bit display can look uniform even when the HDR samples differ.
  // Larger or unusual documents still have the manual comparison command.
  if (d.depth !== 8 || !['RGB', 'Grayscale'].includes(d.mode) || !d.original ||
      !d.composite || d.recompose || rebuildIssue(d) ||
      d.width * d.height > 16777216 || d.layers.length > 256) return
  try {
    const color = solidColor(d.composite)
    if (!color) return suspectWhitePreview(d, renderRegion)
    const width = Math.min(64, d.width), height = Math.min(64, d.height)
    const seen = new Set()
    function sample(cx, cy) {
      const x = Math.min(d.width - width, Math.max(0, Math.floor(cx - width / 2)))
      const y = Math.min(d.height - height, Math.max(0, Math.floor(cy - height / 2)))
      const key = y * d.width + x
      if (seen.has(key)) return false
      seen.add(key)
      const tile = renderRegion(d, { x, y, width, height })
      const p = tile.getContext('2d').getImageData(0, 0, width, height).data
      for (let i = 0; i < p.length; i += 4) {
        if (Math.abs(p[i + 3] - color[3]) > 8) return true
        for (let k = 0; k < 3; k++)
          if (Math.abs(p[i + k] * p[i + 3] - color[k] * color[3]) > 8 * 255) return true
      }
      return false
    }
    if (sample(d.width / 2, d.height / 2)) return 'solid'
    for (const l of d.layers) {
      if (seen.size >= 4) break
      if (!l.hidden && l.canvas && sample((l.left || 0) + l.canvas.width / 2,
          (l.top || 0) + l.canvas.height / 2)) return 'solid'
    }
  } catch {
    // Failed optional sampling must never prevent opening an original.
  }
}
