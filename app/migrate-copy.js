import { installedFaces, matchLocalFonts } from './local-fonts.js'
import { checkCoverage } from '../core/font-coverage.js'
import { saveWorkerURL } from './background-save.js'
import { decodeEmbedded } from './smart-tools.js'
import { pdfReaderSource } from './pdf-reader.js'
import { migrateProjects } from '../core/project-migration.js'
import { cancelled } from '../core/large-source.js'
import { check } from '../core/surface.js'

async function fontChecks(usage, signal) {
  const names = [...usage.keys()]
  const matches = await matchLocalFonts(names, signal)
  const { catalog } = await installedFaces().catch(() => ({}))
  const host = window.photoSuperWindows || window.photoSuperMac
  const canTest = new Map()
  for (const [name, info] of matches) {
    info.face = catalog?.get(name)
    if (info.status === 'exact') canTest.set(name, usage.get(name))
  }
  if (host?.fontMissing) {
    const coverage = await checkCoverage(canTest, (name, chars) => host.fontMissing(name, chars), signal)
    for (const [name, { checked, missing, byLayer }] of coverage)
      Object.assign(matches.get(name), { checked, missing, byLayer })
  }
  cancelled(signal)
  return matches
}

const pack = (file) => ({ file, relativePath: file.webkitRelativePath || file.relativePath || file.name })
export async function migrationWorker(message, { signal, write, progress, row }) {
  cancelled(signal)
  const url = saveWorkerURL()
  let worker, stop
  try {
    worker = new Worker(url)
    return await new Promise((resolve, reject) => {
      stop = () => reject(new DOMException('已停止迁移', 'AbortError'))
      signal.addEventListener('abort', stop, { once: true })
      worker.onmessage = async ({ data }) => {
        try {
          if (data.error) throw Error(data.error)
          if (data.usage) {
            const checks = await fontChecks(data.usage, signal)
            worker.postMessage({ checks })
          }
          if (data.progress) progress(data.progress)
          if (data.row) row(data.row)
          if (data.block) {
            await write(data.block)
            cancelled(signal)
            worker.postMessage({ received: true })
          }
          if (data.report) resolve(data.report)
        } catch (error) {
          reject(error)
        }
      }
      worker.onerror = (e) => {
        e.preventDefault()
        reject(Error(e.message || '迁移进程已退出'))
      }
      worker.onmessageerror = () => reject(Error('无法读取后台迁移结果'))
      worker.postMessage(message)
    })
  } finally {
    signal.removeEventListener('abort', stop)
    worker?.terminate()
    URL.revokeObjectURL(url)
  }
}

export async function migrationCopy(files, settings, hooks) {
  const { signal, dry, download } = hooks
  const name = 'PhotoSuper 迁移文稿.zip'
  const type = 'application/zip'
  const desktop = window.photoSuperWindows || window.photoSuperMac
  const backgroundOK =
    typeof Worker === 'function' &&
    typeof OffscreenCanvas === 'function' &&
    typeof createImageBitmap === 'function' &&
    files.every((f) => f instanceof File)
  const run = (write) => {
    cancelled(signal)
    if (backgroundOK) {
      const { assets, preset, previews, rebuildPreviews, restoreText, protectAdjustments, workingProfile } = settings
      return migrationWorker(
        {
          projects: files.map(pack),
          assets: assets.map(pack),
          preset,
          previews,
          rebuildPreviews,
          restoreText,
          protectAdjustments,
          // Send only the selected space, not the rest of a CSF or a
          // reference document. Rebuild its ICC handles inside the worker.
          press: workingProfile?.bytes.slice(),
          dry: !write,
          pdfReader: assets.some((f) => /\.(pdf|ai)$/i.test(f.name)) ? pdfReaderSource() : undefined,
        },
        { ...hooks, write },
      )
    }
    return migrateProjects(files, settings, {
      ...hooks,
      write,
      decode: decodeEmbedded,
      checkFonts: (usage) => fontChecks(usage, signal),
      pause: () => new Promise((r) => setTimeout(r, 0)),
    })
  }
  if (dry) return run()
  if (desktop?.saveArchive) return desktop.saveArchive(name, run, signal)
  const size = files.reduce((n, f) => n + f.size, 0) + settings.assets.reduce((n, f) => n + f.size, 0)
  if (size > 512 * 1048576 && window.showSaveFilePicker) {
    const handle = await window.showSaveFilePicker({
      suggestedName: name,
      types: [{ description: 'ZIP 迁移包', accept: { [type]: ['.zip'] } }],
      excludeAcceptAllOption: true,
    })
    check(/\.zip$/i.test(handle.name), '请选择 ZIP 文件名')
    const dest = await handle.createWritable()
    let bytes = 0
    try {
      const report = await run(async (part) => {
        await dest.write(part)
        bytes += part.length
      })
      cancelled(signal)
      check(bytes === report.bytes, '写入的迁移包不完整')
      await dest.close()
      return report
    } catch (e) {
      await dest.abort().catch(() => {})
      throw e
    }
  }
  const parts = []
  const report = await run((block) => {
    parts.push(new Blob([block]))
  })
  cancelled(signal)
  const blob = new Blob(parts, { type })
  check(blob.size === report.bytes, '迁移包不完整，请释放磁盘空间再试')
  if (!(await download(name, blob, type))) return null
  return report
}
