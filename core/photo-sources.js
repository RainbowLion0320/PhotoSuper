import { emptyDocument, applyOperation, saveDocument, renderDocument } from './document.js'
import { renderPrecise } from './compositor.js'
import { check, dimensions } from './surface.js'
import { assetFormat, cleanFilename } from './smart.js'
import { fileInfo } from './file-info.js'
import { sourceProfile, transformCanvas } from './color-view.js'
import { profileOf, sceneProfile } from './color-profile.js'
import { tintCanvas } from './duotone.js'
import { samplePlan } from './mode-samples.js'
import { rawFrame, pixelsToCanvas } from './field-pixels.js'
import { straightData, attachData } from './precision.js'
import { sampleType } from './channel-bytes.js'

export function photoDocument(width, height, depth, profile, resolution, psb = false) {
  dimensions(width, height)
  const doc = emptyDocument(width, height)
  Object.assign(doc, { resolution, depth, profile: sceneProfile(profile, depth), profileChanged: true, psb: !!psb })
  return doc
}
export function mergedPhoto(doc) {
  const repaired = doc.compositeIncomplete || doc.versionInfo?.hasRealMergedData === false
  const src = repaired ? { ...doc, recompose: true } : doc
  if (src.duotone) return tintCanvas(src.duotone, renderDocument(src))
  if (src.depth <= 8) return renderDocument(src)
  return pixelsToCanvas(renderPrecise(src))
}
// Use the same ICC and tone-mapping semantics as Image > Mode, without
// flattening a PSD on disk or re-encoding its layer and resource records.
export function recodePhoto(canvas, from, depth, profile, tone = {}) {
  if (from === depth) return canvas
  const p = straightData(canvas) || rawFrame(canvas, from)
  const { width, height } = p,
    n = width * height
  const In = sampleType(from),
    Out = sampleType(depth)
  const planes = Array.from({ length: 4 }, () => new In(n))
  for (let i = 0, j = 0; i < n; i++, j += 4) for (let c = 0; c < 4; c++) planes[c][i] = p.data[j + c]
  const plan = samplePlan({ mode: 'RGB', depth: from, profile }, { mode: 'RGB', depth, profile }, tone)
  const colors = plan.colors(planes.slice(0, 3), width, height, { alpha: planes[3] })
  colors.push(plan.coverage(planes[3]))
  const data = new Out(n * 4)
  for (let i = 0, j = 0; i < n; i++, j += 4) for (let c = 0; c < 4; c++) data[j + c] = colors[c][i]
  const pixels = { data, width, height }
  return attachData(pixelsToCanvas(pixels), pixels)
}
export function photoCanvas(doc, depth, profile = profileOf('srgb'), tone) {
  const from = doc.duotone ? profileOf('srgb') : sourceProfile(doc)
  const old = doc.duotone ? 8 : Math.max(doc.depth, 8)
  const canvas = transformCanvas(mergedPhoto(doc), old, from, profile)
  return recodePhoto(canvas, old, depth, profile, tone)
}
export function photoAsset(row, name) {
  // A PSD opened as a tab may already have been edited. A supplied file
  // payload is used only by the fresh file loaders, never by open tabs.
  const src = row.bytes
  const kind = src && assetFormat({ data: src })
  if (
    ['png', 'jpg', 'webp', 'psd', 'psb'].includes(kind) ||
    (kind === 'tif' && !row.page && /\.tiff?$/i.test(name))
  )
    return { data: src, filename: name }
  const data = saveDocument(row.doc)
  const ext = assetFormat({ data })
  return { data, filename: name.replace(/\.[^.]+$/, '').slice(0, 245) + '.' + ext }
}
export function photoCamera(row) {
  if (row.camera) return row.camera
  return fileInfo(row.doc).camera
}
export function photoSources(rows, options = {}) {
  check(Array.isArray(rows) && rows.length >= 2 && rows.length <= 64, '请选择 2 到 64 张照片')
  const hdr = options.method === 'hdr'
  const native = Math.max(8, ...rows.map((row) => row.doc.depth))
  const depth = hdr ? native : (options.depth ?? native)
  check([8, 16, 32].includes(depth), '请选择 8、16 或 32 位通道')
  const width = Math.max(...rows.map((row) => row.doc.width)),
    height = Math.max(...rows.map((row) => row.doc.height))
  const profile = profileOf(options.profile ?? 'srgb')
  check(profile.mode === 'RGB', '请选择 RGB 工作空间')
  const doc = photoDocument(width, height, depth, profile, rows[0].doc.resolution || 72, options.psb)
  const sources = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i],
      input = row.doc
    const name = cleanFilename(row.name || '照片 ' + (i + 1)).slice(0, 255)
    const source = { width: input.width, height: input.height, depth: input.depth, mode: input.mode, name }
    try {
      const canvas = photoCanvas(input, depth, profile)
      const props = options.smart
        ? { op: 'placeSmart', ...photoAsset(row, name), resolution: input.resolution, fit: false }
        : { op: 'image' }
      const x = options.center ? Math.round((width - input.width) / 2) : 0,
        y = options.center ? Math.round((height - input.height) / 2) : 0
      const id = applyOperation(doc, { ...props, name, canvas, x, y })
      check(id === i + 1, '照片顺序发生变化')
      sources.push({ ...source, id })
    } catch (e) {
      throw Error('「' + name + '」' + e.message)
    }
  }
  return { doc, sources }
}
