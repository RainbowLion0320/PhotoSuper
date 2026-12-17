import { typeOptions } from './text-style.js'

const close = (a, b) =>
  a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 0.0001)
function matrix(a, b) {
  return a === b || (a && b && a.length === b.length && a.every((v, i) => close(v, b[i])))
}
const characters = [
  'font',
  'size',
  'color',
  'bold',
  'italic',
  'underline',
  'strike',
  'tracking',
  'leading',
  'baseline',
  'hScale',
  'vScale',
  'script',
  'caps',
  'kerning',
  'kernMode',
  'noBreak',
  'strokeWidth',
  'strokeColor',
  'fill',
  'ligatures',
]
const paragraph = [
  'align',
  'firstLineIndent',
  'startIndent',
  'endIndent',
  'autoLeading',
  'spaceBefore',
  'spaceAfter',
  'hyphenate',
  'everyLine',
  'hanging',
]
const frame = ['orientation', 'antiAlias', 'shape', 'warp', 'bend', 'perspective', 'perspectiveOther']
function styles(t, key, runs) {
  const result = []
  let end = 0
  const data = { [key]: t[key] }
  const add = (length, style) => {
    data[key] = { ...t[key], ...style }
    end += length
    if (length > 0) result.push({ end, values: typeOptions(data) })
  }
  for (const row of t[runs] || []) add(row.length, row.style)
  if (end < t.text.length) add(t.text.length - end)
  return result
}
function compareRuns(a, b, key, runs, fields) {
  const x = styles(a, key, runs),
    y = styles(b, key, runs)
  let l = 0,
    r = 0
  while (l < x.length && r < y.length) {
    const first = x[l],
      second = y[r]
    for (const field of fields) if (!close(first.values[field], second.values[field])) return field
    if (first.end <= second.end) l++
    if (first.end >= second.end) r++
  }
}
export function typeDifference(a, b) {
  if (!a || !b || a.text !== b.text) return
  if (!matrix(a.transform, b.transform)) return 'matrix'
  const x = typeOptions(a),
    y = typeOptions(b)
  for (const k of frame) if (!close(x[k], y[k])) return k
  if (x.shape === 'box' && !matrix(a.boxBounds, b.boxBounds)) return 'boxBounds'
  if (x.shape === 'path') {
    const p = a.textPath,
      q = b.textPath
    if (
      !matrix(p.bezierCurve?.controlPoints, q.bezierCurve?.controlPoints) ||
      !matrix(p.data.textRange, q.data.textRange) ||
      !matrix(p.data.frameMatrix, q.data.frameMatrix) ||
      !!p.data.pathData?.reversed !== !!q.data.pathData?.reversed
    )
      return 'path'
  }
  return (
    compareRuns(a, b, 'style', 'styleRuns', characters) ||
    compareRuns(a, b, 'paragraphStyle', 'paragraphStyleRuns', paragraph)
  )
}
