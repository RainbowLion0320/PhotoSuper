import { archiveHash } from './archive-hash.js'
import { fileSource, checkedRange, cancelled } from '../core/large-source.js'
import { verifyMigration, memberSource } from '../core/migration-archive.js'
import { check } from '../core/surface.js'
import { migrationWorker } from './migrate-copy.js'
import { icon } from './icons.js'
import { escape } from './ui.js'

function item(archive, entry) {
  const { name, relativePath, size, offset, sha256, review } = entry
  const lastModified = entry.lastModified || archive.lastModified || Date.now()
  const type = 'image/vnd.adobe.photoshop'
  const info = { name: archive.name, sha256, review }
  if (archive instanceof Blob) {
    const result = new File([archive.slice(offset, offset + size)], name, { type, lastModified })
    check(result.size === size, '内存或磁盘空间不足，无法读取迁移包')
    Object.defineProperties(result, {
      webkitRelativePath: { value: relativePath },
      migration: { value: info },
    })
    return result
  }
  // A native large source stays read-only. The library holds one reference
  // for each member. Regional tabs acquire independent references on open.
  const source = memberSource(archive, entry)
  const file = {
    ...source,
    name,
    webkitRelativePath: relativePath,
    type,
    lastModified,
    migration: info,
    retain: () => archive.retain(),
    release: () => archive.release(),
    arrayBuffer: async () => {
      check(size <= 512 * 1048576, '大文档请分区打开')
      const data = await source.read(0, size)
      check(data.length === size, '迁移包中文稿读取不完整')
      return data.buffer.slice(data.byteOffset, data.byteOffset + size)
    },
    saveParts(filename, plan, signal, progress) {
      const parts = plan.parts.map((p) => {
        if (p instanceof Uint8Array) return p
        checkedRange(source, p.start, p.length)
        return { ...p, start: p.start + offset }
      })
      return archive.saveParts(filename, { ...plan, parts }, signal, progress)
    },
  }
  return file
}

export async function readArchive(file, signal, progress) {
  const worker = file instanceof File && typeof OffscreenCanvas === 'function' && typeof Worker === 'function'
  const report = worker
    ? await migrationWorker({ archive: file }, { signal, progress })
    : await verifyMigration(fileSource(file), { signal, progress, digest: await archiveHash() })
  cancelled(signal)
  return {
    files: report.accepted.map((entry) => item(file, entry)),
    rejected: report.rejected,
    failed: report.failed,
    review: report.review,
  }
}

export async function openArchives(archives) {
  const dialog = document.createElement('dialog')
  dialog.className = 'archiveCheck'
  dialog.setAttribute('aria-label', '核对迁移包')
  dialog.innerHTML = `<strong>${icon('ShieldCheck', 18)}核对迁移包</strong>
  <p role="status">正在读取目录…</p><progress max="1" value="0"></progress>
  <small>仅加载校验通过的文稿。原文件保持不变。</small>
  <footer><button data-abort>取消</button></footer>`
  document.body.append(dialog)
  const controller = new AbortController(),
    signal = controller.signal
  const cancel = () => controller.abort()
  dialog.oncancel = cancel
  dialog.querySelector('button').onclick = cancel
  dialog.showModal()
  const status = dialog.querySelector('p'),
    bar = dialog.querySelector('progress')
  const files = [],
    rejected = [],
    missed = []
  let review = 0
  try {
    for (const [i, file] of archives.entries()) {
      cancelled(signal)
      status.textContent = file.name
      try {
        const result = await readArchive(file, signal, ({ name, index, count, done, total }) => {
          bar.value = (i + done / total) / archives.length
          status.textContent =
            index + ' / ' + count + '　' + name + ' · ' + Math.round((done * 100) / total) + '%'
        })
        for (const item of result.files) files.push(item)
        for (const path of result.rejected) rejected.push(file.name + ' / ' + path)
        if (result.failed) missed.push(file.name + ' · 原清单有 ' + result.failed + ' 项未生成')
        review += result.review
      } catch (e) {
        cancelled(signal)
        rejected.push(file.name + ' · ' + e.message)
      }
    }
    return { files, rejected, missed, review }
  } catch (e) {
    if (e.name !== 'AbortError') throw e
    return null
  } finally {
    dialog.close()
    dialog.remove()
  }
}

export function archiveReport(report) {
  const { files, rejected, missed, review } = report
  const summary =
    '已校验 ' +
    files.length +
    ' 份 · ' +
    review +
    ' 份需核对' +
    (rejected.length ? ' · ' + rejected.length + ' 项损坏' : '')
  const notes = [...rejected.map((v) => '校验失败，未导入　' + v), ...missed]
  const message = summary + (missed.length ? ' · 另有原稿未生成' : '')
  return {
    message,
    issue: !!(rejected.length || missed.length || review),
    show() {
      const dialog = document.createElement('dialog')
      dialog.className = 'archiveCheck'
      dialog.setAttribute('aria-label', '迁移包核对结果')
      dialog.innerHTML = `<strong>${icon('ShieldCheck', 18)}迁移包核对结果</strong><p>${escape(summary)}</p>
      ${
        notes.length
          ? '<ul>' +
            notes
              .slice(0, 256)
              .map((t) => '<li>' + escape(t) + '</li>')
              .join('') +
            '</ul>'
          : ''
      }
      <small>已核对清单、目录、CRC 和每份文稿的 SHA-256。校验值无法确认来源，请从可信的项目副本导入。</small>
      <footer><button class="primary">关闭</button></footer>`
      dialog.querySelector('button').onclick = () => dialog.close()
      dialog.onclose = () => dialog.remove()
      document.body.append(dialog)
      dialog.showModal()
    },
  }
}
