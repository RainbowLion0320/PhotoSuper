import { check, number, color } from './surface.js'
import { parseHex, hexColor } from './colors.js'
import { offsetMap } from './type-offset.js'
export { offsetMap }

export const alignments = [
  'left',
  'right',
  'center',
  'justify-left',
  'justify-right',
  'justify-center',
  'justify-all',
]
export const kernModes = ['metrics', 'optical', 'manual']
export const aliases = ['none', 'sharp', 'crisp', 'strong', 'smooth', 'platform', 'platformLCD']
export const warpStyles = [
  'none',
  'arc',
  'arcLower',
  'arcUpper',
  'arch',
  'bulge',
  'shellLower',
  'shellUpper',
  'flag',
  'wave',
  'fish',
  'rise',
  'fisheye',
  'inflate',
  'squeeze',
  'twist',
]
export const fontFamilies = Object.freeze({
  ArialMT: 'Arial',
  'Arial-BoldMT': 'Arial',
  'Arial-ItalicMT': 'Arial',
  'Arial-BoldItalicMT': 'Arial',
  TimesNewRomanPSMT: 'Times New Roman',
  'TimesNewRomanPS-ItalicMT': 'Times New Roman',
  'TimesNewRomanPS-BoldMT': 'Times New Roman',
  'Georgia-Italic': 'Georgia',
  'HelveticaNeue-Bold': 'Helvetica Neue',
  HelveticaNeue: 'Helvetica Neue',
  'PingFangSC-Regular': 'PingFang SC',
  'PingFangSC-Medium': 'PingFang SC',
  'PingFangSC-Semibold': 'PingFang SC',
  'PingFangSC-Light': 'PingFang SC',
  'HiraginoSansGB-W3': 'Hiragino Sans GB',
  'HiraginoSansGB-W6': 'Hiragino Sans GB',
  STSongtiSC: 'Songti SC',
  'Songti-SC-Regular': 'Songti SC',
  STKaiti: 'Kaiti SC',
  'STKaitiSC-Regular': 'Kaiti SC',
  MicrosoftYaHei: 'Microsoft YaHei',
  'MicrosoftYaHei-Bold': 'Microsoft YaHei',
  'MicrosoftYaHeiLight': 'Microsoft YaHei Light',
  'MicrosoftYaHeiUI': 'Microsoft YaHei UI',
  'MicrosoftYaHeiUI-Bold': 'Microsoft YaHei UI',
  DengXian: 'DengXian',
  SegoeUI: 'Segoe UI',
  'SegoeUI-Bold': 'Segoe UI',
  'SegoeUI-Italic': 'Segoe UI',
  'SegoeUI-Semibold': 'Segoe UI',
  'SegoeUI-Light': 'Segoe UI',
  'SourceHanSansSC-Regular': 'Source Han Sans SC',
  'SourceHanSerifSC-Regular': 'Source Han Serif SC',
  'NotoSansCJKsc-Regular': 'Noto Sans CJK SC',
  SimSun: 'SimSun',
  SimHei: 'SimHei',
  CourierNewPSMT: 'Courier New',
  'AvenirNext-Regular': 'Avenir Next',
  'AvenirNext-Bold': 'Avenir Next',
  'MyriadPro-Regular': 'Myriad Pro',
  'MyriadPro-Bold': 'Myriad Pro',
  'AdobeSongStd-Light': 'Adobe Song Std',
})
const localFaces = new Map()
const safeFont = (font) => String(font).replace(/["\\\r\n]/g, '')
export function bindPreviewFont(font, cssFamily, face) {
  if (cssFamily) localFaces.set(safeFont(font), { family: safeFont(cssFamily), weight: face?.weight, italic: face?.italic })
  else localFaces.delete(safeFont(font))
}
export function fontFamily(font) {
  const key = safeFont(font)
  return Object.hasOwn(fontFamilies, key)
    ? fontFamilies[key]
    : key.replace(
        /-(Regular|Roman|Light|Italic|Bold|Semibold|Medium|Black|BoldItalic|ExtraBold|Oblique)$/i,
        '',
      )
}
export function fontWeight(key, style = {}) {
  return style.fauxBold
    ? 700
    : /black|heavy/i.test(key)
      ? 900
      : /extrabold/i.test(key)
        ? 800
        : /semibold|demi/i.test(key)
          ? 600
          : /bold/i.test(key)
            ? 700
            : /medium/i.test(key)
              ? 500
              : /light/i.test(key)
                ? 300
                : 400
}
export function fontCSS(font = 'ArialMT', size = 48, style = {}) {
  const key = safeFont(font), face = localFaces.get(key), family = face?.family || fontFamily(key)
  const weight = style.fauxBold ? Math.max(700, face?.weight || 0) : face?.weight || fontWeight(key)
  const italic = face?.italic ?? /italic|oblique/i.test(key)
  // The generic sans family depends on browser language. Prefer the same
  // Latin fallback as the headless renderer after both requested names.
  // This never changes the PSD font descriptor or style runs.
  return (
    (italic || style.fauxItalic ? 'italic ' : '') +
    weight +
    ' ' +
    size +
    'px "' +
    family +
    '", "' +
    key +
    '", "Arial", sans-serif'
  )
}
export function textCapabilities(t) {
  return !!(
    t &&
    !t.unsupportedPaint &&
    typeof t.text === 'string' &&
    t.text.length <= 65535 &&
    t.transform?.length === 6 &&
    t.transform.every(Number.isFinite) &&
    (!t.warp?.style || warpStyles.includes(t.warp.style))
  )
}
export function validateFontName(value) {
  check(
    typeof value === 'string' && value.trim() && value.length < 128 && !/["\r\n\\\0]/.test(value),
    '字体名称无效',
  )
  return value.trim()
}
function choice(v, options) {
  check(options.includes(v), '无效文字选项 ' + v)
  return v
}
const bool = (v) => {
  check(typeof v === 'boolean', '需要布尔值')
  return v
}
const props = {
  bold: 'fauxBold',
  italic: 'fauxItalic',
  underline: 'underline',
  strike: 'strikethrough',
  ligatures: 'ligatures',
  noBreak: 'noBreak',
  fill: 'fillFlag',
}
export const characterRanges = {
  size: ['fontSize', 0.1, 4096],
  tracking: ['tracking', -1000, 10000],
  leading: ['leading', 0, 4096],
  kerning: ['kerning', -1000, 10000],
  baseline: ['baselineShift', -4096, 4096],
  hScale: ['horizontalScale', 0.01, 20],
  vScale: ['verticalScale', 0.01, 20],
  caps: ['fontCaps', 0, 2, true],
  script: ['fontBaseline', 0, 2, true],
  strokeWidth: ['outlineWidth', 0, 512],
}
export const paragraphRanges = {
  firstLineIndent: [-16384, 16384],
  startIndent: [-16384, 16384],
  endIndent: [-16384, 16384],
  spaceBefore: [0, 16384],
  spaceAfter: [0, 16384],
  autoLeading: [0.1, 10],
}
export function characterPatch(o) {
  const s = {}
  if (o.font !== undefined) s.font = { name: validateFontName(o.font) }
  if (o.color !== undefined) s.fillColor = parseHex(color(o.color))
  if (o.strokeColor !== undefined) s.strokeColor = parseHex(color(o.strokeColor))
  for (const [input, key] of Object.entries(props)) if (o[input] !== undefined) s[key] = bool(o[input])
  for (const [input, [key, min, max, integer]] of Object.entries(characterRanges))
    if (o[input] !== undefined) s[key] = number(o[input], min, max, integer)
  if (o.leading !== undefined) s.autoLeading = o.leading === 0
  if (o.kernMode !== undefined || o.kerning !== undefined) {
    s.kernMode = choice(o.kernMode ?? 'manual', kernModes)
    s.autoKerning = s.kernMode !== 'manual'
    check(!s.autoKerning || !s.kerning, '请切换到手动模式后再设置字偶距数值')
    if (s.autoKerning) s.kerning = 0
  }
  if (o.strokeWidth !== undefined) s.strokeFlag = o.strokeWidth > 0
  return s
}
export function paragraphPatch(o) {
  const p = {}
  if (o.align !== undefined) p.justification = choice(o.align, alignments)
  if (o.hyphenate !== undefined) p.autoHyphenate = bool(o.hyphenate)
  if (o.everyLine !== undefined) p.everyLineComposer = bool(o.everyLine)
  if (o.hanging !== undefined) p.hanging = bool(o.hanging)
  for (const [key, [a, b]] of Object.entries(paragraphRanges))
    if (o[key] !== undefined) p[key] = number(o[key], a, b)
  return p
}

function styleOf(base, runs, offset) {
  for (const run of runs || []) {
    if (offset < run.length) return { ...base, ...run.style }
    offset -= run.length
  }
  return { ...base, ...runs?.at(-1)?.style }
}
export const styleAt = (t, offset = 0) => styleOf(t.style, t.styleRuns, offset)
export const paragraphAt = (t, offset = 0) => styleOf(t.paragraphStyle, t.paragraphStyleRuns, offset)
// A missing TySh run size becomes 12 points on the first Photoshop
// edit, even with a different DefaultRunData or normal style. Explicit
// FontSize values are pixels and must not be scaled with resolution.
export function importTypeSize(t, resolution) {
  if (!t?.style || t.style.fontSize != null) return
  if (t.styleRuns?.length && t.styleRuns.every(r => r.style?.fontSize != null)) return
  const ppi = resolution >= 1 && resolution <= 32000 ? resolution : 72
  t.style = { ...t.style, fontSize: Math.fround(ppi / 6) }
  t.implicitSize = true
}
export function typeOptions(t, offset = 0) {
  const s = styleAt(t, offset),
    p = paragraphAt(t, offset)
  return {
    font: s.font?.name || 'ArialMT',
    size: s.fontSize ?? 48,
    color: hexColor(s.fillColor || '#000000'),
    bold: !!s.fauxBold,
    italic: !!s.fauxItalic,
    underline: !!s.underline,
    strike: !!s.strikethrough,
    kerning: s.kerning || 0,
    kernMode: s.autoKerning === false ? 'manual' : s.kernMode === 'optical' ? 'optical' : 'metrics',
    ligatures: s.ligatures !== false,
    noBreak: !!s.noBreak,
    fill: s.fillFlag !== false,
    tracking: s.tracking || 0,
    leading: s.autoLeading ? 0 : s.leading || 0,
    baseline: s.baselineShift || 0,
    hScale: s.horizontalScale ?? 1,
    vScale: s.verticalScale ?? 1,
    caps: s.fontCaps ?? 0,
    script: s.fontBaseline ?? 0,
    strokeWidth: s.strokeFlag ? s.outlineWidth || 0 : 0,
    strokeColor: hexColor(s.strokeColor),
    firstLineIndent: p.firstLineIndent || 0,
    startIndent: p.startIndent || 0,
    endIndent: p.endIndent || 0,
    spaceBefore: p.spaceBefore || 0,
    spaceAfter: p.spaceAfter || 0,
    autoLeading: p.autoLeading ?? 1.2,
    hyphenate: p.autoHyphenate !== false,
    everyLine: !!p.everyLineComposer,
    hanging: !!p.hanging,
    align: p.justification || 'left',
    orientation: t.orientation || 'horizontal',
    antiAlias: t.antiAlias || 'smooth',
    shape: t.textPath?.data?.type === 2 ? 'path' : t.shapeType || 'point',
    warp: t.warp?.style || 'none',
    bend: t.warp?.value ?? 0,
    perspective: t.warp?.perspective ?? 0,
    perspectiveOther: t.warp?.perspectiveOther ?? 0,
  }
}

export function runIndex(lengths, total) {
  const slots = new Int32Array(total + 1)
  let p = 0
  lengths.forEach((length, index) => {
    const end = Math.min(total + 1, p + Math.max(0, length))
    slots.fill(index, p, end)
    p = end
  })
  if (p < slots.length) slots.fill(Math.max(0, lengths.length - 1), p)
  return slots
}
function remapRuns(runs, len, map, patch, spans) {
  if (!runs?.length && !spans.length) return undefined
  const old = runs?.length ? runs : [{ style: {}, length: len }]
  const indices = runIndex(
    old.map((r) => r.length),
    len,
  )
  const styles = old.map((r) => ({ ...r.style, ...patch }))
  const out = []
  for (let i = 0; i < map.length - 1; i++) {
    const index = indices[map[i]]
    const last = out.at(-1)
    if (last && last.style === styles[index]) last.length++
    else out.push({ style: styles[index], length: 1 })
  }
  let list = out
  for (const span of spans) {
    const style = characterPatch(span),
      items = []
    if (!Object.keys(style).length) continue
    let position = 0
    for (const run of list) {
      const start = position,
        end = start + run.length
      position = end
      if (end <= span.start || start >= span.end) {
        items.push(run)
        continue
      }
      if (start < span.start) items.push({ ...run, length: span.start - start })
      items.push({
        style: { ...run.style, ...style },
        length: Math.min(span.end, end) - Math.max(span.start, start),
      })
      if (end > span.end) items.push({ ...run, length: end - span.end })
    }
    list = items
  }
  return list
}
function remapParagraphs(t, text, map, patch, spans) {
  const formats = spans
    .map((s) => ({ start: s.start, end: s.end, properties: paragraphPatch(s) }))
    .filter((s) => Object.keys(s.properties).length)
  if (!t.paragraphStyleRuns?.length && !formats.length) return undefined
  const old = t.paragraphStyleRuns || []
  const indices = runIndex(
    old.map((r) => r.length),
    t.text?.length || text.length,
  )
  const next = []
  let start = 0
  for (const value of text.split('\n')) {
    const end = start + value.length
    const style = { ...old[indices[map[start]]]?.style, ...patch }
    for (const s of formats) if (s.start <= end && s.end > start) Object.assign(style, s.properties)
    next.push({ length: value.length + Number(end < text.length), style })
    start = end + 1
  }
  return next
}
function splitSurrogate(text, i) {
  return i > 0 && i < text.length && /[\ud800-\udbff]/.test(text[i - 1]) && /[\udc00-\udfff]/.test(text[i])
}
export function textModel(source, o, units) {
  const str = o.text ?? source?.text
  check(
    typeof str === 'string' && str.length > 0 && str.length <= 65535 && !str.includes('\0'),
    '文字长度应在 1 到 65535 之间',
  )
  const text = str.replace(/\r\n?/g, '\n')
  const style = characterPatch(o),
    paragraph = paragraphPatch(o)
  const t = source
    ? { ...source }
    : {
        transform: [1, 0, 0, 1, o.x ?? 10, o.y ?? o.size ?? 48],
        shapeType: 'point',
        pointBase: [0, 0],
        orientation: 'horizontal',
        antiAlias: 'smooth',
        style: { font: { name: 'ArialMT' }, fontSize: 48, fillColor: parseHex('#ffffff'), autoLeading: true },
        paragraphStyle: { justification: 'left' },
      }
  const spans = o.spans || []
  check(Array.isArray(spans) && spans.length <= 512, '请分批设置文字样式范围')
  for (const span of spans) {
    const start = number(span.start, 0, text.length - 1, true)
    const end = number(span.end, start + 1, text.length, true)
    check(!splitSurrogate(text, start) && !splitSurrogate(text, end), '选区截断了一个字符')
  }
  const map = units || offsetMap(t.text || text, text)
  if (source) t.sourceUnits = source.sourceUnits ? map.map((i) => source.sourceUnits[i]) : map
  t.styleRuns = remapRuns(t.styleRuns, t.text?.length || text.length, map, style, spans)
  t.paragraphStyleRuns = remapParagraphs(t, text, map, paragraph, spans)
  t.style = { ...t.style, ...style }
  if (style.font) delete t.implicitFont
  if (style.fontSize != null) delete t.implicitSize
  t.paragraphStyle = { ...t.paragraphStyle, ...paragraph }
  t.text = text
  if (o.matrix !== undefined)
    check(
      Array.isArray(o.matrix) &&
        o.matrix.length === 6 &&
        o.matrix.every((v) => Number.isFinite(v) && Math.abs(v) <= 100000),
      '无效文字变换矩阵',
    )
  t.transform = [...(o.matrix || t.transform)]
  check(t.transform.length === 6 && t.transform.every(Number.isFinite), '无效文字变换矩阵')
  if (o.x !== undefined) t.transform[4] = number(o.x)
  if (o.y !== undefined) t.transform[5] = number(o.y)
  if (o.orientation !== undefined) t.orientation = choice(o.orientation, ['horizontal', 'vertical'])
  if (o.antiAlias !== undefined) t.antiAlias = choice(o.antiAlias, aliases)
  if (
    o.warp !== undefined ||
    o.bend !== undefined ||
    o.perspective !== undefined ||
    o.perspectiveOther !== undefined
  ) {
    t.warp = {
      ...t.warp,
      style: choice(o.warp ?? t.warp?.style ?? 'arc', warpStyles),
      value: number(o.bend ?? t.warp?.value ?? 0, -100, 100),
      rotate: t.warp?.rotate || t.orientation,
      perspective: number(o.perspective ?? t.warp?.perspective ?? 0, -100, 100),
      perspectiveOther: number(o.perspectiveOther ?? t.warp?.perspectiveOther ?? 0, -100, 100),
    }
  }
  if (o.shape !== undefined) choice(o.shape, ['point', 'box'])
  if (o.boxWidth !== undefined || o.boxHeight !== undefined || o.shape === 'box') {
    const [x = 0, y = 0, right = 300, bottom = 140] = t.boxBounds || []
    const w = number(o.boxWidth ?? right - x, 1, 16384),
      h = number(o.boxHeight ?? bottom - y, 1, 16384)
    t.boxBounds = [x, y, x + w, y + h]
    t.shapeType = 'box'
    delete t.pointBase
    if (t.textPath?.data?.type === 2) {
      delete t.textPath
      delete t.textOnPath
    }
  }
  if (o.shape === 'point') {
    t.shapeType = 'point'
    t.pointBase = [0, 0]
    delete t.boxBounds
    delete t.textPath
    delete t.textOnPath
  }
  if (o.path) {
    const { points, start = 0, end = points?.length / 8, reverse = false } = o.path
    check(
      Array.isArray(points) &&
        points.length > 0 &&
        points.length <= 4096 &&
        points.length % 8 === 0 &&
        points.every((v) => Number.isFinite(v) && Math.abs(v) <= 100000),
      '路径需要每段八个三次贝塞尔曲线坐标',
    )
    number(start, 0, points.length / 8)
    number(end, start, points.length / 8)
    check(end > start, '路径文字的结束位置应在开始位置之后')
    const xs = points.filter((_, i) => i % 2 === 0),
      ys = points.filter((_, i) => i % 2)
    t.shapeType = 'box'
    t.boxBounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
    t.textOnPath = { type: 'TxTo', direction: 'TxCW', mirror: false }
    t.textPath = {
      bezierCurve: { controlPoints: points.slice() },
      data: {
        type: 2,
        textRange: [start, end],
        frameMatrix: [1, 0, 0, 1, 0, 0],
        pathData: { reversed: bool(reverse) },
      },
    }
    delete t.pointBase
  }
  return t
}
