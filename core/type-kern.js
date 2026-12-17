import { offsetMap, runIndex } from './text-style.js'
import { check } from './surface.js'

const splitter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null

// The local TySh run attaches kerning to the character on the right.
// Txt2 /8 and Photoshop's kerningRange refer to the UTF-16 position on
// the left. Its length also includes the story's final carriage return.
export function storyKerns(original, engine, modern) {
  const key = modern ? '0' : 'ManualKern',
    list = modern ? '0' : 'RunArray',
    propsKey = modern ? '0' : 'RunData',
    len = modern ? '1' : 'Length'
  const old = original[modern ? 8 : 'KernRun'],
    prior = old?.[list] ?? []
  check(
    Array.isArray(prior) && prior.every((row) => Number.isSafeInteger(row?.[len]) && row[len] >= 0),
    '全局字偶距记录长度无效',
  )
  const { RunArray: styles, RunLengthArray: lengths } = engine.StyleRun
  const data = styles.map((row) => row.StyleSheet.StyleSheetData)
  if (!old && !data.some((s) => s.AutoKerning === false)) return { story: engine }
  const text = engine.Editor.Text,
    previous = original[modern ? 0 : 'Text'] || ''
  const refs = engine.sourceUnits?.length === text.length ? engine.sourceUnits : offsetMap(previous, text)
  const before = runIndex(
    prior.map((row) => row[len]),
    previous.length,
  )
  const after = runIndex(lengths, text.length)
  const boundaries = new Set()
  if (splitter) for (const part of splitter.segment(text)) boundaries.add(part.index)
  else {
    let i = 0
    for (const c of text) {
      boundaries.add(i)
      i += c.length
    }
  }
  const kern = []
  const disabled = new Uint8Array(text.length)
  let used = false,
    head = 0,
    previousHead = 0
  for (let i = 0; i < text.length; i++) {
    if (boundaries.has(i)) {
      previousHead = text[i - 1] === '\r' ? i : head
      head = i
    }
    const j = i + 1,
      s = data[after[j]]
    const row = prior[before[refs[i]]]
    const props = { ...row?.[propsKey] }
    if (j < text.length - 1 && text[i] !== '\r' && text[j] !== '\r' && boundaries.has(j)) {
      if (s?.AutoKerning === false && Number.isFinite(s.Kerning)) {
        props[key] = Math.round(s.Kerning)
        // Photoshop's kerningRange suppresses automatic kerning on
        // the left glyph and its predecessor. This matters in particular
        // when the named engine is upgraded by the native compositor.
        disabled.fill(1, previousHead, j)
        used = true
      } else delete props[key]
    } else if (
      previous[refs[i]] !== text[i] ||
      previous[refs[i] + 1] !== text[j] ||
      (j < text.length - 1 && !boundaries.has(j))
    )
      delete props[key]
    const last = kern.at(-1)
    if (
      last &&
      !Object.keys(last[propsKey]).length &&
      !Object.keys(props).length &&
      !Object.keys(row || {}).some((k) => k !== propsKey && k !== len) &&
      Object.keys(last).length === 2
    )
      last[len]++
    else kern.push({ ...row, [propsKey]: props, [len]: 1 })
  }
  const result = used || old ? { ...old, [list]: kern } : undefined
  if (!used) return { kern: result, story: engine }
  // Work on the copy destined for Txt2. TySh must still refer to the
  // right glyph. Retain explicitly selected optical spans.
  const rows = [],
    sizes = []
  let start = 0
  for (const [i, row] of styles.entries()) {
    const end = start + lengths[i]
    const props = data[i]
    while (start < end) {
      const pos = start,
        auto = !disabled[start] || props.kernMode === 'optical'
      while (start < end && disabled[start] === disabled[pos]) start++
      const sheet = { ...row.StyleSheet, StyleSheetData: { ...props, AutoKerning: auto } }
      rows.push({ ...row, StyleSheet: sheet })
      sizes.push(start - pos)
    }
  }
  const StyleRun = { ...engine.StyleRun, RunArray: rows, RunLengthArray: sizes }
  return { kern: result, story: { ...engine, StyleRun } }
}

// Optical kerning is distinguished from font metrics in the story only.
// Split the local runs where needed, retaining their other properties.
export function readOptical(t, object, modern) {
  const rows = modern ? object?.[0]?.[6]?.[0] : object?.Model?.StyleRun?.RunArray
  if (!rows?.length || !t.text.length) return
  const modes = rows.map((r) => (modern ? r[0]?.[0]?.[6]?.[11] : r.RunData?.StyleSheet?.Features?.AutoKern))
  if (!modes.includes(2)) return
  const lengths = rows.map((r) => (modern ? r[1] : r.Length))
  if (!lengths.every((n) => Number.isSafeInteger(n) && n >= 0)) return
  const refs = runIndex(lengths, t.text.length)
  const optical = (i) => modes[refs[i]] === 2
  const runs = t.styleRuns?.length ? t.styleRuns : [{ length: t.text.length, style: {} }]
  const result = []
  let pos = 0
  for (const run of runs) {
    const end = Math.min(t.text.length, pos + run.length)
    while (pos < end) {
      const active = optical(pos),
        start = pos
      while (pos < end && optical(pos) === active) pos++
      const style = active ? { ...run.style, kernMode: 'optical' } : run.style
      result.push({ length: pos - start, style })
    }
  }
  if (result.length === 1 && !t.styleRuns?.length) t.style = { ...t.style, ...result[0].style }
  else if (pos === t.text.length) t.styleRuns = result
}

// Neither a path frame nor a choice of optical kerning can be recovered
// from a local TySh alone after the next Photoshop save.
export function needsTypeStory(t) {
  return (
    t?.textPath?.data?.type === 2 ||
    t?.style?.kernMode === 'optical' ||
    !!t?.styleRuns?.some((r) => r.style?.kernMode === 'optical')
  )
}
export function writeKernModes(engine, t) {
  const runs = t.styleRuns?.filter((r) => r.length > 0)
  for (const [i, row] of engine.StyleRun.RunArray.entries()) {
    const mode = runs?.[i]?.style.kernMode ?? t.style?.kernMode
    if (mode) row.StyleSheet.StyleSheetData.kernMode = mode
  }
}
