import { imageDocument, openDocument, renderDocument } from '../core/document.js'
import { animatedDocument } from '../core/animation-io.js'
import { attachRasterInfo } from '../core/info-raster.js'
import { photoCamera } from '../core/photo-sources.js'
import { cameraExposure } from '../core/hdr-response.js'
import { assetFormat } from '../core/smart.js'
import { isCameraFile } from '../core/raw-options.js'
import { developedDocument } from '../core/raw-record.js'
import { pdfPath, importPdf } from '../core/pdf-import.js'
import { displayCanvas } from '../core/color-view.js'
import { check } from '../core/surface.js'
import { rawJobs } from './raw-jobs.js'
import { printFile } from './eps-panel.js'
import { decodeEmbedded } from './smart-tools.js'

export async function photoFile(file, options = {}, signal) {
  const name = file.name
  check(file.size && file.size <= 512 * 1024 * 1024, '文件过大或为空 · ' + name)
  const bytes = new Uint8Array(await file.arrayBuffer())
  if ((await printFile(file)) || /\.(ps[bd]|psdt|pdd|tiff?|exr|hdr|pic|pfm)$/i.test(name))
    return { name, bytes, doc: openDocument(bytes) }
  if (pdfPath(name)) return { name, doc: await importPdf(bytes, name) }
  if (isCameraFile(name)) {
    const jobs = rawJobs()
    const settings =
      options.method === 'hdr'
        ? { tone: 'linear', depth: 32, embedOriginal: !!options.smart }
        : { embedOriginal: !!options.smart }
    signal?.throwIfAborted()
    signal?.addEventListener('abort', jobs.close, { once: true })
    try {
      const { pixels, info } = await jobs.run({ bytes }, { kind: 'final', sourceId: 1, settings })
      const doc = developedDocument(pixels, settings, { filename: name, bytes })
      return {
        doc,
        name,
        raw: file,
        camera: info,
        rawKey: (options.method === 'hdr') + '/' + !!options.smart,
      }
    } finally {
      signal?.removeEventListener('abort', jobs.close)
      jobs.close()
    }
  }
  const kind = assetFormat({ data: bytes })
  check(['gif', 'jpg', 'png', 'webp'].includes(kind), '无法读取这张照片 · ' + name)
  const stem = name.replace(/\.[^.]+$/, '')
  const animation = ['gif', 'png'].includes(kind) && (await animatedDocument(bytes, stem, decodeEmbedded))
  const doc = animation || imageDocument(await decodeEmbedded(bytes, kind), stem)
  return { name, doc: attachRasterInfo(doc, bytes), bytes }
}
export function preparePhoto(row) {
  const camera = photoCamera(row)
  const screen = displayCanvas(row.doc, renderDocument(row.doc))
  return { ...row, camera, screen, metadata: cameraExposure(camera) }
}
