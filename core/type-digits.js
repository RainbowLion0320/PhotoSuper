import { fontCSS } from './text-style.js'
import { surface } from './surface.js'

// Use Photoshop's measured advances only when they also agree with the
// current face. A fixed-length replacement need not have a fixed width,
// especially with oldstyle or proportional figures.
const digit = (c) => c >= '0' && c <= '9'
export function figureSlots(t, before, after, { lengths }) {
  const s = t.style || {},
    n = before.length
  if (
    !after.length ||
    n > 2048 ||
    !n ||
    !s.fontSize ||
    !s.font?.name ||
    s.tracking ||
    s.kerning ||
    s.baselineShift ||
    s.fontBaseline ||
    s.fauxItalic ||
    s.fontCaps ||
    s.fillFlag === false ||
    /italic|oblique/i.test(s.font.name) ||
    t.pointBase?.[0] ||
    t.boxBounds?.[0] ||
    t.paragraphStyle?.firstLineIndent ||
    t.paragraphStyle?.startIndent ||
    lengths.length < n + 1 ||
    lengths[0] !== 0 ||
    /[^\x20-\x7e\u00a0¥£€￥，。·：\u3400-\u9fff]/.test(before)
  )
    return

  if (before === after || after.length > 2048) return
  const a = numberSpan(before),
    b = numberSpan(after)
  if (
    !a ||
    !b ||
    a.start !== b.start ||
    before.slice(0, a.start) !== after.slice(0, b.start) ||
    before.slice(a.end) !== after.slice(b.end)
  )
    return
  const [sx, , , , x] = t.transform,
    scale = s.horizontalScale ?? 1
  if (scale <= 0) return
  const ctx = surface(1, 1).getContext('2d')
  ctx.font = fontCSS(s.font.name, s.fontSize, s)
  if ('fontKerning' in ctx) ctx.fontKerning = s.autoKerning === false ? 'none' : 'normal'
  const measured = new Map()
  function width(str) {
    if (!measured.has(str)) measured.set(str, ctx.measureText(str).width * scale)
    return measured.get(str)
  }
  // Txt2 gives origins, not prefix widths. A kerned pair such as "11"
  // shortens the distance to the second glyph. Measure it in context.
  const matches = (u, v) => Math.abs(u - v) * sx < 0.04
  const origin = (str, i) => (i < str.length ? width(str.slice(0, i + 1)) - width(str[i]) : width(str))
  function positions(str, part) {
    const out = lengths.slice(0, part.start + 1)
    if (!matches(origin(str, part.start), lengths[part.start])) return
    for (let i = part.start; i < part.end; i++) {
      const delta = width(str.slice(i, i + 2)) - width(str[i + 1] ?? '')
      if (!Number.isFinite(delta) || delta <= 0 || (digit(str[i]) && delta * sx < 4)) return
      out.push(out[i] + delta)
    }
    if (!matches(origin(str, part.end), out[part.end])) return
    for (let i = a.end + 1; i <= n; i++) out.push(out[part.end] + (lengths[i] - lengths[a.end]))
    if (matches(width(str), out[str.length])) return out
  }
  const source = positions(before, a)
  if (!source || source.some((u, i) => !matches(u, lengths[i]))) return
  const target = positions(after, b)
  if (!target) return
  const screen = (u) => x + sx * u
  const xs = lengths.slice(0, n + 1).map(screen)
  if (!xs.every(Number.isFinite)) return
  const stable =
    after.length === n &&
    target.every(
      (u, i) =>
        matches(u, lengths[i]) &&
        Math.round(screen(u) * 4) === Math.round(xs[i] * 4) &&
        (i === n || before[i] === after[i] || (digit(before[i]) && digit(after[i]))),
    )
  const move = t.antiAlias === 'smooth'
  if (!stable && (t.shapeType === 'box' || !move)) return
  return {
    xs,
    ys: stable ? xs : target.map(screen),
    move,
    parts: stable ? null : { start: a.start, oldEnd: a.end, end: b.end },
  }
}

function numberSpan(value) {
  const start = value.search(/[0-9]/)
  if (start < 0) return
  let end = value.length
  while (end > start && !digit(value[end - 1])) end--
  if (/[^0-9.,:/ -]/.test(value.slice(start, end))) return
  return { start, end }
}

// Smooth text is rasterized on a quarter-pixel grid. The same digit at
// the same subpixel phase has identical coverage after integer translation.
// Prefer those exact samples. For other phases use a separate, validated
// quarter-step coverage reconstruction, without stretching the glyph.
export function figureRegions(a, b, slots, boundary) {
  const { xs, ys, move, parts } = slots
  const from = xs.map((x) => Math.round(x * 4)),
    to = ys.map((x) => Math.round(x * 4))
  const cache = [new Map(), new Map()]
  const cut = (i, dest) => {
    const cuts = cache[Number(dest)]
    if (!cuts.has(i)) cuts.set(i, boundary(i, dest))
    return cuts.get(i)
  }
  const source = (i, end) => {
    const l = cut(i, false),
      r = cut(end, false)
    if (l != null && r != null && r > l) return { i, l, r }
  }
  const samples = new Map()
  if (move)
    for (let i = parts?.start ?? 0; i < (parts?.oldEnd ?? a.length); i++) {
      if (!parts && !digit(a[i])) continue
      const key = a[i] + ':' + (from[i] & 3)
      if (samples.has(key)) continue
      const src = source(i, i + 1)
      if (src) samples.set(key, src)
    }
  const regions = []
  const add = (i, end, src) => {
    if (!src) return
    const l = cut(i, true),
      r = cut(end, true)
    if (l == null || r == null || l >= r) return
    const quarters = to[i] - from[src.i],
      dx = Math.round(quarters / 4)
    regions.push({ l, r, dx, src, phase: quarters - dx * 4 })
  }
  if (parts) {
    if (parts.start) add(0, parts.start, source(0, parts.start))
    if (parts.end < b.length) add(parts.end, b.length, source(parts.oldEnd, a.length))
  }
  const limit = parts?.end ?? b.length
  for (let i = parts?.start ?? 0; i < limit; ) {
    if (!parts && a[i] === b[i]) {
      let end = i + 1
      while (end < limit && a[end] === b[end]) end++
      // No empty column at the boundary? Skip any touching glyphs
      // instead of cutting through their ink.
      let left = i,
        right = end
      while (left < right && (cut(left, true) == null || cut(left, false) == null)) left++
      while (right > left && (cut(right, true) == null || cut(right, false) == null)) right--
      if (left < right) add(left, right, source(left, right))
      i = end
    } else {
      for (const offset of [0, 1, -1, 2]) {
        const src = samples.get(b[i] + ':' + ((to[i] + offset) & 3))
        if (!src) continue
        add(i, i + 1, src)
        break
      }
      i++
    }
  }
  return regions
}
