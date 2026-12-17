import { startPdf } from '#pdf-reader'
import { pdfObjects, isPdf } from './pdf-objects.js'
import { attachedSource } from './pdf-write.js'
import { openDocument, imageDocument, applyOperation, createDocument } from './document.js'
import { check, surface } from './surface.js'
import { pdfCrop, placementBox } from './pdf-placement.js'

export const pdfPath = (s) => /\.(?:pdf|ai)$/i.test(s || '')
export async function readPdf(bytes, fn, password) {
  check(isPdf(bytes), '需要 PDF 格式或保存了 PDF 兼容内容的 AI 文件')
  const session = await startPdf(bytes, password)
  try {
    return await fn(session)
  } finally {
    session.close()
  }
}
export function privatePages(bytes) {
  let file
  try {
    file = pdfObjects(bytes)
  } catch (error) {
    return { error: error.message, info: () => ({}) }
  }
  function info(index) {
    try {
      const { get } = file,
        page = file.page(index - 1)
      const ps = get(get(get(page.PieceInfo)?.AdobePhotoshop)?.Private)
      const img = get(ps?.CompositeImage)
      const privateData = !!(ps?.StandardImageFileData && img)
      const af = get(page.AF)
      const attachment = !!(
        Array.isArray(af) && af.map(get).some((f) => f?.AFRelationship === '/Source' && f.PhotoSuperHash)
      )
      return {
        layered: privateData,
        attachment,
        ...(privateData && {
          width: get(img.Width),
          height: get(img.Height),
          depth: get(img.BitsPerComponent),
        }),
      }
    } catch (error) {
      return { warning: error.message }
    }
  }
  return { file, info }
}
export function pageCanvas(bitmap) {
  const { width, height, data } = bitmap
  const c = surface(width, height),
    g = c.getContext('2d'),
    im = g.createImageData(width, height)
  im.data.set(data)
  g.putImageData(im, 0, 0)
  return c
}
export function pdfMaterial(bytes, filename, render) {
  check(!render.image, 'PDF 内嵌的单个图像应作为像素图层导入')
  return {
    filename,
    data: bytes,
    canvas: pageCanvas(render),
    resolution: render.resolution,
    pdfPlacement: {
      type: 'vector',
      pageNumber: render.page,
      totalPages: render.pages,
      crop: pdfCrop(render.box),
    },
  }
}
export async function placePdf(bytes, filename, params = {}) {
  return readPdf(bytes, async (session) => {
    check(!(await session.call('summary')).encrypted, '加密的 PDF 只能导入为页面或图像')
    return pdfMaterial(bytes, filename, await session.call('render', params))
  })
}
export async function placedPage(data, p) {
  const options = {
    page: p.pageNumber || 1,
    box: placementBox(p.crop),
    resolution: p.resolution?.value || 72,
  }
  if (p.width && p.height)
    Object.assign(options, { width: Math.round(p.width), height: Math.round(p.height), constrain: false })
  return readPdf(data, async (session) => pageCanvas(await session.call('render', options)))
}
export async function importPdf(bytes, name, params = {}, service) {
  const { page = 1, image, mode = 'auto', colorMode = 'RGB', depth = 8 } = params
  const privateInfo = service?.privateInfo || privatePages(bytes)
  const detail = privateInfo.info(page)
  const requested =
    mode === 'auto'
      ? image
        ? 'image'
        : detail.layered
          ? 'layers'
          : detail.attachment
            ? 'attachment'
            : 'page'
      : mode
  if (requested === 'layers' || requested === 'attachment') {
    check(
      Object.keys(params).every((k) => ['page', 'mode'].includes(k) || params[k] === undefined),
      '直接打开分层数据时不执行栅格化参数，请指定页面模式',
    )
    if (requested === 'attachment')
      return openDocument(attachedSource(privateInfo.file || pdfObjects(bytes), page))
    return openDocument(bytes, { page })
  }
  check(['image', 'smart', 'page'].includes(requested), 'PDF 导入方式无效')
  check(requested === 'image' ? image != null : image == null, '图像导入需要指定页内图像编号')
  if (requested === 'smart')
    check(
      params.white !== true && params.annotations !== true && params.antialias !== false,
      '矢量智能对象采用透明背景和页面默认抗锯齿，不包括 PDF 批注',
    )
  if (!service?.reader) {
    return readPdf(bytes, (reader) => importPdf(bytes, name, params, { reader, privateInfo }))
  }
  const reader = service.reader
  if (requested === 'smart')
    check(!(await reader.call('summary')).encrypted, '加密的 PDF 只能导入为页面或图像')
  const result = await reader.call('render', params)
  const title =
    name.replace(/\.(pdf|ai)$/i, '') + ' · ' + (image ? '图像 ' + page + '-' + image : '第 ' + page + ' 页')
  let doc
  if (requested === 'smart') {
    doc = createDocument(result.width, result.height, null, { resolution: result.resolution })
    const id = doc.layers[0].id
    applyOperation(doc, { op: 'placeSmart', ...pdfMaterial(bytes, name, result), x: 0, y: 0, name: title })
    applyOperation(doc, { op: 'delete', id })
  } else {
    doc = imageDocument(pageCanvas(result), title)
    doc.resolution = result.resolution
  }
  if (colorMode !== 'RGB' || depth !== 8) applyOperation(doc, { op: 'convertMode', mode: colorMode, depth })
  doc.pdf = {
    page,
    pages: result.pages,
    image,
    box: result.box,
    layered: false,
    source: requested,
    resolution: result.resolution,
  }
  if (detail.layered) doc.compatibility.warnings.push('此 PDF 也包含 Photoshop 图层。已按选择导入可见页面。')
  if (requested !== 'smart')
    doc.compatibility.warnings.push('PDF 页面解码为 8 位 RGB 后再按导入设置转换。请另保留原始 PDF。')
  return doc
}
