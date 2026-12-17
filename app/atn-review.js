import { readAtn, atnBytes } from '../core/atn-file.js'
import { exportAtn } from '../core/atn-export.js'
import { check } from '../core/surface.js'
import { escape, showDialog } from './ui.js'

export function chooseActions(entries, add) {
  const options = entries
    .map((a, i) => {
      const unsupported = a.steps.filter((s) => s.unavailable && !s.disabled)
      const enabled = a.steps.filter((s) => !s.disabled).length
      const summary = !enabled
        ? '没有启用的步骤'
        : unsupported.length
          ? '有 ' + unsupported.length + ' 步仅保留'
          : enabled + ' 步均可转译'
      return `<label class="atn-entry"><input type="checkbox" name="i${i}" checked>
   <span><strong>${escape(a.name)}</strong><small>${escape(a.set || '我的动作')}　·　${a.steps.length} 步</small></span>
   <em class="${unsupported.length ? 'blocked' : ''}">${summary}</em>
   ${unsupported.length ? '<small>' + escape(unsupported[0].unavailable) + '</small>' : ''}</label>`
    })
    .join('')
  showDialog(
    '载入 Photoshop 动作',
    `<section class="atn-options">
 <div><label><input type="checkbox" data-all checked> 全选</label>
 <span class="grow"></span><button type="button" data-playable>只选可转译动作</button></div>
 <div class="atn-list">${options}</div>
 <p class="note">仅载入步骤，保留未支持的原始记录。回放遇到未支持的步骤会停止。使用前请核对目标图层与预览。</p></section>`,
    '载入',
    (values) => {
      const selected = entries.filter((_, i) => values['i' + i])
      check(selected.length, '请选择要载入的动作')
      add(selected)
    },
    (form) => {
      const all = form.querySelector('[data-all]'),
        checks = Array.from(form.querySelectorAll('.atn-entry input'))
      const update = () => {
        const count = checks.filter((c) => c.checked).length
        all.indeterminate = count > 0 && count < checks.length
        all.checked = count === checks.length
        form.querySelector('button.primary').textContent = '载入 ' + count + ' 个动作'
      }
      form.onchange = update
      all.onchange = () =>
        checks.forEach((c) => {
          c.checked = all.checked
        })
      form.querySelector('[data-playable]').onclick = () => {
        checks.forEach((c, i) => {
          const steps = entries[i].steps.filter((s) => !s.disabled)
          c.checked = steps.length > 0 && steps.every((s) => !s.unavailable)
        })
        update()
      }
      update()
    },
  )
}
export function originalStep(action, step) {
  const native = action.atn && readAtn(atnBytes(action.atn)).actions[0]?.steps[step.atnId]
  const fields = native?.descriptor?.items.map((i) => i.key + '　' + i.type).join('\n')
  const note = step.unavailable || step.note
  showDialog(
    '原始动作步骤',
    `<strong>${escape(step.event || step.label)}</strong><p class="note">${escape(note)}</p>
 ${native ? '<p>原始记录　' + native.raw.length + ' 字节</p>' : ''}
 ${fields ? '<textarea readonly class="act-code" aria-label="原始描述符" rows="6">' + escape(fields) + '</textarea>' : ''}
 <p class="note">可以保留此步骤，或在核对影响后手动停用。重新导出的 ATN 仍可包含原始的文件命令和脚本引用。</p>`,
  )
}
export function saveAtn(rows, download) {
  const { bytes, name, notes } = exportAtn(rows)
  const output = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') + '.atn'
  const save = () => download(output, bytes, 'application/octet-stream')
  if (!notes.length) return save()
  showDialog(
    '保存 Photoshop 动作',
    `<strong>${escape(output)}</strong>${notes.map((s) => '<p class="note">' + escape(s) + '</p>').join('')}`,
    '保存 ATN',
    save,
  )
}
