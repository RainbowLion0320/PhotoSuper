import { check } from './surface.js'
import { validateFontName, runIndex } from './text-style.js'

function replaceInText(t, find, replacement, matchCase, wholeWord) {
  const word = '[\\p{L}\\p{M}\\p{N}\\p{Pc}]'
  const literal = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(
    wholeWord ? '(?<!' + word + ')' + literal + '(?!' + word + ')' : literal,
    matchCase ? 'gu' : 'giu',
  )
  const matches = []
  let size = t.length
  for (const m of t.matchAll(re)) {
    size += replacement.length - m[0].length
    check(size <= 65535, '替换后的文字层超过 65535 个字符')
    matches.push([m.index, m[0].length])
  }
  if (!matches.length) return null
  let start = 0,
    pos = 0
  const map = new Int32Array(size + 1)
  const parts = []
  for (const [index, n] of matches) {
    parts.push(t.slice(start, index), replacement)
    while (start < index) map[pos++] = start++
    for (let k = 0; k < replacement.length; k++) {
      // A longer value extends the last style in the matched span.
      map[pos++] = index + Math.min(k, n - 1)
    }
    start += n
  }
  parts.push(t.slice(start))
  while (start <= t.length) map[pos++] = start++
  const text = parts.join('')
  return { count: matches.length, sample: text, change: { text }, map }
}
export function fontRanges(t) {
  const out = []
  let start = 0
  function append(end, font) {
    if (end <= start) return
    const last = out.at(-1)
    if (last?.font === font) last.end = end
    else out.push({ start, end, font })
    start = end
  }
  const family = t.style?.font?.name || 'ArialMT'
  for (const run of t.styleRuns || [])
    append(Math.min(t.text.length, start + run.length), run.style.font?.name || family)
  append(t.text.length, family)
  return out
}
// Resolve every run against the original name exactly once. This supports
// swaps, chains and long documents without building one edit per span.
export function fontMapping(pairs) {
  check(Array.isArray(pairs) && pairs.length > 0 && pairs.length <= 512, '请选择 1 至 512 项字体替换')
  const mapping = new Map()
  for (const pair of pairs) {
    check(
      pair &&
        typeof pair === 'object' &&
        Object.keys(pair).every((k) => ['from', 'to', 'glyphs'].includes(k)),
      '字体替换条目无效',
    )
    const from = pair?.from
    check(
      typeof from === 'string' && from.trim() && from.length <= 255 && !from.includes('\0'),
      '原字体名称无效',
    )
    check(!mapping.has(from), '同一原字体只能指定一个替换目标')
    const to = validateFontName(pair.to)
    check(from !== to, '新字体和原字体相同')
    const glyphs = pair.glyphs
    if (glyphs !== undefined)
      check(
        typeof glyphs === 'string' &&
          glyphs.length &&
          glyphs.length <= 8192 &&
          !/[\p{Cc}\p{Cs}]/u.test(glyphs),
        '字体替换字符范围无效',
      )
    mapping.set(from, { to, glyphs: glyphs ? new Set(glyphs) : undefined })
  }
  return mapping
}

export function readFontPreset(json) {
  check(
    json?.op === 'mapFonts' && Object.keys(json).every((k) => ['op', 'mapping'].includes(k)),
    '请选择不含图层编号的字体替换方案',
  )
  return fontMapping(json.mapping)
}

let segmenter
function matchingRanges(t, mapping) {
  const ranges = []
  for (const range of fontRanges(t)) {
    const target = mapping.get(range.font)
    if (!target) continue
    if (!target.glyphs) {
      ranges.push(range)
      continue
    }
    check(typeof Intl.Segmenter === 'function', '当前环境不支持按完整字符更换字体')
    segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    for (const { index, segment } of segmenter.segment(t.text.slice(range.start, range.end))) {
      if (![...segment].some((char) => target.glyphs.has(char))) continue
      const start = range.start + index,
        end = start + segment.length
      const last = ranges.at(-1)
      if (last && last.font === range.font && last.end === start) last.end = end
      else ranges.push({ start, end, font: range.font })
    }
  }
  return ranges
}

// Split character runs at grapheme and existing style boundaries. The
// original style, paragraph and engine unit map survive each split.
function partialRuns(t, mapping, ranges) {
  const old = t.styleRuns?.length ? t.styleRuns : [{ length: t.text.length, style: {} }]
  const indices = runIndex(
    old.map((r) => r.length),
    t.text.length,
  )
  const out = []
  for (let i = 0, k = 0; i < t.text.length; ) {
    while (ranges[k]?.end <= i) k++
    const r = ranges[k],
      changed = r && i >= r.start,
      index = indices[i]
    const limit = changed ? r.end : (r?.start ?? t.text.length)
    let end = i + 1
    while (end < limit && indices[end] === index) end++
    const style = old[index].style
    out.push({
      length: end - i,
      style: changed ? { ...style, font: { name: mapping.get(r.font).to } } : style,
    })
    i = end
  }
  return out
}
function mapType(t, mapping) {
  const ranges = matchingRanges(t, mapping)
  if (!ranges.length) return null
  const targets = new Set(ranges.map((s) => mapping.get(s.font).to))
  const change = (style, fallback) => {
    const entry = mapping.get(style?.font?.name || fallback)
    if (!entry || entry.glyphs) return style
    return { ...style, font: { name: entry.to } }
  }
  const source = { ...t, style: change(t.style, 'ArialMT') }
  if (ranges.some((r) => mapping.get(r.font).glyphs)) source.styleRuns = partialRuns(t, mapping, ranges)
  else if (t.styleRuns) source.styleRuns = t.styleRuns.map((run) => ({ ...run, style: change(run.style) }))
  return { count: ranges.length, sample: [...targets].join('、') + ' · ' + t.text, change: {}, source }
}
export function typeChanges(layers, o) {
  const multi = o.op === 'mapFonts'
  const font = multi || o.op === 'replaceFont'
  if (!multi) {
    check(typeof o.find === 'string' && o.find.length > 0 && o.find.length <= 65535, '请输入查找内容')
    check(
      typeof o.replacement === 'string' && !o.replacement.includes('\0') && o.replacement.length <= 65535,
      '请输入有效的替换内容',
    )
  }
  if (o.matchCase !== undefined) check(typeof o.matchCase === 'boolean', 'matchCase 必须为布尔值')
  if (o.wholeWord !== undefined) check(typeof o.wholeWord === 'boolean', 'wholeWord 必须为布尔值')
  const ids = o.ids && new Set(o.ids)
  if (ids) {
    check(ids.size > 0 && ids.size === o.ids.length, '请选择不同的文字图层')
    const available = new Set(layers.filter((l) => l.text).map((l) => l.id))
    for (const id of ids) check(available.has(id), '找不到文字图层 #' + id)
  }
  const find = multi ? '' : o.find.replace(/\r\n?/g, '\n')
  const replacement = multi ? '' : o.replacement.replace(/\r\n?/g, '\n')
  const mapping = font ? fontMapping(multi ? o.mapping : [{ from: find, to: replacement }]) : null
  const matches = []
  for (const layer of layers) {
    if (!layer.text || (ids && !ids.has(layer.id))) continue
    const t = layer.text
    const result = font
      ? mapType(t, mapping)
      : replaceInText(t.text, find, replacement, o.matchCase, o.wholeWord)
    if (result)
      matches.push({
        layer,
        ...result,
        blocked: layer.locked
          ? '图层已锁定'
          : layer.textProtected
            ? '文字记录受保护'
            : !result.sample
              ? '替换后内容为空'
              : null,
      })
  }
  return matches
}
