import { mapInkPlan } from '../core/map-handoff.js'

export function inkOption(doc, checked = false) {
  const plan = mapInkPlan(doc)
  if (!plan.components) return ''
  const detail = plan.entries.length + ' 个调整层 · ' + plan.stops + ' 个色标 · ' + plan.components + ' 个分量'
  return `<label data-ink-copy title="只处理外层 CMYK 渐变映射。不会改动原稿、外部链接或嵌入对象。">
    <input type="checkbox" name="photoshopInks" ${checked ? 'checked' : ''}>
    对齐 Photoshop 渐变墨量
    <small>${detail}</small>
  </label>`
}
