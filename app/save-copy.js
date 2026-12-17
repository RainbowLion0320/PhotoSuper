import { openLight, lightInfo } from '../core/light-open.js'
import { saveLight } from '../core/light-save.js'
import { combineDocuments } from '../core/combine.js'
import { sampleGradient } from '../core/gradient-sample.js'
import { dominantColors } from '../core/hue-analysis.js'
import { gradeBundle } from '../core/lut-grade.js'
import { histogramData } from '../core/histogram.js'
import { displayCanvas } from '../core/color-view.js'
import { checkedEps } from '../core/eps-write.js'
import { pdfBook } from '../core/pdf-write.js'
import { saveTiff, tiffBook } from '../core/tiff-write.js'
import { saveDocument, snapshot, applyOperation, renderDocument } from '../core/document.js'
import { modeBytes, modeSource } from '../core/mode-edit.js'
import { verifySaved } from '../core/audit.js'
import { mapInkCopy, mapInkPlan } from '../core/map-handoff.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { appearanceCopy } from '../core/appearance-copy.js'
import { protectedCopy, protectedReport } from '../core/protected-copy.js'
import { roundtrip } from '../core/roundtrip.js'
import { inspectProject, containerProject } from '../core/project-library.js'
import { linkArchive } from '../core/link-package.js'
import { surface, check } from '../core/surface.js'

function previewPixels(src) {
  const scale = Math.min(1, 720 / src.width, 520 / src.height)
  const width = Math.max(1, Math.round(src.width * scale))
  const height = Math.max(1, Math.round(src.height * scale))
  const ctx = surface(width, height).getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, width, height)
  return { width, height, data: ctx.getImageData(0, 0, width, height).data }
}
function thumbnail(d) {
  const src = d.composite
  if (!src?.width || !src?.height) return
  const s = Math.min(1, 360 / src.width, 262 / src.height)
  const width = Math.max(1, Math.round(src.width * s)),
    height = Math.max(1, Math.round(src.height * s))
  const ctx = surface(width, height).getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(src, 0, 0, width, height)
  const result = displayCanvas(d, ctx.canvas).getContext('2d')
  return { width, height, data: result.getImageData(0, 0, width, height).data }
}
export function modeCopy(doc, operation) {
  if (operation.op === 'library') return {
    report: operation.index ? containerProject(doc.bytes, operation.limit) : inspectProject(doc.bytes),
  }
  if (operation.op === 'roundtrip') return { report: roundtrip(doc, operation.psb) }
  if (operation.op === 'linkArchive') return linkArchive(doc.doc, doc.plan, operation.psb)
  if (operation.op === 'lightRead') return { product: { doc: openLight(doc.bytes, operation.settings) } }
  if (operation.op === 'lightWrite') {
    const report = {}
    const bytes = saveLight(doc, operation.settings, report)
    const info = lightInfo(bytes)
    return { bytes, report, info }
  }
  if (operation.op === 'combine') {
    const { doc: next, id, session, ghost } = combineDocuments(doc, operation.settings)
    const preview = displayCanvas(next, renderDocument(next))
    return { product: { doc: next, preview, ghost }, id, session }
  }
  if (operation.op === 'photoMerge') {
    const next = snapshot(doc)
    const session = {}
    const results = operation.steps.map((op) => applyOperation(next, op, session))
    const preview = displayCanvas(next, renderDocument(next))
    return { product: { doc: next, preview }, results, session }
  }
  if (operation.op === 'gradientSample') return { data: sampleGradient(doc, operation.count) }
  if (operation.op === 'dominant') return { data: dominantColors(doc) }
  if (operation.op === 'lutExport') return gradeBundle(doc, operation.options)
  if (operation.op === 'histogram') return { data: histogramData(doc, operation.options) }
  if (operation.op === 'saveVersion') {
    check(!(operation.appearance && operation.protectAdjustments), '请选择分层兼容副本或合并外观副本')
    const appearance = operation.appearance ? appearanceCopy(doc) : null
    const protectedLayers = operation.protectAdjustments ? protectedCopy(doc) : null
    check(!operation.appearance || !operation.photoshopInks, '合并外观副本中没有渐变映射调整层')
    const inks = operation.photoshopInks ? mapInkCopy(protectedLayers?.doc ?? doc) : null
    const target = inks?.doc ?? protectedLayers?.doc ?? appearance?.doc ?? doc
    const bytes = saveDocument(target, { psb: operation.psb })
    const result = operation.photoshop16 ? photoshopCopy16(bytes) : { bytes }
    const reloaded = verifySaved(target, result.bytes)
    check(!!reloaded.psb === operation.psb, '另存为时没有正确转换 PSD / PSB 文件版本')
    if (inks) {
      check(!mapInkPlan(reloaded).components, '重新打开后墨量校验失败')
      result.photoshopInks = inks.stats
    }
    if (appearance) result.appearance = appearance.report
    if (protectedLayers) {
      const review = operation.preview ? { thumbnail: previewPixels } : undefined
      result.protection = protectedReport(doc, reloaded, protectedLayers.report, review)
      if (review) result.review = review
    }
    return result
  }
  if (operation.op === 'saveEps') return checkedEps(doc, operation.options, operation.preflight)
  if (operation.op === 'pdfBook') return pdfBook(doc, operation.options)
  if (operation.op === 'tiffBook') return { bytes: tiffBook(doc, operation.options) }
  if (operation.op === 'saveTiff') return { bytes: saveTiff(doc, operation.options) }
  const bytes = modeSource(doc, saveDocument)
  return { bytes: modeBytes(doc, operation, bytes), source: doc.original ? undefined : bytes }
}
export function checkedCopy(doc) {
  const bytes = saveDocument(doc)
  check(bytes.length <= 512 * 1024 * 1024, '恢复副本超过 512 MiB，请手动保存')
  const saved = verifySaved(doc, bytes)
  return { bytes, thumbnail: thumbnail(saved) }
}
