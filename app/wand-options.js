import { wandMatches } from '../core/wand.js'
import { options } from './ui.js'

export function matchPicker(doc, group, mode) {
  if (doc.fixedChannels) return ''
  const names = doc.depth === 32 ? { ...wandMatches, photoshop: '自动 · HDR' } : wandMatches
  const hint =
    '颜色匹配。原始通道在容差为零时仅选完全相同的分量，不向相邻颜色扩展。预览 RGB 使用屏幕像素精度。' +
    (doc.depth === 32 ? '自动模式下，魔棒和油漆桶按原始通道匹配，扩大选取和选取相似按 Photoshop 匹配。' : '')
  return `<select data-${group}="colorMatch" aria-label="颜色匹配" title="${hint}">${options(names, mode)}</select>`
}

export function samplePicker(size) {
  const sizes = { 1: '取样点' }
  for (const n of [3, 5, 11, 31, 51, 101]) sizes[n] = n + ' × ' + n + ' 平均'
  return `<select data-sel="sampleSize" aria-label="取样大小" title="取样大小">${options(sizes, String(size))}</select>`
}
