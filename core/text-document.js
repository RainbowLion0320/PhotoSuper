import { encodeTextData } from './text-paint.js'
import { decodeEngineData2 } from 'ag-psd/dist/engineData2.js'
import { check } from './surface.js'
import { parseEngine, writeEngine } from './engine-source.js'
import { rememberComposition } from './type-metrics.js'
import { engineRuns } from './type-record.js'
import { needsTypeStory, readOptical, storyKerns, writeKernModes } from './type-kern.js'

function split(root) {
  const modern = Array.isArray(root?.[1]?.[1])
  const objects = modern ? root[1][1] : root.DocumentObjects?.TextObjects
  const frames = modern ? root[0]?.[8]?.[0] : root.DocumentResources?.TextFrameSet?.Resources
  const fonts = modern ? root[0]?.[1]?.[0] : root.DocumentResources?.FontSet?.Resources
  check(
    Array.isArray(objects) && Array.isArray(frames) && Array.isArray(fonts),
    '暂不能同步此版本的 Txt2 排版记录',
  )
  return { modern, objects, frames, fonts }
}
function frameId(info, index) {
  const obj = info.objects[index]
  return (info.modern ? obj?.[1]?.[0]?.[0]?.[0] : obj?.View?.Frames?.[0]?.Resource) ?? index
}
function legacyPath(frame) {
  const p = frame?.Resource
  if (!p) return
  const d = p.Data || {}
  return {
    bezierCurve: { controlPoints: p.Bezier?.Points || [] },
    data: {
      type: d.Type,
      orientation: d.LineOrientation,
      textRange: d.TextOnPathTRange,
      frameMatrix: d.FrameMatrix,
      pathData: { spacing: d.PathData?.Spacing, reversed: d.PathData?.Reversed },
    },
  }
}
export function openTextDocument(bytes, scan, layers) {
  const blocks = scan.globalBlocks.filter((t) => t.key === 'Txt2')
  if (!blocks.length) return undefined
  check(blocks.length === 1, '全局文字数据重复')
  const root = parseEngine(bytes.subarray(blocks[0].data, blocks[0].end))
  const info = split(root)
  const paths = info.modern
    ? decodeEngineData2(root).ResourceDict?.TextFrameSet?.map((r) => r?.path)
    : info.frames.map(legacyPath)
  const ids = new Set(),
    frames = new Set()
  // Photoshop can save a partially instantiated text engine. A TySh with
  // TextIndex -1 has only local data. Do not assign it another layer's frame.
  const indexed = layers.filter((l) => l.text?.index !== -1)
  check(
    info.objects.length === indexed.length && info.frames.length === indexed.length,
    '全局文字对象与图层数量不一致',
  )
  for (const l of indexed) {
    const t = l.text,
      index = t?.index
    const object = info.objects[index]
    const text = info.modern ? object?.[0]?.[0] : object?.Model?.Text
    const frame = frameId(info, index)
    check(
      typeof text === 'string' && !ids.has(index) && info.frames[frame] && !frames.has(frame),
      '文字图层索引存在冲突',
    )
    check(
      text.replace(/\r/g, '\n').replace(/\n+$/, '') === t.text.replace(/\n+$/, ''),
      '局部文字与全局文字记录不一致',
    )
    ids.add(index)
    frames.add(frame)
    if (paths?.[frame]) t.textPath = paths[frame]
    readOptical(t, object, info.modern)
    if (info.modern) rememberComposition(t, object)
  }
  return { root, ...info, localCount: layers.length - indexed.length }
}
const charKeys = {
  Font: 0,
  FontSize: 1,
  FauxBold: 2,
  FauxItalic: 3,
  AutoLeading: 4,
  Leading: 5,
  HorizontalScale: 6,
  VerticalScale: 7,
  Tracking: 8,
  BaselineShift: 9,
  AutoKerning: 11,
  FontCaps: 12,
  FontBaseline: 13,
  Strikethrough: 15,
  Underline: 16,
  Ligatures: 18,
  DLigatures: 19,
  BaselineDirection: 35,
  Language: 38,
  NoBreak: 52,
  FillColor: 53,
  StrokeColor: 54,
}
const paraKeys = {
  Justification: 0,
  FirstLineIndent: 1,
  StartIndent: 2,
  EndIndent: 3,
  SpaceBefore: 4,
  SpaceAfter: 5,
  AutoLeading: 7,
  LeadingType: 8,
  AutoHyphenate: 9,
  HyphenatedWordSize: 10,
  PreHyphen: 11,
  PostHyphen: 12,
  ConsecutiveHyphens: 13,
  Zone: 14,
  WordSpacing: 17,
  LetterSpacing: 18,
  GlyphSpacing: 19,
  Hanging: 21,
  Burasagari: 24,
  KinsokuOrder: 25,
  EveryLineComposer: 29,
}
const legacyKeys = {
  AutoKerning: 'AutoKern',
  Burasagari: 'BurasagariType',
  Strikethrough: 'StrikethroughPosition',
  Underline: 'UnderlinePosition',
  DLigatures: 'DiscretionaryLigatures',
}
function findFont(list, f, modern) {
  const name = f.Name
  const at = list.findIndex((item) => (modern ? item[0]?.[0]?.[0] : item.Resource?.Identifier?.Name) === name)
  if (at >= 0) return at
  const type = f.FontType || 0
  list.push(
    modern
      ? { 0: { 99: '/CoolTypeFont', 0: { 0: name, 2: type } } }
      : { Resource: { StreamTag: '/CoolTypeFont', Identifier: { Name: name, Type: type } } },
  )
  return list.length - 1
}
function features(template, props, paragraph, modern, fontMap) {
  const result = { ...template }
  for (const [prop, key] of Object.entries(paragraph ? paraKeys : charKeys)) {
    const v = props[prop]
    if (v === undefined) continue
    const label = modern ? key : (legacyKeys[prop] ?? prop)
    let value = v
    if (prop === 'Font') {
      check(fontMap[v] != null, '文字引用的字体不存在')
      value = fontMap[v]
    }
    if (['Strikethrough', 'Underline'].includes(prop)) value = Number(v)
    if (prop === 'Burasagari') {
      if (typeof v === 'boolean' && template?.[label] != null && !!template[label] === v) continue
      value = Number(v)
    }
    if (prop === 'AutoKerning') {
      if (v && !props.kernMode && template?.[label] === 2) continue
      value = v && props.kernMode === 'optical' ? 2 : Number(v)
    }
    if (prop === 'FillColor' || prop === 'StrokeColor')
      value = modern
        ? { 99: '/SimplePaint', 0: { 0: v.Type, 1: v.Values } }
        : { StreamTag: '/SimplePaint', Color: v }
    result[label] = value
  }
  return result
}
function styledRuns(source, engine, previous, modern, paragraph, fontMap) {
  const current = engine[paragraph ? 'ParagraphRun' : 'StyleRun']
  const rows = modern ? source?.[0] || [] : source?.RunArray || []
  const lengths = rows.map((e) => (modern ? e[1] : e.Length))
  const parts = engineRuns(
    lengths,
    current.RunLengthArray,
    previous,
    engine.Editor.Text,
    paragraph,
    engine.sourceUnits,
  )
  const entries = parts.map(({ old, fresh, length }) => {
    const oldRow = rows[old] || {},
      next = current.RunArray[fresh]
    const props = paragraph ? next.ParagraphSheet.Properties : next.StyleSheet.StyleSheetData
    if (modern) {
      const prior = oldRow[0]?.[0] || {}
      const key = paragraph ? 5 : 6
      const empty = paragraph ? { 0: '', 6: 0 } : { 0: '', 5: 0 }
      const sheet = { ...empty, ...prior, [key]: features(prior[key], props, paragraph, true, fontMap) }
      return { ...oldRow, 0: { ...oldRow[0], 0: sheet }, 1: length }
    }
    const tag = paragraph ? 'ParagraphSheet' : 'StyleSheet',
      base = oldRow.RunData?.[tag] || {}
    const sheet = { Name: '', ...base, Features: features(base.Features, props, paragraph, false, fontMap) }
    // Both character and paragraph sheets require a parent in the
    // named stream. Photoshop rejects a new paragraph without it.
    sheet.Parent ??= 0
    return { ...oldRow, RunData: { ...oldRow.RunData, [tag]: sheet }, Length: length }
  })
  return modern ? { ...source, 0: entries } : { ...source, RunArray: entries }
}
function resizeAncillary(runs, text, previous) {
  if (!runs?.RunArray?.length) return runs
  const rows = runs.RunArray
  const segments = engineRuns(
    rows.map((e) => e.Length),
    [text.length],
    previous,
    text,
  )
  return { ...runs, RunArray: segments.map((x) => ({ ...rows[x.old], Length: x.length })) }
}
function modernEditor(old, engine, frame, fontMap) {
  const original = old?.[0] || {}
  const previous = original[0] || ''
  const {kern,story} = storyKerns(original, engine, true)
  const model = {
    ...original,
    0: engine.Editor.Text,
    5: styledRuns(original[5], engine, previous, true, true, fontMap),
    6: styledRuns(original[6], story, previous, true, false, fontMap),
  }
  if (original[10] || engine.AntiAlias !== 3 || engine.UseFractionalGlyphWidths === false) {
    model[10] = { ...original[10], 0: engine.AntiAlias, 2: engine.UseFractionalGlyphWidths }
  }
  if (kern) model[8] = kern
  const view = { ...old?.[1], 0: [{ ...old?.[1]?.[0]?.[0], 0: frame }] }
  // Photoshop expects a composition container for every frame, even
  // before the text engine has generated any line and glyph records.
  // An empty PC is legal. Stale glyphs or a missing container are not.
  view[2] = [{ 99: '/PC', 5: 0 }]
  view[4] ??= { 0: 7, 1: 10, 2: 0, 3: 'Photoshop' }
  if (!view[1]?.[0]) {
    view[1] = { 0: engine.ParagraphRun.RunLengthArray.map((length) => ({ 0: { 1: 0 }, 1: length })) }
  } else {
    const prev = view[1][0]
    const parts = engineRuns(
      prev.map((r) => r[1]),
      engine.ParagraphRun.RunLengthArray,
      previous,
      engine.Editor.Text,
      true,
      engine.sourceUnits,
    )
    // The paragraph's line count must agree with the empty composition.
    view[1] = {
      ...view[1],
      0: parts.map(({ old, length }) => ({
        ...prev[old],
        0: { ...prev[old]?.[0], 1: 0 },
        1: length,
      })),
    }
  }
  return { ...old, 0: model, 1: view }
}
function legacyEditor(old, engine, frame, fontMap) {
  const m = old?.Model || {}
  const previous = m.Text || ''
  const {kern,story} = storyKerns(m, engine, false)
  const Model = {
    ...m,
    Text: engine.Editor.Text,
    ParagraphRun: styledRuns(m.ParagraphRun, engine, previous, false, true, fontMap),
    StyleRun: styledRuns(m.StyleRun, story, previous, false, false, fontMap),
  }
  if (m.StorySheet || engine.AntiAlias !== 3 || engine.UseFractionalGlyphWidths === false) {
    Model.StorySheet = {
      ...m.StorySheet,
      AntiAlias: engine.AntiAlias,
      UseFractionalGlyphWidths: engine.UseFractionalGlyphWidths,
    }
  }
  if (kern) Model.KernRun = kern
  if (m.AlternateGlyphRun)
    Model.AlternateGlyphRun = resizeAncillary(m.AlternateGlyphRun, Model.Text, previous)
  const View = { ...old?.View, Frames: [{ ...old?.View?.Frames?.[0], Resource: frame }] }
  delete View.RenderedData
  delete View.Strikes
  return { ...old, Model, View }
}
function frameData(t, modern, old) {
  const path = t.textPath?.data?.type === 2 ? t.textPath : null
  const b = t.boxBounds
  const type = path ? 2 : t.shapeType === 'box' ? 1 : 0
  const range = path?.data?.textRange || (type ? [-2, -2] : [-1, -1])
  const points =
    path?.bezierCurve?.controlPoints ||
    (!b
      ? []
      : [
          b[0],
          b[1],
          b[0],
          b[1],
          b[2],
          b[1],
          b[2],
          b[1],
          b[2],
          b[1],
          b[2],
          b[1],
          b[2],
          b[3],
          b[2],
          b[3],
          b[2],
          b[3],
          b[2],
          b[3],
          b[0],
          b[3],
          b[0],
          b[3],
          b[0],
          b[3],
          b[0],
          b[3],
          b[0],
          b[1],
          b[0],
          b[1],
        ])
  if (modern) {
    const prior = old?.[0]
    const data = {
      ...prior?.[2],
      0: type,
      1: Number(t.orientation === 'vertical'),
      6: range,
      11: path
        ? { ...prior?.[2]?.[11], 0: !!path.data?.pathData?.reversed, 3: 0, 5: 0 }
        : { 4: type ? -2 : -1, 7: false },
    }
    if (path?.data?.frameMatrix) data[2] = path.data.frameMatrix
    else delete data[2]
    const p = { ...prior, 2: data }
    if (points.length) p[1] = { ...prior?.[1], 0: points }
    else delete p[1]
    return { ...old, 0: p }
  }
  const prior = old?.Resource
  const data = {
    ...prior?.Data,
    Type: type,
    LineOrientation: Number(t.orientation === 'vertical'),
    TextOnPathTRange: range,
    PathData: {
      ...prior?.Data?.PathData,
      Spacing: path?.data?.pathData?.spacing ?? (type ? -2 : -1),
      Reversed: !!path?.data?.pathData?.reversed,
    },
  }
  if (path?.data?.frameMatrix) data.FrameMatrix = path.data.frameMatrix
  else delete data.FrameMatrix
  return {
    ...old,
    Resource: {
      ...prior,
      Bezier: { ...prior?.Bezier, Points: points.length ? points : new Array(8).fill(0) },
      Data: data,
    },
  }
}
function initialEngine() {
  const chars = { 0: 0, 1: 12, 4: true, 6: 1, 7: 1, 11: 1 }
  const para = { 0: 0, 7: 1.2, 17: [0.8, 1, 1.33], 18: [0, 0, 0], 19: [1, 1, 1] }
  const resource = (entry) => ({ 0: [{ 0: entry }], 1: [{ 0: 0 }] })
  const root = {
    98: { 0: 13 },
    0: {
      1: { 0: [] },
      2: resource({ 0: '' }),
      3: resource({ 0: 'None', 5: { 0: 0 } }),
      4: resource({ 0: 'None', 5: { 0: '', 1: '', 2: '', 3: '', 4: 0 } }),
      5: resource({ 0: 'Normal', 6: chars }),
      6: resource({ 0: 'Normal', 5: para }),
      8: { 0: [] },
      9: { 0: [], 1: [] },
    },
    1: {
      0: { 1: 0, 2: 0, 3: 0.583, 4: 0.333, 5: 0.583, 6: 0.333, 7: 0.7, 8: true },
      1: [],
      2: chars,
      3: para,
      4: { 0: 7, 1: 10, 2: 0, 3: 'Photoshop' },
      5: [],
    },
  }
  return { root, ...split(root) }
}
export const textLayoutNotice = '此稿含全局文字排版。改字后会更新排版记录，字体、字距和文字变形需要在 Photoshop 核对。'

// Use exactly the same layer index decisions for saving and preflight.
// A source with an unmodified global layout still shows its advisory in
// the compatibility panel, but saving another kind of edit can proceed.
export function textSaveWarnings(d, layers, warnings) {
  if (!d.textDocument || d.conversion || !warnings.includes(textLayoutNotice)) return warnings
  return textPlan(d, layers).changed ? warnings : warnings.filter((w) => w !== textLayoutNotice)
}

function textPlan(d, layers) {
  const typeLayers = layers.filter((l) => l.type === 'text' && l.text)
  if (d.txtCache && !d.textDocument) return {}
  const existing = d.textDocument
  // A new shared engine includes all editors. In a native partial cache
  // leave ordinary local-only TySh layers independent. Moving one onto a
  // path gives it a new frame without borrowing a neighbour's frame.
  const edited = (l) => l.source == null || l.fields.includes('text')
  // A local TySh alone prompts Photoshop to upgrade text when a newly
  // created document is opened for editing inside a smart object.
  const needsFrame = (l) => needsTypeStory(l.text)
  const creating = !existing && (!d.localTextOnly || typeLayers.some(needsFrame))
  const local = (l) => existing?.modern && edited(l) && l.text.index === -1 && !needsFrame(l)
  const cached = (l) => l.source != null && (!existing || l.text.index !== -1)
  const original = typeLayers.filter(cached).sort((a, b) => a.text.index - b.text.index)
  const added = typeLayers.filter((l) => !cached(l) && !local(l) && edited(l))
  const sorted = [...original, ...added]
  const index = new Map(sorted.map((l, i) => [l.id, i]))
  const detached = typeLayers.filter(local)
  for (const l of detached) index.set(l.id, -1)
  const changed =
    added.length ||
    detached.length ||
    original.some((l) => l.fields.includes('text')) ||
    (existing && (original.length !== existing.objects.length ||
      typeLayers.length - original.length !== existing.localCount))
  return { changed, existing, creating, original, sorted, index, cached }
}
export function prepareTextSave(d, layers) {
  const { changed, existing, creating, original, sorted, index, cached } = textPlan(d, layers)
  if (!changed) return {}
  if (!existing && !creating) return { index }
  if (!sorted.length) return { index, block: null }
  const state = existing || initialEngine()
  const { modern, root } = state
  const fonts = state.fonts.slice()
  const frameRefs = original.map((l) => frameId(state, l.text.index)).sort((a, b) => a - b)
  const remap = new Map(frameRefs.map((f, i) => [f, i]))
  const frames = new Array(sorted.length)
  const editors = sorted.map((l, pos) => {
    const prior = existing && cached(l) ? state.objects[l.text.index] : null
    const oldFrame = prior ? frameId(state, l.text.index) : null
    const fi = prior ? remap.get(oldFrame) : pos
    const src = state.frames[oldFrame]
    frames[fi] = src && !l.frameChanged ? src : frameData(l.text, modern, src)
    if (prior && !l.fields.includes('text')) {
      if (fi === oldFrame) return prior
      if (modern) return { ...prior, 1: { ...prior[1], 0: [{ ...prior[1]?.[0]?.[0], 0: fi }] } }
      return { ...prior, View: { ...prior.View, Frames: [{ ...prior.View.Frames[0], Resource: fi }] } }
    }
    const local = encodeTextData(l.text)
    local.EngineDict.sourceUnits = l.text.sourceUnits
    writeKernModes(local.EngineDict, l.text)
    const ids = local.ResourceDict.FontSet.map((font) => findFont(fonts, font, modern))
    return modern
      ? modernEditor(prior, local.EngineDict, fi, ids)
      : legacyEditor(prior, local.EngineDict, fi, ids)
  })
  const next = modern
    ? {
        ...root,
        0: { ...root[0], 1: { ...root[0][1], 0: fonts }, 8: { ...root[0][8], 0: frames } },
        1: { ...root[1], 1: editors },
      }
    : {
        ...root,
        DocumentResources: {
          ...root.DocumentResources,
          FontSet: { ...root.DocumentResources.FontSet, Resources: fonts },
          TextFrameSet: { ...root.DocumentResources.TextFrameSet, Resources: frames },
        },
        DocumentObjects: { ...root.DocumentObjects, TextObjects: editors },
      }
  const block = writeEngine(next, true)
  const checked = split(parseEngine(block))
  check(
    checked.objects.length === sorted.length && checked.frames.length === sorted.length,
    '全局排版索引回读失败',
  )
  return { index, block }
}
