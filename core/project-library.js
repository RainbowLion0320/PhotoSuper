import { largeIndex, largeInfo } from './large-index.js'
import { requiresWindow } from './psd-header.js'
import { photoshopPath } from './project-path.js'
import { fileSource, readRange, cancelled } from './large-source.js'
import { readWindow } from './large-window.js'
import { readThumbnail, thumbnailBytes, thumbIds } from './thumbnail.js'
import { openDocument, renderDocument } from './document.js'
import { displayCanvas } from './color-view.js'
import { migrationReport } from './migration.js'
import { check, surface } from './surface.js'
import { isPdf } from './pdf-objects.js'
import { isTiff } from './tiff-ifd.js'

export const nativeProject = (f) => photoshopPath(f.name)
export const projectFile = (f) => (nativeProject(f) || /\.(?:tiff?|pdf)$/i.test(f.name)) && !f.name.startsWith('._')
export const relativeName = (f) => {
  const name = f.webkitRelativePath || f.name
  return /^[\\/]|^[a-z]:|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(name) ? f.name : name
}

// Retain only small, serializable fields. In particular do not retain the
// header buffers, linked source paths, text content or absolute filenames.
export async function indexProject(file, signal) {
  if (!nativeProject(file)) {
    check(file.size <= 512 * 1024 * 1024, '文件超过 512 MiB')
    const bytes = new Uint8Array(await file.arrayBuffer())
    cancelled(signal)
    return containerProject(bytes)
  }
  const index = await largeIndex(fileSource(file), signal)
  const { format, bytes, width, height, mode, depth, channels, composite, layerCount, ambiguous, layers } =
    largeInfo(index, 0, 8)
  const counts = { text: 0, smart: 0, mask: 0, group: 0 }
  let expanded = 0
  for (const r of index.records) {
    if (r.divider === 3) continue
    if (r.divider) counts.group++
    if (r.keys.includes('TySh')) counts.text++
    if (r.keys.some((k) => ['SoLd', 'SoLE', 'PlLd'].includes(k))) counts.smart++
    if (r.channels.some((c) => c.id === -2 && c.length > 2)) counts.mask++
    expanded += Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top) * 4 * Math.max(depth / 8, 1)
  }
  const preview = thumbIds.map((id) => index.assets.find((a) => a.standard && a.id === id &&
    a.length >= 28 && a.length <= 4 * 1024 * 1024 + 28)).find(Boolean)
  const large = requiresWindow(index, bytes)
  return {
    format, bytes, width, height, mode, depth, channels, composite, layerCount, ambiguous, counts,
    large, heavy: large || expanded > 500 * 1024 * 1024,
    layers: layers.map(({ name, index, text, smart, group, visible }) => ({
      name: name.slice(0, 180), index, text, smart, group, visible,
    })),
    preview: preview && { id: preview.id, start: preview.data, size: preview.length },
  }
}

export async function previewProject(file, info, signal, explicit = false) {
  if (info.poster) {
    if (!explicit) return { ...readThumbnail(info.poster), embedded: false }
    return readThumbnail(containerProject(new Uint8Array(await file.arrayBuffer()), 840).poster)
  }
  const source = fileSource(file)
  if (info.preview && !explicit) {
    const { id, start, size } = info.preview
    try {
      return { ...readThumbnail(await readRange(source, start, size, signal), id), embedded: true }
    } catch {
      cancelled(signal)
    }
  }
  if (!info.composite || (!explicit && (info.heavy || info.bytes > 32 * 1024 * 1024))) return
  const s = await largeIndex(source, signal)
  const { bytes } = await readWindow(s, { maxSize: explicit ? 840 : 240 }, signal)
  cancelled(signal)
  const doc = openDocument(bytes)
  const canvas = displayCanvas(doc, doc.composite || renderDocument(doc))
  const { width, height } = canvas
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height)
  return { width, height, data, embedded: false }
}

// TIFF and PDF keep layers inside a page stream. Only the first page is
// inspected. The regular importer retains control of page selection.
export function containerProject(bytes, limit = 240) {
  check(isPdf(bytes) || isTiff(bytes), '需要 Photoshop PDF 或 TIFF')
  const doc = openDocument(bytes)
  const { width, height, mode, depth } = doc
  const report = migrationReport(doc), { stats } = report
  const meta = doc.pdf || doc.tiff
  const scale = Math.min(1, limit / Math.max(width, height))
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale))
  const ctx = surface(w, h).getContext('2d')
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, w, h)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(doc.composite || renderDocument(doc), 0, 0, w, h)
  const poster = thumbnailBytes(displayCanvas(doc, ctx.canvas).getContext('2d').getImageData(0, 0, w, h))
  return {
    format: doc.pdf ? 'PDF' : 'TIFF', bytes: bytes.length, width, height, mode, depth,
    composite: true, layerCount: stats.layers, page: 1, pages: meta.pages || 1, layered: meta.layered,
    counts: { text: stats.text, smart: report.layers.filter((l) => l.type === 'smart').length,
      mask: stats.masks, group: stats.groups },
    layers: report.layers.slice(0, 8).map(({ name, type, visible }) => ({
      name: name.slice(0, 180), text: type === 'text', smart: type === 'smart', group: type === 'group', visible,
    })),
    poster,
  }
}

export function inspectProject(bytes) {
  const doc = openDocument(bytes)
  const { stats, profile, editable, warnings, fonts, assets } = migrationReport(doc)
  const { linked, embedded, unavailable, protected: protectedLayers } = stats
  return { profile, editable, warnings, linked, embedded, unavailable, protectedLayers, fonts, assets }
}

export function checkProject(row) {
  const info = row.info, audit = row.audit
  if (row.error || row.auditError) return 'error'
  if (!info) return 'pending'
  if (info.heavy) return 'large'
  if (row.file?.migration?.review || !info.composite || info.ambiguous || audit && (!audit.editable || audit.unavailable ||
    audit.linked || audit.protectedLayers || audit.fonts.some((f) => f.status !== 'exact'))) return 'review'
  return audit ? 'checked' : 'indexed'
}
export function libraryReport(rows) {
  check(rows.length > 0, '请选择 PSD 或 PSB 文件')
  const fonts = new Map()
  const files = rows.map((row) => {
    const { file, info, error, audit, auditError } = row
    const { preview, poster, ...details } = info || {}
    for (const f of audit?.fonts || []) {
      if (!fonts.has(f.name)) fonts.set(f.name, { name: f.name, status: f.status, files: 0, layers: 0 })
      const ref = fonts.get(f.name)
      ref.files++
      ref.layers += f.ids.length
    }
    return { file: relativeName(file), status: checkProject(row), ...details,
      thumbnail: !!preview, error, inspection: audit, inspectionError: auditError }
  })
  return { schema: 'PhotoSuper.library/1', files, fonts: [...fonts.values()] }
}
