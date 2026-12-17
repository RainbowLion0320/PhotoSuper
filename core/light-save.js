import { writeRadiance } from './rgbe.js'
import { writePfm } from './pfm.js'
import { exportExr, lightPixels } from './exr-export.js'
import { updateExr } from './exr-update.js'
import { check } from './surface.js'

export function saveLight(doc, options = {}, report = {}) {
  const { format = 'exr', mode = 'export' } = options
  if (mode === 'original') {
    check(doc.lightSource?.format === format, '没有与输出格式匹配的 HDR 原件')
    report.original = true
    return doc.lightSource.bytes
  }
  if (mode === 'update') {
    check(format === 'exr', '仅 EXR 支持选择性回写')
    return updateExr(doc, options, report)
  }
  check(mode === 'export', 'HDR 输出方式无效')
  if (format === 'exr') return exportExr(doc, options, report)
  check(format === 'pfm' || format === 'hdr', 'HDR 输出格式无效')
  const pixels = lightPixels(doc)
  let alpha = 0
  for (let p = 3; p < pixels.data.length; p += 4) if (pixels.data[p] !== 1) alpha++
  if (alpha) report.lostAlpha = alpha
  return format === 'pfm' ? writePfm(pixels, options) : writeRadiance(pixels, options, report)
}
