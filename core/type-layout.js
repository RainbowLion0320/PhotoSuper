import { surface, check } from './surface.js'
import { fontCSS, textModel, paragraphAt } from './text-style.js'
import { paintType } from './type-coverage.js'
import { retainTypeInk } from './type-retain.js'
import { fitParagraph, isParagraph } from './type-fit.js'
import { capHeight } from './type-metrics.js'
import { anchorPath } from './type-path.js'
import { hexColor } from './colors.js'

const graphemes =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
const split = (str) => (graphemes ? Array.from(graphemes.segment(str), (x) => x.segment) : Array.from(str))
const map = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
const identity = [1, 0, 0, 1, 0, 0]
const halfPi = Math.PI / 2
function curveReader(path) {
  const a = path?.bezierCurve?.controlPoints
  if (path?.data?.type !== 2 || !a?.length || a.length % 8 || a.length > 65536) return null
  const m = path.data.frameMatrix || identity
  const sections = a.length / 8
  const [start = 0, end = sections] = path.data.textRange || []
  const first = start >= 0 && start < sections ? start : 0
  const last = end > first && end <= sections ? end : sections
  const points = []
  let length = 0
  for (let j = Math.floor(first); j < last; j++) {
    const p = j * 8
    const t0 = Math.max(0, first - j),
      t1 = Math.min(1, last - j)
    const span =
      Math.hypot(a[p + 6] - a[p], a[p + 7] - a[p + 1]) + Math.hypot(a[p + 2] - a[p + 4], a[p + 3] - a[p + 5])
    const steps = Math.max(12, Math.min(384, Math.ceil(span * 0.4)))
    for (let i = 0; i <= steps; i++) {
      const t = t0 + ((t1 - t0) * i) / steps,
        s = 1 - t
      const at = (k) =>
        a[k] * s * s * s + 3 * a[k + 2] * s * s * t + 3 * a[k + 4] * s * t * t + a[k + 6] * t * t * t
      const [x, y] = map(m, at(p), at(p + 1))
      const prev = points.at(-1)
      if (prev) length += Math.hypot(x - prev.x, y - prev.y)
      points.push({ x, y, length })
    }
  }
  const reverse = path.data.pathData?.reversed
  return {
    length,
    at(d) {
      if (reverse) d = length - d
      let lo = 0,
        hi = points.length - 1
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (points[mid].length < d) lo = mid
        else hi = mid
      }
      const p = points[lo],
        q = points[hi],
        u = (d - p.length) / (q.length - p.length || 1)
      const theta = Math.atan2(q.y - p.y, q.x - p.x) + (reverse ? Math.PI : 0)
      return { x: p.x + u * (q.x - p.x), y: p.y + u * (q.y - p.y), theta }
    },
  }
}
function setFont(ctx, style) {
  const sz = style.size
  ctx.font = style.css
  if ('fontKerning' in ctx) ctx.fontKerning = style.autoKerning === false ? 'none' : 'normal'
  if ('letterSpacing' in ctx) ctx.letterSpacing = ((style.tracking || 0) * sz) / 1000 + 'px'
}
function styled(s, word, t) {
  const small = s.fontCaps === 1 && word.toUpperCase() !== word
  const factor = small
    ? (t.smallCapSize ?? 0.7)
    : s.fontBaseline === 1
      ? (t.superscriptSize ?? 0.583)
      : s.fontBaseline === 2
        ? (t.subscriptSize ?? 0.583)
        : 1
  const em = s.fontSize || 48,
    size = em * factor
  check(size > 0 && size <= 8192, '字体尺寸超出预览范围')
  const shift =
    (s.baselineShift || 0) +
    (s.fontBaseline === 1
      ? em * (t.superscriptPosition ?? 0.333)
      : s.fontBaseline === 2
        ? -em * (t.subscriptPosition ?? 0.333)
        : 0)
  return {
    ...s,
    css: fontCSS(s.font?.name, size, s),
    size,
    em,
    shift,
    wide: s.horizontalScale ?? 1,
    tall: s.verticalScale ?? 1,
    ink: hexColor(s.fillColor || '#000000'),
    outline: hexColor(s.strokeColor || '#000000'),
  }
}
// The every-line composer can absorb a small amount of excess width.
// Reduce word spaces first, leaving the outlines untouched where possible.
// Keep the adjustment local to the raster preview, not the saved styles.
function composeWidth(line, count, width) {
  if (!(line.space > 0 && width > line.space && width * line.flex <= line.space + 0.001)) return width
  let spaces = 0
  for (let i = 0; i < count; i++) {
    const w = line.words[i]
    if (/^ +$/.test(w.text)) spaces += w.advance
  }
  const excess = width - line.space
  const gaps = spaces > 0 && excess < spaces * 0.65
  const factor = line.space / width
  for (let i = 0; i < count; i++) {
    const word = line.words[i]
    if (gaps) {
      if (/^ +$/.test(word.text)) word.advance *= 1 - excess / spaces
    } else {
      word.advance *= factor
      word.pair *= factor
      word.style = { ...word.style, wide: word.style.wide * factor }
    }
  }
  return line.space
}
function shape(ctx, t, fitting = false) {
  const path = curveReader(t.textPath)
  const warped =
    !!t.warp?.style &&
    t.warp.style !== 'none' &&
    (t.warp.value || t.warp.perspective || t.warp.perspectiveOther)
  const vertical = t.orientation === 'vertical' && !path
  const b = t.shapeType === 'box' && !path ? t.boxBounds : null
  const width = path?.length ?? (b ? (vertical ? b[3] - b[1] : b[2] - b[0]) : Infinity)
  const lines = []
  // Browsers can round CSS font sizes and advances to a device pixel
  // grid. A fitted line only a fraction of a pixel too long can wrap
  // again in the host. Measure advances at a fixed em, keeping the
  // actual-size context for ink bounds, hinting and rasterization.
  const ruler = b && !vertical && !warped ? surface(1, 1).getContext('2d') : null
  let offset = 0
  const measure = (s, str) => {
    const st = styled(s, str, t)
    setFont(ctx, st)
    const text = s.fontCaps ? str.toUpperCase() : str
    const glyph = ctx.measureText(text)
    const track = ((st.tracking || 0) * st.size) / 1000
    let w = glyph.width + (!('letterSpacing' in ctx) ? track : 0)
    if (ruler && text) {
      const ref = 1024
      const css = fontCSS(st.font?.name, ref, st)
      setFont(ruler, { ...st, size: ref, css })
      w = (ruler.measureText(text).width * st.size) / ref + (!('letterSpacing' in ruler) ? track : 0)
    }
    const turn = vertical && /^[\u0021-\u00ff]/.test(str)
    const advance = vertical ? st.size * st.tall + track : w * st.wide
    return {
      style: st,
      text,
      w,
      advance,
      turn,
      left: -Math.max(0, glyph.actualBoundingBoxLeft ?? 0),
      right: Math.max(w, glyph.actualBoundingBoxRight || 0),
      bottom: Math.max(st.size * 0.25, glyph.actualBoundingBoxDescent || 0),
      top: -Math.max(st.size * 0.84, glyph.actualBoundingBoxAscent || 0),
      inkTop: -(glyph.actualBoundingBoxAscent ?? st.size * 0.84),
      inkBottom: Math.max(glyph.actualBoundingBoxDescent ?? st.size * 0.25,
        st.underline ? st.size * 0.14 : 0),
    }
  }
  const runs = []
  let pos = 0
  for (const { length, style } of t.styleRuns || []) {
    if (length <= 0) continue
    runs.push({ start: pos, end: pos + length, s: { ...t.style, ...style } })
    pos += length
  }
  if (pos < t.text.length) runs.push({ start: pos, end: t.text.length, s: t.style || {} })
  let ri = 0
  for (const para of t.text.split('\n')) {
    const p = paragraphAt(t, offset)
    // A multi-line host composer may spend the available compression on
    // another break. Do not depend on its full tolerance for auto-fit.
    const flex = p.everyLineComposer && ruler ? (fitting ? 0.99 : 0.98) : 1
    const start = p.startIndent || 0,
      end = p.endIndent || 0,
      indent = p.firstLineIndent || 0
    let first = true,
      line
    const addLine = () => {
      line = {
        words: [],
        flex,
        width: 0,
        left: start + (first ? indent : 0),
        space: width - start - end - (first ? indent : 0),
        first,
        paragraph: p,
        ascent: 0,
        descent: 0,
        leading: 0,
      }
      lines.push(line)
      first = false
    }
    addLine()
    const push = (word) => {
      // TySh stores a pair adjustment on the right character, but the
      // advance is in thousandths of the previous character's scaled em.
      // A line break removes this pair.
      const prev = line.words.at(-1)?.style
      word.pair = prev && word.style.kerning
        ? (word.style.kerning * prev.em * (vertical ? prev.tall : prev.wide)) / 1000
        : 0
      if (
        line.words.length &&
        (line.width + word.pair + word.advance) * flex > line.space + 0.001 &&
        !path &&
        !word.style.noBreak &&
        !/^\s+$/.test(word.text)
      ) {
        addLine()
        word.pair = 0
      }
      const style = word.style
      line.words.push(word)
      line.width += word.advance + word.pair
      const ascent = b && !vertical ? capHeight(ctx, style, t) * style.em : -word.top
      line.ascent = Math.max(line.ascent, ascent * style.tall + style.shift)
      line.descent = Math.max(line.descent, word.bottom * style.tall - style.shift)
      line.leading = Math.max(
        line.leading,
        style.autoLeading === false && style.leading > 0 ? style.leading : style.em * (p.autoLeading ?? 1.2),
      )
    }
    while (ri < runs.length && runs[ri].end <= offset) ri++
    for (let i = ri; i < runs.length && runs[i].start < offset + para.length; i++) {
      const run = runs[i],
        s = run.s
      const str = t.text.slice(Math.max(run.start, offset), Math.min(run.end, offset + para.length))
      if (!str) continue
      const glyphs =
        vertical ||
        warped ||
        path ||
        s.fontCaps === 1 ||
        s.kerning ||
        (s.tracking && !('letterSpacing' in ctx))
      const tokens = glyphs
        ? split(str)
        : b && !s.noBreak
          ? str.match(
              /[\u2e80-\u9fff\uf900-\ufaff\u3000-\u303f]|[^\s\u2e80-\u9fff\uf900-\ufaff\u3000-\u303f]+|\s+/gu,
            ) || []
          : [str]
      // A manual pair also interrupts automatic kerning immediately
      // before its left glyph. Do not apply the font's pair adjustment
      // twice, for example at the space in "X A" before a manual A/P.
      const next = runs[i + 1]
      if (!b && !glyphs && next && next.start < offset + para.length && next.s.autoKerning === false) {
        const last = split(str).at(-1)
        if (last && str.length > last.length) tokens.splice(0, 1, str.slice(0, -last.length), last)
      }
      for (const token of tokens) {
        const word = measure(s, token)
        if (b && !s.noBreak && !glyphs && word.advance * flex > width + 0.001 && !/^\s+$/.test(token)) {
          // Start an unbreakable word on a fresh line before breaking it
          // into graphemes. Filling the previous line with its prefix can
          // hide a whole extra line when Photoshop recomposes the frame.
          if (line.words.length) addLine()
          for (const c of split(token)) push(measure(s, c))
        } else push(word)
      }
    }
    if (!line.words.length) push(measure(runs[ri]?.s || t.style || {}, ''))
    line.last = true
    offset += para.length + 1
  }
  const words = [], baselines = []
  const metrics = isParagraph(t) ? { height: 0, tooWide: false, overflow: false } : null
  let y = 0,
    overset = false
  const x0 = b ? b[0] : t.pointBase?.[0] || 0
  const y0 = b ? b[1] : t.pointBase?.[1] || 0
  for (const [n, line] of lines.entries()) {
    const p = line.paragraph
    if (n) y += line.leading
    else if (b) y = line.ascent
    // Paragraph spacing is between paragraphs. The top edge of a
    // horizontal frame anchors the first cap, regardless of spaceBefore.
    if (line.first && (n || !metrics)) y += p.spaceBefore || 0
    if (b && y > (vertical ? b[2] - x0 + line.descent * 0.25 : b[3] - y0) + 0.001) {
      overset = true
      break
    }
    let advance = line.width,
      content = line.words.length
    if (metrics) {
      while (content && /^\s+$/.test(line.words[content - 1].text)) {
        const space = line.words[--content]
        advance -= space.advance + space.pair
      }
      if (p.everyLineComposer) advance = composeWidth(line, content, advance)
      if (advance > line.space + 0.001) metrics.tooWide = true
      metrics.height = Math.max(metrics.height, y + line.descent + (line.last ? p.spaceAfter || 0 : 0))
      // A paragraph may have spare descender space below the last
      // glyph. Count visible clipping separately from natural height.
      for (const w of line.words)
        if (y + w.inkBottom * w.style.tall - w.style.shift > b[3] - y0 + typeOverhang(t))
          metrics.overflow = true
    }
    baselines.push(y + y0)
    const align = p.justification || 'left'
    const room = Number.isFinite(line.space) ? line.space - advance : -advance
    const justify = align.startsWith('justify') && b && (!line.last || align === 'justify-all')
    const gaps = line.words.filter((w, i) => i < content && /^\s+$/.test(w.text)).length
    const spread = justify ? Math.max(0, room) / Math.max(1, gaps || content - 1) : 0
    let x =
      line.left +
      (!justify && align.endsWith('right') ? room : !justify && align.endsWith('center') ? room / 2 : 0)
    for (const w of line.words) {
      const s = w.style
      if (!w.text) continue
      x += w.pair
      let px = x0 + x,
        py = y0 + y - s.shift,
        angle = 0
      if (vertical) {
        px = (b ? b[2] : x0) - y + s.shift
        py = y0 + x
        if (w.turn) {
          angle = halfPi
          px -= s.size * 0.4
        } else {
          px -= (w.w * s.wide) / 2
          py -= w.top * s.tall
        }
      } else if (path) {
        const center = x + w.advance / 2
        if (center > path.length) {
          overset = true
          break
        }
        const q = path.at(center)
        angle = q.theta
        const normal = y - s.shift
        px = q.x - (w.advance / 2) * Math.cos(angle) - normal * Math.sin(angle)
        py = q.y - (w.advance / 2) * Math.sin(angle) + normal * Math.cos(angle)
      }
      words.push({ ...w, x: px, y: py, angle })
      x += w.advance + (!gaps || /^\s+$/.test(w.text) ? spread : 0)
    }
    if (line.last) y += p.spaceAfter || 0
  }
  const base = warped && words.length ? localBounds(words) : null
  if (base) warpRuns(words, t.warp, base)
  if (metrics) metrics.overflow ||= overset || metrics.tooWide
  return { words, overset, base, baselines, metrics, span: lines.reduce((max, line) => Math.max(max, line.width), 0) }
}
function warpRuns(words, warp, bounds) {
  const cx = (bounds.l + bounds.r) / 2,
    cy = (bounds.t + bounds.b) / 2
  const w = Math.max(1, bounds.r - bounds.l),
    h = Math.max(1, bounds.b - bounds.t)
  const k = (warp.value || 0) / 100,
    hor = (warp.perspective || 0) / 100,
    ver = (warp.perspectiveOther || 0) / 100
  const bend = (x, y) => {
    const u = (2 * (x - cx)) / w,
      v = (2 * (y - cy)) / h,
      s = 1 - u * u,
      amount = k * w * 0.33
    let dx = hor * v * u * w * 0.2,
      dy = ver * u * v * h * 0.4
    switch (warp.style) {
      case 'arc':
        dy -= s * amount
        dx -= u * v * k * h * 0.4
        break
      case 'arcLower':
        dy += s * amount * (v + 1) * 0.5
        break
      case 'arcUpper':
        dy -= s * amount * (1 - v) * 0.5
        break
      case 'arch':
        dy -= s * amount
        break
      case 'bulge':
        dy += k * h * v * s
        break
      case 'shellLower':
        dy += amount * s * (1 + v) * 0.5
        dx += k * u * v * w * 0.15
        break
      case 'shellUpper':
        dy -= amount * s * (1 - v) * 0.5
        dx -= k * u * v * w * 0.15
        break
      case 'flag':
        dy += 0.5 * amount * Math.sin(Math.PI * u)
        break
      case 'wave':
        dy -= 0.35 * amount * Math.sin(Math.PI * 2 * u)
        break
      case 'fish':
        dy -= k * h * v * u * 0.5
        dx -= k * w * s * 0.15
        break
      case 'rise':
        dy -= amount * Math.sin(u * halfPi)
        break
      case 'fisheye':
      case 'inflate':
      case 'squeeze': {
        const f = k * (warp.style === 'squeeze' ? -0.6 : 0.55) * Math.max(0, 1 - u * u * 0.8 - v * v * 0.2)
        dx += (x - cx) * f
        dy += (y - cy) * f
        break
      }
      case 'twist': {
        const a = k * Math.PI * (1 - Math.min(1, Math.hypot(u, v * 0.45)))
        dx += (x - cx) * (Math.cos(a) - 1) - (y - cy) * Math.sin(a)
        dy += (x - cx) * Math.sin(a) + (y - cy) * (Math.cos(a) - 1)
        break
      }
    }
    return [x + dx, y + dy]
  }
  for (const t of words) {
    const [x, y] = bend(t.x, t.y),
      [bx, by] = bend(t.x + 1, t.y),
      [cx, cy] = bend(t.x, t.y + 1)
    t.x = x
    t.y = y
    t.warp = [bx - x, by - y, cx - x, cy - y]
  }
}

function wordMatrix(word) {
  const { style: s, angle } = word
  const [xx, xy, yx, yy] = word.warp || [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle)]
  return [xx * s.wide, xy * s.wide, yx * s.tall, yy * s.tall, word.x, word.y]
}
function localBounds(words, m = identity) {
  let l = Infinity,
    t = Infinity,
    r = -Infinity,
    b = -Infinity
  for (const word of words) {
    const matrix = wordMatrix(word)
    const pad = word.style.strokeFlag ? (word.style.outlineWidth ?? 1) : 0
    for (const x of [word.left - pad, word.right + pad])
      for (const y of [word.top - pad, word.bottom + pad]) {
        const [px, py] = map(m, ...map(matrix, x, y))
        l = Math.min(l, px)
        r = Math.max(r, px)
        t = Math.min(t, py)
        b = Math.max(b, py)
      }
  }
  if (!words.length) {
    l = r = m[4]
    t = b = m[5]
  }
  return { l, r, t, b }
}
function boundsUnits(b, units = 'Points') {
  const item = (value) => ({ value, units })
  return { left: item(b.l), top: item(b.t), right: item(b.r), bottom: item(b.b) }
}
// Measure before allocating a full glyph canvas. Long data-driven labels
// can be fitted while the unscaled text would exceed the canvas limit.
export function measureType(t) {
  const { words, overset, span } = shape(surface(1, 1).getContext('2d'), t)
  // The render buffer reserves room for ascenders and descenders. These
  // margins are not glyphs and must not trigger template overflow.
  const ink = words.map((word) => ({ ...word, top: word.inkTop, bottom: word.inkBottom }))
  return { overset, span, local: localBounds(ink), page: localBounds(ink, t.transform),
    overhang: typeOverhang(t) }
}
export function paragraphMetrics(t, fitting = false) {
  if (isParagraph(t)) return shape(surface(1, 1).getContext('2d'), t, fitting).metrics
}
export function typeOverset(layer) {
  if (layer.overset != null) return layer.overset
  if (layer.textProtected || !isParagraph(layer.text) || layer.text.text?.length > 65535) return
  try {
    return paragraphMetrics(layer.text)?.overflow
  } catch {
    // Import and inspection must remain possible for protected records
    // and fonts outside the renderer's layout limits.
    return undefined
  }
}
// Searchable PDF copies reuse the same shaped lines and transforms as
// canvas painting. The caller must check layer visibility independently.
export function positionedText(t) {
  const context = surface(1, 1).getContext('2d')
  const { words, overset } = shape(context, t)
  if (overset) return []
  const [a, b, c, d] = t.transform
  const runs = []
  for (const word of words) {
    if (!word.text) continue
    const { style } = word
    if (style.fillFlag === false && !style.strokeFlag) return []
    const [x, y, u, v, tx, ty] = wordMatrix(word)
    const [ox, oy] = map(t.transform, tx, ty)
    const advance = word.w
    setFont(context, style)
    const parts = split(word.text)
    const widths = parts.map((ch) => Math.max(0, context.measureText(ch).width))
    const total = widths.reduce((sum, n) => sum + n, 0)
    if (!total || !(advance > 0)) continue
    const scale = (1000 * advance) / (style.size * total)
    const glyphs = parts.map((text, i) => ({ text, width: Math.max(1, Math.round(widths[i] * scale)) }))
    const matrix = [
      (a * x + c * y) * style.size,
      (b * x + d * y) * style.size,
      (a * u + c * v) * style.size,
      (b * u + d * v) * style.size,
      ox,
      oy,
    ]
    if (!matrix.every(Number.isFinite)) return []
    const ink = { ...word, top: word.inkTop, bottom: word.inkBottom }
    runs.push({ glyphs, matrix, bounds: localBounds([ink], t.transform) })
  }
  return runs
}
function typeOverhang(t) {
  return t.orientation === 'vertical' ? 0 : Math.max(1, (t.style?.fontSize || 24) * 0.12)
}
export function renderType(t, original, doc, maxPixels = Infinity) {
  const measure = surface(1, 1).getContext('2d')
  const { words, overset, base, baselines, metrics } = shape(measure, t)
  if (base) t = { ...t, warp: { ...t.warp, bounds: boundsUnits(base, 'Pixels') } }
  const b = localBounds(words, t.transform),
    logical = localBounds(words)
  const left = Math.floor(b.l) - 2,
    top = Math.floor(b.t) - 2
  const width = Math.max(1, Math.ceil(b.r) + 2 - left),
    height = Math.max(1, Math.ceil(b.b) + 2 - top)
  check(width * height <= maxPixels, '文字重绘超出画布上限，请分层编辑文字。')
  const canvas = surface(width, height)
  const extents = width > 768 || height > 256 ? words.map((w) => localBounds([w], t.transform)) : null
  paintType(canvas, words, t, (g, tile, neutral) => {
    g.translate(-left, -top)
    g.transform(...t.transform)
    if (t.shapeType === 'box' && t.boxBounds && t.textPath?.data?.type !== 2 && !t.warp?.value) {
      const [l, top, r, bottom] = t.boxBounds
      g.beginPath()
      // A paragraph frame constrains line layout. Ascenders and italic
      // overhangs may extend slightly beyond it in the rendered text.
      const overhang = typeOverhang(t)
      g.rect(l - overhang, top - overhang, r - l + 2 * overhang, bottom - top + 2 * overhang)
      g.clip()
    }
    for (const [index, word] of words.entries()) {
      if (extents) {
        const r = extents[index]
        if (r.r < tile.x + left - 2 || r.l > tile.x + left + tile.w + 2 ||
            r.b < tile.y + top - 2 || r.t > tile.y + top + tile.h + 2) continue
      }
      const s = word.style
      g.save()
      g.transform(...wordMatrix(word))
      setFont(g, s)
      g.fillStyle = neutral ? '#808080' : s.ink
      g.strokeStyle = s.outline
      g.lineWidth = s.outlineWidth || 1
      g.lineJoin = 'round'
      const fill = () => {
        if (s.fillFlag !== false) g.fillText(word.text, 0, 0)
      }
      const stroke = () => {
        if (s.strokeFlag) g.strokeText(word.text, 0, 0)
      }
      if (s.fillFirst) {
        fill()
        stroke()
      } else {
        stroke()
        fill()
      }
      if (s.underline) g.fillRect(0, s.size * 0.085, word.w, Math.max(0.7, s.size * 0.052))
      if (s.strikethrough) g.fillRect(0, -s.size * 0.3, word.w, Math.max(0.7, s.size * 0.052))
      g.restore()
    }
  }, doc?.mode === 'RGB' ? doc.depth : undefined)
  const bounds = boundsUnits(logical)
  const rendered = {
    canvas,
    left,
    top,
    right: left + width,
    bottom: top + height,
    overset: metrics?.overflow ?? overset,
    text: {
      ...t,
      bounds,
      boundingBox: bounds,
      left: logical.l,
      top: logical.t,
      right: logical.r,
      bottom: logical.b,
    },
  }
  delete rendered.text.composedWarpBounds
  if (original) retainTypeInk(original, rendered, baselines)
  return rendered
}
export function textPixels(o, source, { units, layer, doc, maxPixels } = {}) {
  const reuse = layer && Object.keys(o).every((key) => ['op', 'id', 'text'].includes(key))
  const model = fitParagraph(textModel(source, o, units), o.fitBox, paragraphMetrics)
  const anchored = anchorPath(model)
  const result = renderType(anchored, reuse ? layer : null, doc, maxPixels)
  if (model !== anchored || o.fitBox === 'height') result.frameChanged = true
  return result
}
