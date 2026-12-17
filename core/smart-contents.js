// All external paths originate from an explicit file picker or a scoped CLI
// path. Never follow a link encountered while reading a PSD.
import { openDocument, imageDocument, saveDocument } from './document.js'
import { smartCanvas } from './smart-pixels.js'
import { lightFormat } from './light-source.js'
import { mergedPhoto } from './photo-sources.js'
import { stackRecipe } from './stack-resource.js'
import { adjustmentSource } from './adjustment-source.js'
import { adjustmentObject } from './adjustment-object.js'
import { stackedFile, stackSources } from './stack-object.js'
import { placedPage, placePdf } from './pdf-import.js'
import { checkedPdf } from './pdf-write.js'
import { checkedTiff } from './tiff-write.js'
import { verifySaved } from './audit.js'
import { check } from './surface.js'
import { needsSmartPixels } from './smart-layers.js'
import { assetById, extractAsset } from './linked-data.js'
import { variantCanvas, selectChildComp } from './smart-comps.js'
import { assetFormat, assetName, cachedSource, cacheSource } from './smart.js'
const layered = (format) => format === 'psd' || format === 'psb' || format === 'tif' || format === 'eps'

export function lightMaterial(doc, name) {
  const data = saveDocument(doc, { psb: true })
  check(data.length <= 512 * 1024 * 1024, 'HDR 智能对象超过 512 MiB')
  return {
    filename: name.replace(/\.[^.]+$/, '') + '.psb',
    data,
    canvas: mergedPhoto(doc),
    resolution: doc.resolution,
  }
}
export async function decodeMaterial(bytes, name, decode, pdf) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (lightFormat(data)) return lightMaterial(openDocument(data), name)
  const temp = { data, name }
  const format = assetFormat(temp)
  if (format === 'pdf') return placePdf(data, name, pdf)
  check(!pdf, 'PDF 页设置仅能用于 PDF 素材')
  check(
    layered(format) || ['png', 'jpg', 'webp', 'gif', 'tif'].includes(format),
    '此格式可原样提取，请在原始应用中编辑后替换',
  )
  const doc = layered(format) ? openDocument(data) : null
  const canvas = doc ? smartCanvas(doc) : await decode(data, format)
  return { filename: assetName(temp), data, canvas, resolution: doc?.resolution }
}
export async function openContents(d, l, decode, editStack = true) {
  const f = extractAsset(d, l),
    format = assetFormat(f)
  const name = assetName(f)
  let doc
  if (format === 'pdf') {
    doc = openDocument(f.data, { page: l.placedLayer.pageNumber || 1 })
    return { file: f, doc, name, layered: true }
  }
  const original = editStack && adjustmentSource(f.data)
  if (original) {
    const child = openDocument(original, { workingProfile: d.workingProfile })
    check(child.compatibility.editable && !child.missingLayers, '未能完整读取内部调整源稿，请导出原件检查')
    doc = selectChildComp(child, l.placedLayer)
    return { file: f, doc, name, layered: true, protectedAdjustments: true }
  }
  if (editStack && stackRecipe(f.data)) return { file: f, name, doc: stackSources(f), layered: true }
  if (layered(format)) doc = openDocument(f.data, { workingProfile: d.workingProfile })
  else {
    const c = cachedSource(f) || (await decodeMaterial(f.data, f.name, decode)).canvas
    doc = imageDocument(c, name)
    doc.psb = true
  }
  cacheSource(f, smartCanvas(doc))
  if (editStack && l.placedLayer.stackMode)
    doc.stackEdit = { mode: l.placedLayer.stackMode, storage: 'photoshop' }
  return { file: f, doc, name, layered: layered(format) }
}
// Synchronous model operations can decode PSD, PSB, TIFF and layered PDF
// directly. Resolve a browser/CLI raster decoder only for flat images.
export async function prepareSmartLayers(d, l, decode) {
  if (needsSmartPixels(extractAsset(d, l))) await openContents(d, l, decode, false)
}
export async function sourceCanvas(d, l, decode, allowCache = false) {
  const f = assetById(d, l.placedLayer?.id)
  const old = variantCanvas(f, l.placedLayer)
  if (old) return old
  if (f?.data && assetFormat(f) === 'pdf') {
    try {
      return cacheSource(f, await placedPage(f.data, l.placedLayer), l.placedLayer)
    } catch (e) {
      if (!allowCache) throw e
      return
    }
  }
  if (allowCache && (!f?.data || ['svg', 'bin'].includes(assetFormat(f)))) return
  const { doc } = await openContents(d, l, decode, false)
  return cachedSource(f) || smartCanvas(doc)
}
export async function filterCanvas(d, l, decode) {
  if (l.filterInput) return
  return sourceCanvas(d, l, decode)
}
export function updateContents(id, doc, original, scope = 'all') {
  if (adjustmentSource(original.data)) {
    const { data, canvas, psb, resolution } = adjustmentObject(doc)
    return {
      op: 'replaceSmart',
      id,
      scope,
      filename: assetName(original).replace(/\.[^.]*$/, '') + (psb ? '.psb' : '.psd'),
      data,
      canvas,
      resolution,
    }
  }
  const stack = stackRecipe(original.data)
  if (stack) {
    const product = stackedFile(doc, stack.settings)
    return {
      op: 'replaceSmart',
      id,
      scope,
      ...product,
      filename: assetName(original).replace(/\.[^.]*$/, '') + (product.psb ? '.psb' : '.psd'),
    }
  }
  if (assetFormat(original) === 'pdf') {
    check(doc.pdf?.layered && doc.pdf.pages === 1, '编辑 PDF 内部图层仅支持单页 Photoshop PDF')
    const { bytes } = checkedPdf(doc)
    return {
      op: 'replaceSmart',
      id,
      scope,
      filename: assetName(original),
      canvas: smartCanvas(doc),
      data: bytes,
      resolution: doc.resolution,
      pdfPlacement: { type: 'vector', pageNumber: 1, totalPages: 1, crop: 2 },
    }
  }
  if (assetFormat(original) === 'eps' && !doc.dirty)
    return {
      op: 'replaceSmart',
      id,
      scope,
      data: original.data,
      filename: assetName(original),
      canvas: smartCanvas(doc),
      resolution: doc.resolution,
    }
  const tif = assetFormat(original) === 'tif'
  check(!tif || !doc.dirty || doc.tiff?.pages === 1, '多页 TIFF 智能对象需要保留其余页面，请先另存后置换')
  const out = tif ? checkedTiff(doc) : null
  const data = out ? out.bytes : saveDocument(doc)
  const fresh = out ? out.reopened : verifySaved(doc, data)
  const name = tif
    ? assetName(original)
    : assetName(original).replace(/\.[^.]*$/, '') + (fresh.psb ? '.psb' : '.psd')
  return {
    op: 'replaceSmart',
    id,
    data,
    canvas: smartCanvas(fresh),
    resolution: fresh.resolution,
    filename: name,
    scope,
  }
}
