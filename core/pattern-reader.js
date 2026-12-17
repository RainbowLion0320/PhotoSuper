import { view } from './resources.js'
import { decodePatternRecord, upgradePattern } from './pattern-library.js'
import { patternSampleBudget } from './pattern-native.js'

// Preserve the source order of all modes. ag-psd omits some VMAL formats,
// and its normal records can be interleaved with the supplementary ones.
export function supplementaryPatterns(bytes, scan, known, warn) {
  const byId = new Map((known || []).map((p) => [p.id, p]))
  const result = []
  let budget = 96 * 1024 * 1024,
    sampleBudget = patternSampleBudget
  for (const tag of scan?.globalBlocks || []) {
    if (!['Patt', 'Pat2', 'Pat3'].includes(tag.key)) continue
    for (let pos = tag.data; pos + 20 <= tag.end; ) {
      const start = pos,
        length = view(bytes).getUint32(pos)
      pos += 4 + Math.ceil(length / 4) * 4
      if (length < 16 || pos > tag.end) break
      const idOffset = start + 20 + 2 * view(bytes).getUint32(start + 16)
      if (idOffset >= pos || idOffset + 1 + bytes[idOffset] > pos) continue
      const id = String.fromCharCode(...bytes.subarray(idOffset + 1, idOffset + 1 + bytes[idOffset]))
      if (byId.has(id)) {
        const knownPattern = byId.get(id)
        try {
          upgradePattern(knownPattern, bytes.subarray(start, pos), sampleBudget)
          sampleBudget -= knownPattern.samples?.byteLength || 0
        } catch {
          warn('图案暂用 8 位预览，原始色版随文档保留。')
        }
        result.push(knownPattern)
        byId.delete(id)
        continue
      }
      if (length > budget) {
        warn('图案超过预览内存限制，原始记录随稿保存。')
        continue
      }
      try {
        const p = decodePatternRecord(bytes.subarray(start, pos), budget, sampleBudget)
        sampleBudget -= p.samples?.byteLength || 0
        result.push(p)
        budget -= p.data.length
        if (!p.samples) warn('文档中的多通道、双色调或 Lab 图案使用近似屏幕色，原始图案数据随稿保存。')
      } catch {
        warn('有嵌入图案无法预览，原始记录会随稿保留。')
      }
    }
  }
  result.push(...byId.values())
  return result.length ? result : undefined
}
