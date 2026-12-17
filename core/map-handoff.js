import { applyOperation, snapshot } from './document.js'
import { mapInkPlan } from './map-ink.js'
import { check } from './surface.js'

export { mapInkPlan }

export function mapInkCopy(source) {
  check(source.mode === 'CMYK' && !source.fixedChannels, '渐变映射墨量校正仅适用于分层 CMYK 文档')
  const stats = mapInkPlan(source)
  const doc = stats.components ? snapshot(source) : source
  for (const { id } of stats.entries)
    applyOperation(doc, { op: 'editAdjustment', kind: 'gradient map', id, alignMapInks: true })
  check(!mapInkPlan(doc).components, '渐变墨量校正不完整，已取消生成副本')
  return { doc, stats }
}
