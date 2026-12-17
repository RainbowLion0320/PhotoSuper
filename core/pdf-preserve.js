// A Photoshop PDF may have JPEG tiles, outlines or embedded fonts on the
// visible page. Retain that display graph only for a pixel-identical edit.
// No annotations, forms, catalog actions, previous revisions or external
// files are copied into a rebuilt document.
import { pdfSource } from './pdf-layers.js'
import { pdfObjects } from './pdf-objects.js'
import { scanPSD } from './preserve.js'
import { resources } from './resources.js'
import { check } from './surface.js'
import { dec } from './pdf-writer.js'
import { zlibSync } from 'fflate'

const equal = (a, b) => a === b || (a && b && a.length === b.length && a.every((v, i) => v === b[i]))
export function originalPage(doc, source, s, o) {
  const input = pdfSource(doc)
  if (
    !input ||
    !o.layers ||
    o.preservePage === false ||
    o.searchable ||
    o.clip ||
    o.marks ||
    o.bleed ||
    o.resolution ||
    o.srgb ||
    o.spots ||
    o.compression !== 'zip'
  )
    return
  const origin = doc.original,
    old = scanPSD(origin)
  if (['width', 'height', 'mode', 'depth', 'channels', 'hasMergedAlpha'].some((k) => s[k] !== old[k])) return
  if (!equal(origin.subarray(old.composite), source.subarray(s.composite))) return
  const a = resources(origin, old),
    b = resources(source, s)
  for (const id of [1005, 1039, 1041, 1045, 1053, 1077, 2999]) {
    if (!equal(a.find((r) => r.id === id)?.payload, b.find((r) => r.id === id)?.payload)) return
  }
  const pdf = pdfObjects(input),
    page = pdf.page(doc.pdf.page - 1)
  if (!page.Resources || !page.Contents) return
  return { pdf, page }
}
function name(s) {
  let result = '/'
  for (const c of s) {
    const b = c.charCodeAt(0)
    result += b < 33 || b > 126 || '#%()/<>[]{}'.includes(c) ? '#' + b.toString(16).padStart(2, '0') : c
  }
  return result
}
// Some readers render native 16-bit TIFF-predicted XObjects as black
// or blank pages. Rewrap just these sample streams in plain Flate when
// copying an edited PDF. Leave page operators, fonts and masks in place.
function compatibleStream(pdf, image) {
  const { get } = pdf
  if (get(image.Subtype) !== '/Image' || get(image.BitsPerComponent) !== 16) return
  const single = (value) => {
    const resolved = get(value)
    return Array.isArray(resolved) && resolved.length === 1 ? get(resolved[0]) : resolved
  }
  if (!['/FlateDecode', '/Fl'].includes(single(image.Filter))) return
  const params = single(image.DecodeParms)
  if (params?.Predictor !== 2 || params.BitsPerComponent !== 16) return
  const w = get(image.Width),
    h = get(image.Height),
    n = params.Colors ?? 1
  const size = w * h * n * 2
  if (
    !(
      Number.isSafeInteger(w) &&
      w > 0 &&
      w === params.Columns &&
      Number.isSafeInteger(h) &&
      h > 0 &&
      Number.isInteger(n) &&
      n >= 1 &&
      n <= 56 &&
      size <= 512 * 1048576
    )
  )
    return
  const data = pdf.stream(image, size)
  check(data.length === size, 'PDF 16 位绘图图像大小不匹配')
  const clean = { ...image }
  delete clean.DecodeParms
  return { image: clean, bytes: zlibSync(data, { level: 5 }) }
}

export function copyPageGraphics(w, { pdf, page }) {
  const copied = new Map()
  let items = 0,
    streamBytes = 0
  function encode(v, depth = 0) {
    check(depth <= 80 && ++items < 300000, 'PDF 页面绘图资源太复杂，请改用重新渲染')
    const id = pdf.reference(v)
    if (id != null) {
      if (copied.has(id)) return copied.get(id)
      const o = pdf.get(v),
        ref = w.reserve()
      copied.set(id, ref)
      if (pdf.isStream(o)) {
        check(!o.F && !o.FFilter && !o.FDecodeParms, '不复制外部 PDF 绘图资源')
        const normalized = compatibleStream(pdf, o)
        const bytes = normalized?.bytes ?? pdf.stream(o, 512 * 1048576, true)
        streamBytes += bytes.length
        check(streamBytes <= 512 * 1048576, '页面绘图数据过大')
        w.object(dict(normalized?.image ?? o, depth + 1, bytes.length), ref, bytes)
      } else w.object(encode(o, depth + 1), ref)
      return ref
    }
    if (v == null) return 'null'
    if (typeof v === 'string') return v[0] === '/' ? name(v.slice(1)) : v
    if (typeof v === 'boolean') return String(v)
    if (typeof v === 'number') return dec(v)
    if (Array.isArray(v)) return '[' + v.map((t) => encode(t, depth + 1)).join(' ') + ']'
    return dict(v, depth + 1)
  }
  function dict(o, depth, length) {
    const list = []
    for (const [key, v] of Object.entries(o)) {
      if (
        [
          'AA',
          'OpenAction',
          'JS',
          'JavaScript',
          'Launch',
          'Metadata',
          'PieceInfo',
          'AF',
          'EmbeddedFiles',
          'RichMediaContent',
        ].includes(key)
      )
        continue
      if (length != null && key === 'Length') continue
      if (key === 'Type')
        check(
          !['/Action', '/Page', '/Pages', '/Catalog', '/Filespec'].includes(pdf.get(v)),
          '页面绘图含非图像资源，请改用重新渲染',
        )
      list.push(name(key) + ' ' + encode(v, depth + 1))
    }
    if (length != null) list.push('/Length ' + length)
    return '<<' + list.join(' ') + '>>'
  }
  const fields = []
  for (const key of [
    'MediaBox',
    'ArtBox',
    'TrimBox',
    'CropBox',
    'BleedBox',
    'UserUnit',
    'Rotate',
    'Resources',
    'Contents',
    'Group',
  ]) {
    if (page[key] != null) fields.push('/' + key + ' ' + encode(page[key]))
  }
  return fields
}
