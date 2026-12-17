// Shared WASM renderer. No action, script, font provider, form environment,
// file-system handler or URL resolution is installed. The caller owns the
// document session and must close it after its last render.
import { init } from '@embedpdf/pdfium'
import { renderSize, pdfError as check } from './pdf-view.js'

export async function initPdf(binary) {
  const lib = await init({ wasmBinary: binary, print: () => {}, printErr: () => {} })
  lib.PDFiumExt_Init()
  return lib
}
function intersect(a, b) {
  const rect = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]
  return rect[0] < rect[2] && rect[1] < rect[3] ? rect : a
}
const codes = {
  1: 'PDF 解码失败',
  2: '无法打开 PDF',
  3: 'PDF 格式错误或文件损坏',
  4: 'PDF 需要有效的打开密码',
  5: '不支持此 PDF 的加密方式',
  6: 'PDF 页损坏',
}
export function pdfSession(lib, input, password = '') {
  check(
    input instanceof Uint8Array && input.length >= 8 && input.length <= 512 * 1048576,
    'PDF 文件过小或超过 512 MiB',
  )
  const m = lib.pdfium
  let data = 0,
    doc = 0,
    temp = 0,
    count = 0
  function close() {
    if (doc) lib.FPDF_CloseDocument(doc)
    doc = 0
    if (data) m._free(data)
    if (temp) m._free(temp)
    data = temp = 0
  }
  function alloc(size) {
    const ptr = m._malloc(size)
    check(ptr, 'PDF 内存分配失败')
    return ptr
  }
  function message() {
    const id = lib.FPDF_GetLastError()
    const e = Error(codes[id] || 'PDF 读取失败')
    if (id === 4) e.code = 'PDF_PASSWORD'
    return e
  }
  function string(fn, max = 65536) {
    const n = fn(0, 0)
    if (n < 2 || n > max || n % 2) return ''
    const ptr = alloc(n)
    try {
      const len = fn(ptr, n)
      if (len > n || len < 2) return ''
      return new TextDecoder('utf-16le').decode(m.HEAPU8.subarray(ptr, ptr + len - 2))
    } finally {
      m._free(ptr)
    }
  }
  try {
    data = alloc(input.byteLength)
    temp = alloc(32)
    m.HEAPU8.set(input, data)
    doc = lib.FPDF_LoadMemDocument64(data, input.length, password)
    if (!doc) throw message()
    count = lib.FPDF_GetPageCount(doc)
    check(count > 0 && count <= 1000000, 'PDF 页数无效或超出范围')
  } catch (e) {
    close()
    throw e
  }
  function summary() {
    check(doc, 'PDF 已关闭')
    const n = lib.FPDF_GetFileVersion(doc, temp) && m.HEAP32[temp / 4]
    const title = string((p, z) => lib.FPDF_GetMetaText(doc, 'Title', p, z), 4096)
    return {
      count,
      title,
      version: n ? n / 10 : null,
      encrypted: lib.FPDF_GetSecurityHandlerRevision(doc) >= 0,
    }
  }
  function pageJob(index, fn) {
    check(doc, 'PDF 已关闭')
    check(Number.isInteger(index) && index >= 1 && index <= count, 'PDF 页码超出范围')
    const page = lib.FPDF_LoadPage(doc, index - 1)
    if (!page) throw message()
    try {
      return fn(page)
    } finally {
      lib.FPDF_ClosePage(page)
    }
  }
  function box(object, read) {
    if (!read(object, temp, temp + 4, temp + 8, temp + 12)) return
    const [x, y, u, v] = m.HEAPF32.slice(temp / 4, temp / 4 + 4)
    if ([x, y, u, v].every(Number.isFinite) && x !== u && y !== v)
      return [Math.min(x, u), Math.min(y, v), Math.max(x, u), Math.max(y, v)]
  }
  function pageDescription(page, index, refs) {
    const rotation = lib.FPDFPage_GetRotation(page) * 90
    const raw = [lib.FPDF_GetPageWidthF(page), lib.FPDF_GetPageHeightF(page)]
    if (rotation % 180) raw.reverse()
    const media = box(page, lib.FPDFPage_GetMediaBox) || [0, 0, ...raw]
    const crop = intersect(media, box(page, lib.FPDFPage_GetCropBox) || media)
    const boxes = { media, crop }
    for (const name of ['Art', 'Trim', 'Bleed']) {
      const rectangle = box(page, lib['FPDFPage_Get' + name + 'Box'])
      if (rectangle) boxes[name.toLowerCase()] = intersect(media, rectangle)
    }
    let bounds,
      visited = 0
    const images = []
    function visit(container, depth) {
      check(depth < 24, 'PDF 表单嵌套过深')
      const n = depth ? lib.FPDFFormObj_CountObjects(container) : lib.FPDFPage_CountObjects(container)
      check((visited += n) <= 200000, 'PDF 图形对象超过 20 万项')
      for (let i = 0; i < n; i++) {
        const child = depth ? lib.FPDFFormObj_GetObject(container, i) : lib.FPDFPage_GetObject(container, i)
        if (!child) continue
        const type = lib.FPDFPageObj_GetType(child)
        const b = box(child, lib.FPDFPageObj_GetBounds)
        if (depth === 0 && b) {
          if (!bounds) bounds = b.slice()
          else for (let j = 0; j < 4; j++) bounds[j] = (j < 2 ? Math.min : Math.max)(bounds[j], b[j])
        }
        if (type === 5) visit(child, depth + 1)
        if (type !== 3 || !lib.FPDFImageObj_GetImagePixelSize(child, temp, temp + 4)) continue
        const [width, height] = m.HEAPU32.slice(temp / 4, temp / 4 + 2)
        if (!width || !height) continue
        check(images.length < 10000, 'PDF 当前页图像数量过多')
        images.push({ image: images.length + 1, width, height, bounds: b })
        if (refs) refs.push(child)
      }
    }
    visit(page, 0)
    boxes.bounding = bounds ? intersect(media, bounds) : crop
    const label = string((ptr, len) => lib.FPDF_GetPageLabel(doc, index - 1, ptr, len), 4096) || String(index)
    return { page: index, label, rotation, boxes, images, objects: visited }
  }
  function info(page = 1) {
    return pageJob(page, (p) => pageDescription(p, page))
  }
  function readText(index = 1) {
    return pageJob(index, (page) => {
      const t = lib.FPDFText_LoadPage(page)
      check(t, 'PDF 此页无法提取文字')
      try {
        const n = lib.FPDFText_CountChars(t)
        check(n >= 0 && n <= 2000000, 'PDF 单页文本过长')
        if (!n) return ''
        const ptr = alloc((n + 1) * 2)
        try {
          const actual = lib.FPDFText_GetText(t, 0, n, ptr)
          check(actual >= 0 && actual <= n + 1, 'PDF 文本长度异常')
          return new TextDecoder('utf-16le')
            .decode(m.HEAPU8.subarray(ptr, ptr + 2 * actual))
            .replace(/\0$/, '')
            .replace(/\r\n?/g, '\n')
        } finally {
          m._free(ptr)
        }
      } finally {
        lib.FPDFText_ClosePage(t)
      }
    })
  }
  function bitmapData(bitmap, width, height, reverse = false) {
    const b = lib.FPDFBitmap_GetBuffer(bitmap),
      stride = lib.FPDFBitmap_GetStride(bitmap),
      fmt = lib.FPDFBitmap_GetFormat(bitmap)
    const comps = [0, 1, 3, 4, 4][fmt]
    check(
      b &&
        comps &&
        stride >= width * comps &&
        lib.FPDFBitmap_GetWidth(bitmap) === width &&
        lib.FPDFBitmap_GetHeight(bitmap) === height,
      'PDF 渲染缓冲区尺寸异常',
    )
    check(b + stride * height <= m.HEAPU8.length, 'PDF 渲染缓冲区已失效')
    if (reverse && fmt === 4 && stride === 4 * width)
      return new Uint8ClampedArray(m.HEAPU8.subarray(b, b + stride * height))
    const rgba = new Uint8ClampedArray(width * height * 4)
    for (let y = 0, p = 0; y < height; y++)
      for (let x = 0, i = b + stride * y; x < width; x++, i += comps) {
        rgba[p++] = m.HEAPU8[i + (reverse || comps === 1 ? 0 : 2)]
        rgba[p++] = m.HEAPU8[i + (comps === 1 ? 0 : 1)]
        rgba[p++] = m.HEAPU8[i + (reverse && comps !== 1 ? 2 : 0)]
        rgba[p++] = fmt === 4 ? m.HEAPU8[i + 3] : 255
      }
    return rgba
  }
  function render(params = {}) {
    const { page: index = 1, image } = params
    return pageJob(index, (page) => {
      const refs = [],
        item = pageDescription(page, index, refs)
      const { width, height, bounds, resolution } = renderSize(item, params)
      let bitmap = 0,
        restore
      try {
        if (image != null) {
          const o = refs[image - 1]
          check(lib.FPDFPageObj_GetMatrix(o, temp), '无法读取 PDF 置入图像矩阵')
          const old = Array.from(m.HEAPF32.slice(temp / 4, temp / 4 + 6))
          restore = () => lib.FPDFImageObj_SetMatrix(o, ...old)
          check(lib.FPDFImageObj_SetMatrix(o, width, 0, 0, height, 0, 0), '无法重设 PDF 图像采样矩阵')
          bitmap = lib.FPDFImageObj_GetRenderedBitmap(doc, page, o)
          check(bitmap, 'PDF 内嵌图像无法解码')
        } else {
          restore = () => lib.FPDFPage_SetCropBox(page, ...item.boxes.crop)
          lib.FPDFPage_SetCropBox(page, ...bounds)
          bitmap = lib.FPDFBitmap_Create(width, height, 1)
          check(bitmap, 'PDF 页面过大或内存不足')
          lib.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0)
          const flags = 0x10 | (params.annotations ? 1 : 0) | (params.antialias === false ? 0x7000 : 0)
          lib.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, flags)
        }
        const data = bitmapData(bitmap, width, height, image == null)
        if (params.white)
          for (let i = 0; i < data.length; i += 4) {
            const a = data[i + 3] / 255
            for (let c = 0; c < 3; c++) data[i + c] = Math.round(255 - (255 - data[i + c]) * a)
            data[i + 3] = 255
          }
        return {
          width,
          height,
          resolution,
          data,
          page: index,
          image,
          pages: count,
          box: image ? undefined : params.box || 'crop',
        }
      } finally {
        restore?.()
        if (bitmap) lib.FPDFBitmap_Destroy(bitmap)
      }
    })
  }
  return { summary, info, render, text: readText, close }
}
