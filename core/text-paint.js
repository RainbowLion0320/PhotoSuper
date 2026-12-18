import text from 'ag-psd/dist/text.js'
import helpers from 'ag-psd/dist/helpers.js'
import { labToRgb } from './colors.js'

const decode = text.decodeEngineData
const encode = text.encodeEngineData
const keys = [['FillColor', 'fillColor'], ['StrokeColor', 'strokeColor']]
const sheet = (run) => run.StyleSheet.StyleSheetData

// Type engine gray is lightness (not the black ink percentage of a
// Photoshop action descriptor). Lab uses physical L*, a*, b*. Preserve
// the original tuple even if its preview lies outside the display gamut.
function valid(value) {
  if (!value) return true
  const { Type, Values } = value
  return [0, 1, 2, 3].includes(Type) && Array.isArray(Values) &&
    Values.length === [2, 4, 5, 4][Type] && Values.every(Number.isFinite)
}
function paint(value) {
  if (!value || value.Type === 1) return
  const { Type, Values } = value
  const [alpha, x, y, z, k] = Values
  let rgb = []
  if (Type === 0) rgb = [x * 255, x * 255, x * 255]
  if (Type === 2) helpers.cmykToRgbValues(x, y, z, k, rgb)
  if (Type === 3) rgb = labToRgb(x / 100, y / 128, z / 128).map((component) => component * 255)
  return { r: rgb[0], g: rgb[1], b: rgb[2], ...(alpha === 1 ? {} : { a: alpha * 255 }),
    textPaint: { Type, Values: Values.slice() } }
}
export function decodeTextData(data) {
  const type = decodePaint(data)
  // The PSD codec fills absent font references with the normal style's
  // font. Keep that useful hint distinct from an explicit face. Ignore the
  // final paragraph terminator if it has a private, empty style run.
  let length = type.text.length
  const { RunArray, RunLengthArray } = data.EngineDict.StyleRun
  for (let i = 0; length > 0 && i < RunArray.length; i++) {
    if (RunLengthArray[i] > 0 && sheet(RunArray[i]).Font == null) type.implicitFont = true
    length -= RunLengthArray[i]
  }
  return type
}

function decodePaint(data) {
  const { RunArray: rows, RunLengthArray: lengths } = data.EngineDict.StyleRun
  if (!rows.some((row) => keys.some(([k]) => sheet(row)[k] &&
    (sheet(row)[k].Type !== 1 || !valid(sheet(row)[k]))))) return decode(data)
  let unsupportedPaint = false
  const colors = rows.map((row) => {
    const style = sheet(row)
    return keys.map(([key]) => {
      if (valid(style[key])) return paint(style[key])
      // Preserve the layer's raster and original descriptors. The placeholder
      // is used for inspecting the text only, never for editing the swatch.
      unsupportedPaint = true
      return { r: 0, g: 0, b: 0, textPaint: { Type: 1, Values: [1, 0, 0, 0] } }
    })
  })
  // Let the descriptor codec handle typography and paragraph geometry.
  // Convert only the transient decoder input, never the original PSD.
  const supported = rows.map((row, i) => {
    const style = { ...sheet(row) }
    for (const [n, [key]] of keys.entries()) {
      const v = colors[i][n]
      if (v) style[key] = { Type: 1, Values: [v.textPaint.Values[0], v.r / 255, v.g / 255, v.b / 255] }
    }
    return { ...row, StyleSheet: { ...row.StyleSheet, StyleSheetData: style } }
  })
  const engine = data.EngineDict
  const out = decode({ ...data, EngineDict: { ...engine, StyleRun: { ...engine.StyleRun, RunArray: supported } } })
  if (unsupportedPaint) out.unsupportedPaint = true
  for (const [n, [, key]] of keys.entries()) {
    const first = colors[0]?.[n]
    if (!colors.some((c) => c[n])) continue
    if (first && colors.every((c) => JSON.stringify(c[n]?.textPaint) === JSON.stringify(first.textPaint))) {
      out.style[key] = first
      for (const run of out.styleRuns || []) delete run.style[key]
      continue
    }
    // Distinct inks can produce identical screen RGB. Restore run
    // boundaries even when the display colors were deduplicated.
    if (!out.styleRuns) {
      let remaining = out.text.length
      out.styleRuns = lengths.map((size) => {
        const length = Math.min(size, remaining)
        remaining -= length
        return { length, style: {} }
      }).filter((r) => r.length)
    }
    for (const [i, run] of out.styleRuns.entries()) {
      const color = colors[i]?.[n]
      if (color) run.style[key] = color
    }
  }
  return out
}

// Both TySh and the global Txt2 story must receive the same source paint.
// Setting a new color replaces the whole swatch, including its backing tuple.
export function encodeTextData(layerText) {
  const encoded = encode(layerText)
  const { RunArray: rows } = encoded.EngineDict.StyleRun
  const runs = layerText.styleRuns?.filter((r) => r.length > 0)
  for (const [i, row] of rows.entries()) {
    const style = runs?.[i]?.style
    for (const [key, name] of keys) {
      const value = style?.[name] ?? layerText.style?.[name]
      if (value?.textPaint) sheet(row)[key] = value.textPaint
    }
  }
  return encoded
}
export function withTextPaint(fn) {
  const previousRead = text.decodeEngineData, previousWrite = text.encodeEngineData
  try {
    text.decodeEngineData = decodeTextData
    text.encodeEngineData = encodeTextData
    return fn()
  } finally {
    text.decodeEngineData = previousRead
    text.encodeEngineData = previousWrite
  }
}
