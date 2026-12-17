import { lightFormat, lightSettings } from './light-source.js'
import { exrImage, exrInfo, exrIssues } from './exr-image.js'
import { radianceImage, radianceInfo } from './rgbe.js'
import { pfmImage, pfmInfo } from './pfm.js'
import { pixelsToCanvas } from './field-pixels.js'
import { profileOf } from './color-profile.js'
import { photoDocument } from './photo-sources.js'
import { applyOperation } from './document.js'
import { check } from './surface.js'

export function lightInfo(bytes) {
  const format = lightFormat(bytes)
  check(format, '请选择 OpenEXR、Radiance 或 PFM 文件')
  if (format === 'exr') return exrInfo(bytes)
  return (format === 'hdr' ? radianceInfo : pfmInfo)(bytes)
}
export function openLight(bytes, options = {}) {
  const format = lightFormat(bytes)
  check(format, '需要 HDR 图像文件')
  const settings = lightSettings(options)
  const issues = exrIssues()
  let img
  if (format === 'exr') img = exrImage(bytes, settings, issues)
  else {
    const frame = (format === 'pfm' ? pfmImage : radianceImage)(bytes, settings, issues)
    img = {
      width: frame.width,
      height: frame.height,
      layers: [{ canvas: pixelsToCanvas(frame), name: frame.name, visible: true }],
    }
  }
  const doc = photoDocument(img.width, img.height, 32, profileOf('srgb'), 72)
  for (const layer of img.layers) {
    const { canvas, x, y, alpha, visible } = layer
    const name = layer.name.trim().slice(0, 255) || 'HDR'
    const id = applyOperation(doc, { op: 'image', name, x, y, canvas })
    if (!visible) applyOperation(doc, { op: 'set', id, visible: false })
    if (alpha)
      applyOperation(doc, {
        op: 'channel',
        action: 'add',
        name: name.slice(0, 248) + ' · A',
        paintArea: () => alpha,
      })
  }
  doc.lightSource = { bytes, format, settings, issues }
  const warnings = doc.compatibility.warnings
  if (issues.invalid) warnings.push(issues.invalid + ' 个非有限样本在工作图层中按零处理')
  if (issues.integer) warnings.push(issues.integer + ' 个大整数无法用 32 位浮点精确表达')
  if (issues.alpha && settings.alpha !== 'channel')
    warnings.push(issues.alpha + ' 个超范围 Alpha 在透明度中被限制到 0 至 1')
  if (issues.emissive && settings.alpha !== 'channel')
    warnings.push(issues.emissive + ' 个透明发光像素可用“独立通道”显示')
  if (settings.space === 'numbers') warnings.push('仅保留通道数值，未按源色度换算到线性 sRGB')
  return doc
}
