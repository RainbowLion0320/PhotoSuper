import { zipSync, strToU8 } from 'fflate'
import { exportName, scaleForExport } from './bulk-export.js'
import { rasterOutput, embedProfile } from './color-export.js'
import { displayCanvas } from './color-view.js'
import { check } from './surface.js'
import { proofSheet } from './proof-sheet.js'
import { renderDocument, saveDocument, snapshot } from './document.js'
import { verifySaved } from './audit.js'
import { compileAction } from './action-sequence.js'

// Read, edit a detached copy, save and reopen every job before publishing
// a single archive. Retain thumbnails, never all decoded documents.
export async function actionBatch(action, jobs, options, { load, apply, encode, progress }) {
  const { allowFiles = false, acknowledge = false } = options
  return documentBatch(action.name, jobs, options, {
    load,
    encode,
    progress,
    build: async (doc, job) => {
      const compiled = compileAction(
        action,
        doc,
        { params: job.params, targets: job.targets, active: job.active, acknowledge },
        { allowFiles },
      )
      const edited = await apply(doc, compiled.ops, job)
      return { edited, steps: compiled.positions.length, bindings: compiled.bindings }
    },
  })
}
export async function documentBatch(title, jobs, options, { load, build, encode, progress }) {
  const { format = 'layered', maxSize, dryRun = false } = options
  check(jobs.length >= 1 && jobs.length <= 256, '批次需要 1 至 256 个任务')
  const native = ['layered', 'psd', 'psb'].includes(format)
  check(native || ['png', 'jpg', 'webp'].includes(format), '请选择分层或图像格式')
  check(!maxSize || !native, '分层稿请通过图像大小操作缩放')
  const files = [],
    cards = [],
    entries = {}
  let length = 0
  for (const [index, job] of jobs.entries()) {
    await progress?.(index, jobs.length)
    try {
      const { doc, inputSha256, name } = await load(job, index)
      const { edited, steps, bindings, textLayout } = await build(snapshot(doc), job)
      const layered = saveDocument(edited, {
        psb: native && format !== 'layered' ? format === 'psb' : undefined,
      })
      const checked = verifySaved(edited, layered)
      const ext = format === 'layered' ? (checked.psb ? 'psb' : 'psd') : format
      const filename = exportName(job.name || name, index, ext)
      const display = renderDocument(checked)
      let bytes = layered,
        width = checked.width,
        height = checked.height
      if (!native) {
        const { canvas, profile } = rasterOutput(checked, scaleForExport(display, format, maxSize))
        width = canvas.width
        height = canvas.height
        const bitmap = await encode(canvas, format)
        bytes = embedProfile(bitmap, profile, canvas.width, canvas.height)
      }
      check(bytes?.length > 0, '导出失败')
      length += bytes.length
      check(length <= 512 * 1024 * 1024, '批处理输出超过 512 MiB，请分批处理')
      if (!dryRun) entries[filename] = bytes
      const { mode, depth } = checked
      const small = scaleForExport(display, 'png', jobs.length > 50 ? 220 : 420)
      const preview = displayCanvas(checked, small)
      cards.push({
        name: filename,
        comment: width + ' × ' + height + '  ·  ' + mode + ' / ' + depth,
        image: preview,
      })
      files.push({
        name: filename,
        bytes: bytes.length,
        width,
        height,
        mode,
        depth,
        inputSha256,
        steps,
        bindings,
        ...(textLayout?.length ? { textLayout } : {}),
      })
    } catch (error) {
      throw Object.assign(Error('批次第 ' + (index + 1) + ' 项 · ' + error.message), {
        code: error.code || 'BATCH_FAILED',
      })
    }
  }
  await progress?.(jobs.length, jobs.length)
  const sheet = proofSheet(cards, 1.45, (item) => item.image)
  const manifest = { action: title, format, files, ...(options.keep ? { keep: options.keep } : {}) }
  if (dryRun) return { manifest, sheet, cards }
  entries['index.png'] = await encode(sheet, 'png')
  entries['report.json'] = strToU8(JSON.stringify(manifest, null, 2))
  return { manifest, sheet, cards, archive: zipSync(entries, { level: 0, mtime: new Date(2000, 0, 1) }) }
}
