// Windows Photoshop 27.4.0. The host can silently reopen an unsupported
// adjustment as an empty raster layer, even when it is hidden or grouped.
// These observations are not input validation or restrictions on editing.
import { adjustmentNames } from './adjustment-edit.js'
import { mapInkPlan } from './map-ink.js'
import { legacySampling } from './pattern-origin.js'
import { previewNotice, previewState } from './preview-source.js'

const gray = new Set([
  'vibrance',
  'hue/saturation',
  'color balance',
  'black & white',
  'photo filter',
  'channel mixer',
  'color lookup',
  'selective color',
])
const process = new Set(['exposure', 'vibrance', 'black & white'])
const lab = new Set([...process, 'channel mixer', 'selective color'])
const hdr = new Set(['vibrance', 'invert', 'posterize', 'threshold', 'gradient map'])

function drops({ mode, depth }, kind) {
  if ((mode === 'RGB' || mode === 'Grayscale') && depth === 32 && hdr.has(kind)) return true
  if (mode === 'Grayscale') return gray.has(kind)
  if (mode === 'CMYK') return process.has(kind)
  return mode === 'Lab' && lab.has(kind)
}
export function adjustmentRisk(doc, layer) {
  const a = layer.adjustment
  if (!a) return
  const kind = a.type
  const name = adjustmentNames[kind] || kind
  if (drops(doc, kind))
    return {
      code: 'emptyAdjustment',
      message: doc.mode + ' ' + doc.depth + ' 位的「' + name + '」在 Photoshop 27.4 重存时会变为空像素层。',
    }
  if (kind !== 'color lookup') return
  const table = (!a.lookupType || a.lookupType === '3dlut') && a.lut3DFileData?.length
  if (table && !a.profile?.length)
    return {
      code: 'missingLookupProfile',
      message:
        '颜色查找缺少 ICC 配置，Photoshop 27.4 重存时可能清空查找表。请在图层属性中从嵌入原表重新生成配置。',
    }
  if (!a.profile?.length) return
  const header = String.fromCharCode(...a.profile.subarray(12, 20))
  if (
    header.startsWith('link') &&
    header.slice(4).trim() !== (doc.mode === 'Grayscale' ? 'GRAY' : doc.mode)
  ) {
    return {
      code: 'lookupMismatch',
      message:
        '颜色查找的设备链接与 ' +
        doc.mode +
        ' 文档不匹配，Photoshop 可能无法打开。' +
        (table ? '请在图层属性中从嵌入原表重新生成配置。' : '请换用匹配的 ICC 配置或导出外观副本。'),
    }
  }
}

// The limit is per list, not a total. A color stop and an opacity
// stop can share a position without counting against the other list.
export const photoshopStopLimit = 100
export function gradientRisk(layer) {
  const over = (g) => g?.colorStops?.length > photoshopStopLimit || g?.opacityStops?.length > photoshopStopLimit
  const effects = layer.effects
  let kind, consequence
  if (effects && ['outerGlow', 'innerGlow', 'gradientOverlay', 'stroke'].some((key) =>
    [effects[key]].flat().some((effect) => over(effect?.gradient)))) {
    kind = 'gradient effect'
    consequence = 'Photoshop 27.4 可能无法读取含此样式的图层'
  } else if (over(layer.vectorFill)) {
    kind = 'gradient fill'
    consequence = 'Photoshop 27.4 可能将渐变填充或形状转为像素层'
  } else if (layer.adjustment?.type === 'gradient map' && over(layer.adjustment)) {
    kind = 'gradient map'
    consequence = 'Photoshop 27.4 可能截断渐变映射的标记'
  }
  if (kind) return {
    kind,
    code: 'gradientStopLimit',
    message: consequence + '。请将色标和透明度标记各减至 100 个以内，或另存分层兼容副本。',
  }
}
export function photoshopRisks(doc) {
  const risks = []
  function visit(list, parentVisible) {
    for (const layer of list) {
      const visible = parentVisible && !layer.hidden
      const risk = adjustmentRisk(doc, layer) || gradientRisk(layer)
      if (risk) risks.push({ id: layer.id, name: layer.name, kind: layer.adjustment?.type, visible, ...risk })
      if (layer.children) visit(layer.children, visible)
    }
  }
  visit(doc.layers, true)
  return risks
}
export function riskSummary(risks) {
  if (!risks?.length) return ''
  const names = risks
    .slice(0, 3)
    .map((r) => '「' + r.name + '」')
    .join('、')
  const lines = []
  if (risks.some((r) => r.code === 'lookupMismatch'))
    lines.push('颜色查找配置不匹配，Photoshop 可能无法打开。')
  if (risks.some((r) => r.code === 'missingLookupProfile'))
    lines.push('缺少颜色查找配置，Photoshop 可能清空原表。')
  if (risks.some((r) => r.code === 'emptyAdjustment'))
    lines.push('Photoshop 27.4 重存时会把不支持的调整层变为空像素层。')
  if (risks.some((r) => r.code === 'gradientStopLimit'))
    lines.push('渐变色标或透明度标记超过 100 个，Photoshop 27.4 可能丢失标记或无法读取图层。')
  return (
    names +
    (risks.length > 3 ? '等 ' + risks.length + ' 层' : '') +
    '。' +
    lines.join('') +
    '请保留分层源稿。可另存分层兼容副本保护相关图层，或合并为外观副本。'
  )
}
export function compatibilityFor(doc) {
  const photoshop = photoshopRisks(doc)
  const inks = doc.mode === 'CMYK' && mapInkPlan(doc)
  function hasPreview(layers) {
    return layers?.some((l) => legacySampling(doc, l) || hasPreview(l.children))
  }
  const preview = doc.patterns?.length && hasPreview(doc.layers)
  const notice = previewNotice[previewState(doc)]
  if (!photoshop.length && !inks?.components && !preview && !notice) return doc.compatibility
  const warnings = [...doc.compatibility.warnings]
  if (notice) warnings.unshift(notice + '可用「文件 → 按图层重建预览」对比后恢复。')
  if (preview)
    warnings.unshift('图案预览采用与原稿吻合的旧版取样。交给新版 Photoshop 前，请用「旧版图案缩放」对照并另存副本。')
  if (inks?.components)
    warnings.unshift(
      'Photoshop 重存时，' + inks.stops + ' 个渐变映射色标的墨量可能偏高 0.01 个百分点。可在「存储 PSD 或 PSB 副本」中勾选「对齐 Photoshop 渐变墨量」。',
    )
  if (photoshop.length) warnings.unshift(riskSummary(photoshop))
  return {
    ...doc.compatibility,
    ...(photoshop.length && { photoshop }),
    ...(inks?.components && { photoshopInks: inks }),
    warnings,
  }
}
export function canSaveAppearance(doc) {
  return (
    !!doc.compatibility.editable &&
    !doc.missingLayers &&
    !doc.fixedChannels &&
    ['RGB', 'Grayscale', 'CMYK', 'Lab'].includes(doc.mode)
  )
}
