import { rasterOutput, embedProfile } from './color-export.js'
import { outputSlices, sliceRegion, renderSlice, slicePage } from './slice-export.js'
import { boardLayers } from './artboard-guides.js'
import { renderBoard, boardDocument } from './artboard-export.js'
import { videoRange } from './timeline.js'
import { frameItems } from './frames.js'
import { zipSync } from 'fflate'
import { check, surface } from './surface.js'
import { snapshot, applyOperation, renderDocument, saveDocument } from './document.js'
import { verifySaved } from './audit.js'

export const exportGroups = ['comps', 'frames', 'artboards', 'slices']
export const outputTypes = ['png', 'jpg', 'webp', 'psd', 'psb']
export function exportName(raw, index, extension) {
  check(outputTypes.includes(extension), '不支持的导出格式')
  const name = String(raw || '')
    .normalize('NFC')
    .replace(/[\\/:?*"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '_')
    .replace(/^\.+/, '')
    .trim()
  return (
    String(index + 1).padStart(3, '0') +
    '-' +
    (Array.from(name)
      .slice(0, 55)
      .join('')
      .replace(/[ .]+$/, '') || 'Untitled') +
    '.' +
    extension
  )
}
export function groupItems(d, group, params = {}) {
  if (group === 'slices') return outputSlices(d, params)
  if (group === 'frames' && d.videoMode) {
    const r = videoRange(d)
    check(r.count <= 4096, '请缩短工作区域，单次最多导出 4096 帧')
    return Array.from({ length: r.count }, (_, i) => ({
      index: i,
      name: r.at(i).toFixed(5) + 's',
      time: r.at(i),
    }))
  }
  if (group === 'frames') return frameItems(d)
  if (group === 'artboards') return boardLayers(d).map((l) => ({ id: l.id, name: l.name }))
  if (group === 'comps') return d.layerComps?.list || []
  throw Error('未识别的导出项目')
}
export function scaleForExport(canvas, format, maxSize) {
  const ratio = Math.min(1, (maxSize || Infinity) / Math.max(canvas.width, canvas.height))
  if (ratio === 1 && format !== 'jpg') return canvas
  const c = surface(
    Math.max(1, Math.round(canvas.width * ratio)),
    Math.max(1, Math.round(canvas.height * ratio)),
  )
  const ctx = c.getContext('2d')
  if (format === 'jpg') {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
  }
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(canvas, 0, 0, c.width, c.height)
  return c
}
export async function exportGroup(d, params, encode, progress) {
  const { group, format = 'png', maxSize } = params
  const slicing = group === 'slices'
  const list = groupItems(d, group, params)
  check(slicing || !(params.includeAuto || params.html || params.sliceIds), '请选择切片导出')
  check(list.length > 0 && list.length <= 4096, '请先添加要导出的项目，单次最多 4096 个')
  const layered = ['psd', 'psb'].includes(format)
  check(outputTypes.includes(format), '不支持的导出格式')
  if (layered) check(!maxSize, '分层导出需要与原稿的尺寸一致')
  check(!layered || !params.html, '网页只能使用图像格式')
  const merged = slicing && !layered ? renderDocument(d) : null
  const entries = {},
    files = []
  let length = 0
  for (const [i, item] of list.entries()) {
    await progress?.(i, list.length, item)
    if (slicing && item.type === 'noImage') continue
    const name = exportName(item.name, i, format)
    const doc = group === 'artboards' && layered ? boardDocument(d, item.id) : snapshot(d)
    if (slicing && layered) applyOperation(doc, { op: 'crop', ...sliceRegion(d, item), deletePixels: false })
    if (group === 'frames' && d.videoMode)
      applyOperation(doc, { op: 'timeline', action: 'seek', time: item.time })
    else if (group === 'frames') applyOperation(doc, { op: 'frame', action: 'apply', index: item.index })
    if (group === 'comps') applyOperation(doc, { op: 'comp', action: 'apply', compId: item.id })
    let bytes
    if (layered) {
      bytes = saveDocument(doc, { psb: format === 'psb' })
      verifySaved(doc, bytes)
    } else {
      const { canvas, profile } = rasterOutput(
        doc,
        scaleForExport(
          slicing
            ? renderSlice(d, item.id, merged)
            : group === 'artboards'
              ? renderBoard(d, item.id)
              : renderDocument(doc),
          format,
          maxSize,
        ),
      )
      const encoded = await encode(canvas, format)
      bytes = embedProfile(encoded, profile, canvas.width, canvas.height)
    }
    check(bytes?.length, '没有可导出的图像')
    length += bytes.length
    check(length <= 512 * 1024 * 1024, '素材包超过 512 MiB，请缩小尺寸或单独导出')
    entries[name] = bytes
    files.push({ name, id: item.id, bytes: bytes.length })
  }
  if (slicing && params.html) {
    const name = 'index.html',
      bytes = slicePage(d, list, files)
    check(length + bytes.length <= 512 * 1024 * 1024, '网页素材包超过 512 MiB')
    entries[name] = bytes
    files.push({ name, bytes: bytes.length })
  }
  await progress?.(list.length, list.length)
  return { files, bytes: zipSync(entries, { level: 0, mtime: new Date(2000, 0, 1) }) }
}
