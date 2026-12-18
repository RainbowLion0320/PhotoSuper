// Keep the document, preview surfaces and checksums off the UI thread.
// The caller acknowledges each block before another is allowed in flight.
import { archiveHash } from './archive-hash.js'
import { localFace } from './local-fonts.js'
import { bindPreviewFont } from '../core/text-style.js'
import { migrateProjects } from '../core/project-migration.js'
import { iccFile } from '../core/color-profile.js'
import { pngCanvas } from '../core/png-input.js'
import { isJpeg, jpegCanvas } from '../core/jpeg-input.js'
import { check, surface } from '../core/surface.js'

async function decode(bytes, format) {
  if (format === 'png') return pngCanvas(bytes)
  if (isJpeg(bytes)) return jpegCanvas(bytes)
  const bitmap = await createImageBitmap(new Blob([bytes]))
  try {
    const c = surface(bitmap.width, bitmap.height)
    c.getContext('2d').drawImage(bitmap, 0, 0)
    return c
  } finally {
    bitmap.close()
  }
}

const restore = ({ file, relativePath }) => ({
  name: file.name,
  size: file.size,
  lastModified: file.lastModified,
  relativePath,
  slice: (start, end) => file.slice(start, end),
  arrayBuffer: () => file.arrayBuffer(),
})

export async function migrateWorker({
  projects,
  assets,
  preset,
  previews,
  rebuildPreviews,
  restoreText,
  protectAdjustments,
  press,
  dry,
  pdfReader,
}) {
  if (pdfReader) self.__PHOTOSUPER_PDF_WORKER__ = pdfReader
  let filled = 0,
    buffer
  async function flush() {
    if (!filled) return
    const block = buffer.subarray(0, filled)
    await new Promise((resolve, reject) => {
      self.onmessage = ({ data }) => (data.received ? resolve() : reject(Error('迁移包写入中断')))
      self.postMessage({ block }, [buffer.buffer])
    })
    buffer = null
    filled = 0
  }
  async function write(data) {
    for (let offset = 0; offset < data.length; ) {
      buffer ||= new Uint8Array(3 * 1024 * 1024)
      const count = Math.min(buffer.length - filled, data.length - offset)
      buffer.set(data.subarray(offset, offset + count), filled)
      filled += count
      offset += count
      if (filled === buffer.length) await flush()
    }
  }
  async function checkFonts(usage) {
    const found = await new Promise((resolve, reject) => {
      self.onmessage = ({ data }) =>
        data.checks ? resolve(data.checks) : reject(Error('未收到本机字体信息'))
      self.postMessage({ usage })
    })
    for (const [name, info] of found) {
      if (info.status === 'exact') {
        if (!(await localFace(name, info.face))) info.unbound = true
      } else if (info.status === 'family') bindPreviewFont(name, info.family)
    }
    return found
  }
  const report = await migrateProjects(
    projects.map(restore),
    {
      assets: assets.map(restore),
      preset,
      previews,
      rebuildPreviews,
      restoreText,
      protectAdjustments,
      workingProfile: press && iccFile(press),
    },
    {
      checkFonts,
      digest: await archiveHash(),
      write: dry ? undefined : write,
      progress: (progress) => self.postMessage({ progress }),
      row: (row) => self.postMessage({ row }),
      decode,
    },
  )
  await flush()
  check(report.files.length, '未读取到文稿')
  self.postMessage({ report })
}
