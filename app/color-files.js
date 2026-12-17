import { editedAdjustment } from '../core/adjustment-edit.js'
import { presetInputs, readTonePreset, toneLimit, tonePreset, writeTonePreset } from '../core/tone-preset.js'
import { check } from '../core/surface.js'
import { icon } from './icons.js'

const titles = { ahu: 'Hue-Saturation', asv: 'Selective-Color' }
export const colorFiles = (ext) => `<input hidden type=file name=library accept=".${ext}">
 <button data-load title="导入 ${ext.toUpperCase()}" aria-label="导入 ${ext.toUpperCase()}">${icon('FolderOpen', 15)}</button>
 <button data-save title="保存 ${ext.toUpperCase()}" aria-label="保存 ${ext.toUpperCase()}">${icon('Save', 15)}</button>`
export function colorIO({ box, q, mode, old, command, importPreset, original, download, notify }) {
  const field = q('[name=library]')
  const protect = (fn) => async () => {
    try {
      await fn()
    } catch (e) {
      if (box.open) notify(e.message, true)
    }
  }
  q('[data-load]').onclick = () => field.click()
  field.onchange = protect(async () => {
    const f = field.files?.[0]
    field.value = ''
    if (!f) return
    check(f.size <= toneLimit, '颜色预设超过 64 KiB')
    const bytes = new Uint8Array(await f.arrayBuffer())
    if (!box.open) return
    const input = presetInputs(readTonePreset(bytes, f.name), mode)
    check(input.kind === command().kind, '预设类型与当前调整不匹配')
    editedAdjustment(old, input, mode)
    importPreset(input.settings, bytes)
    notify('已导入 ' + f.name)
  })
  q('[data-save]').onclick = protect(async () => {
    const preset = tonePreset(editedAdjustment(old, command(), mode), mode, undefined, original())
    const name = 'PhotoSuper-' + titles[preset.type] + '.' + preset.type
    if (await download(name, writeTonePreset(preset), 'application/octet-stream')) notify('已导出 ' + name)
  })
}
