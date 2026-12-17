import { check } from './surface.js'
import { textModel } from './text-style.js'
import { measureType } from './type-layout.js'

export const textPolicies = ['report', 'shrink', 'error']
const near = 0.6

// Shrink only the linear portion of the native type matrix, around the
// baseline origin (point type) or the frame origin (box type). Expanding
// the *local* text box by the inverse factor keeps it fixed on the page.
// The original style runs, text, orientation and paragraph settings remain.
function scaleText(t, scale, box) {
  const [a, b, c, d, x, y] = t.transform
  const [u, v, r, bottom] = box || t.pointBase || [0, 0]
  const edit = {
    matrix: [
      a * scale,
      b * scale,
      c * scale,
      d * scale,
      x + (1 - scale) * (a * u + c * v),
      y + (1 - scale) * (b * u + d * v),
    ],
  }
  if (box) {
    edit.boxWidth = (r - u) / scale
    edit.boxHeight = (bottom - v) / scale
    if (edit.boxWidth > 16384 || edit.boxHeight > 16384) return
  }
  return edit
}

function clipped(q, box) {
  // A rasterized glyph may overhang its layout advance by a hinting pixel.
  const { l, r, t, b } = q.local
  const pad = Math.max(1.001, q.overhang || 0)
  return (
    q.overset || !!(box && (l < box[0] - pad || r > box[2] + pad || t < box[1] - pad || b > box[3] + pad))
  )
}
function offPage(bounds, doc) {
  return bounds.l < -near || bounds.t < -near || bounds.r > doc.width + near || bounds.b > doc.height + near
}
export function variableLayout(doc, binding, source, value, settings, notes) {
  const { textFit = 'report', minScale = 0.4, textWidths = {} } = settings
  const { name, id } = binding
  const path = source.textPath?.data?.type === 2
  const box = !path && source.shapeType === 'box' && source.boxBounds
  const vertical = source.orientation === 'vertical'
  const [a, b, c, d] = source.transform
  const unit = Math.hypot(...(vertical ? [c, d] : [a, b]))
  const original = measureType(source)
  const target = textModel(source, { text: value })
  const limit = Object.hasOwn(textWidths, name) ? textWidths[name] : undefined
  const maximum = limit == null ? original.span * unit : limit
  const inspect = (t, s) => {
    const q = measureType(t)
    const issues = []
    if (clipped(q, box ? t.boxBounds : null)) issues.push('overset')
    if (!box && !path && q.span * unit * s > maximum + 0.001) issues.push('length')
    if (offPage(q.page, doc) && !offPage(original.page, doc)) issues.push('canvas')
    return { issues, width: q.span * unit * s }
  }
  const first = inspect(target, 1)
  if (!first.issues.length) return
  const labels = { overset: '文字框或路径溢出', length: '点文字超过预留长度', canvas: '文字超出画布' }
  const message = name + ' · ' + first.issues.map((i) => labels[i]).join('、')
  check(textFit !== 'error', message)
  const item = { id, name, issues: first.issues, scale: 1 }
  if (!box && !path) Object.assign(item, { advance: first.width, limit: maximum })
  notes.push(item)
  if (textFit !== 'shrink') return
  check(!path, message + '。路径文字请手动排版')
  check(!source.warp?.value, message + '。变形文字请手动排版')
  const test = (s) => {
    if (!(s > 0)) return
    const edit = scaleText(source, s, box)
    if (!edit) return
    const probe = textModel(source, { text: value, ...edit })
    if (inspect(probe, s).issues.length) return
    return edit
  }
  let low = box ? Math.max(minScale, (box[2] - box[0]) / 16384, (box[3] - box[1]) / 16384) : minScale
  let edit = low <= 1 && test(low)
  check(edit, message + '。缩小到 ' + Math.round(minScale * 100) + '% 仍放不下，请调整模板或文字')
  let high = 1
  for (let i = 0; i < 11; i++) {
    const scale = (high + low) / 2
    const fit = test(scale)
    if (fit) {
      edit = fit
      low = scale
    } else high = scale
  }
  item.scale = low
  return edit
}
export function fitSettings(bindings, settings) {
  const { textFit = 'report', minScale = 0.4, textWidths = {} } = settings
  check(
    textPolicies.includes(textFit) && Number.isFinite(minScale) && minScale >= 0.1 && minScale <= 1,
    '文字适配选项无效',
  )
  const columns = new Set(bindings.filter((b) => b.type === 'text').map((b) => b.name))
  for (const [name, value] of Object.entries(textWidths)) {
    check(columns.has(name), '找不到文字变量 · ' + name)
    check(Number.isFinite(value) && value >= 1 && value <= 300000, '点文字的最大长度应为 1 到 300000 像素')
  }
  return { textFit, minScale, textWidths }
}
