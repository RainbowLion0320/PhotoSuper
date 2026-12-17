// Coordinates use PDF points before rotation. Image and page numbers
// exposed in the editor and CLI are one-based.
export const pdfBoxes = {
  crop: '裁切框',
  media: '媒体框',
  bleed: '出血框',
  trim: '裁切成品框',
  art: '作品框',
  bounding: '内容边界',
}
export const pdfError = (condition, message) => {
  if (!condition) throw Error(message)
}

export function renderSize(item, params = {}) {
  const { image, box = 'crop', resolution = 144, constrain = true } = params
  pdfError(
    Number.isFinite(resolution) && resolution >= 1 && resolution <= 32000,
    'PDF 分辨率应在 1 到 32000 之间',
  )
  let width, height, bounds
  if (image != null) {
    const selected = item.images[image - 1]
    pdfError(selected && Number.isInteger(image) && image > 0, 'PDF 内图像编号无效')
    width = selected.width
    height = selected.height
  } else {
    pdfError(Object.hasOwn(pdfBoxes, box), '未知 PDF 边界框')
    bounds = item.boxes[box] || item.boxes.crop
    const [left, bottom, right, top] = bounds
    width = ((right - left) * resolution) / 72
    height = ((top - bottom) * resolution) / 72
    if (item.rotation % 180) [width, height] = [height, width]
  }
  pdfError(
    [width, height].every((n) => Number.isFinite(n) && n > 0),
    'PDF 页面或图像尺寸无效',
  )
  for (const n of [params.width, params.height, params.maxEdge])
    if (n != null) pdfError(Number.isInteger(n) && n >= 1 && n <= 16384, 'PDF 输出边长应在 1–16384 像素内')
  if (params.width && params.height && !constrain) {
    width = params.width
    height = params.height
  } else if (params.width || params.height) {
    const scale = Math.min((params.width || Infinity) / width, (params.height || Infinity) / height)
    width *= scale
    height *= scale
  }
  if (params.maxEdge && Math.max(width, height) > params.maxEdge) {
    const factor = params.maxEdge / Math.max(width, height)
    width *= factor
    height *= factor
  }
  width = Math.max(1, Math.round(width))
  height = Math.max(1, Math.round(height))
  pdfError(
    width <= 16384 && height <= 16384 && width * height <= 40000000,
    'PDF 图像超过 16384 px 或 4000 万像素，请降低分辨率或缩小尺寸',
  )
  return { width, height, bounds, resolution }
}

export function pageNumbers(value, count, limit = 32) {
  const list = new Set()
  const add = (n) => {
    pdfError(n > 0 && n <= count, '可用页码为 1–' + count)
    list.add(n)
    pdfError(list.size <= limit, limit === 1 ? '本次只能选一页' : '请分批打开，每批最多 ' + limit + ' 页')
  }
  pdfError(typeof value === 'string' && value.length <= 640, '页码范围过长')
  for (const part of value.split(/[,，、]/)) {
    const m = part.match(/^\s*(\d+)\s*(?:[-–—]\s*(\d+)\s*)?$/)
    pdfError(m, '请输入页码或范围，如 1,3-6')
    const a = +m[1],
      b = +(m[2] || m[1])
    add(a)
    for (let n = a; n !== b; ) {
      n += a < b ? 1 : -1
      add(n)
    }
  }
  return [...list]
}
