import { profileChoices, profileInputs } from '../core/profile-reference.js'
import { check } from '../core/surface.js'

export const profileLoader = `<button type="button" data-load title="选择 ICC、ICM、Photoshop 颜色设置 CSF 或有嵌入配置的 PSD / PSB">载入配置…</button><input type="file" accept="${profileInputs.join(',')}" hidden>`
const titles = { RGB: 'RGB', CMYK: 'CMYK', Grayscale: '灰度', Spot: '专色' }
export const spaceLabel = (key, p) => (titles[key] ? titles[key] + '　' : '') + (p.title || p.name)
export function usableProfiles(profiles, mode, output = true) {
  const entries = Object.entries(profiles).filter(
    ([, p]) => (!mode || p.mode === mode) && p.canInput && (!output || p.canOutput),
  )
  check(
    entries.length,
    mode ? '没有适合 ' + mode + ' 的工作空间，请核对配置的模式和转换方向' : '请选择支持输入和输出的颜色配置',
  )
  return new Map(entries)
}

// A local list is optional. The browser edition and older desktop hosts
// can use the same file picker and profile validation without a bridge.
function localPicker(root, mode, read) {
  const host = window.photoSuperWindows || window.photoSuperMac
  if (!host?.colorProfiles || !host?.colorProfile) return
  const row = root.querySelector('[data-load]').closest('.proofLoad')
  const button = document.createElement('button')
  button.type = 'button'
  button.dataset.localProfiles = ''
  button.textContent = '本机配置'
  button.title = '列出系统和 Adobe 标准目录中的 ICC、ICM 和 CSF 文件'
  row.querySelector('[data-load]').before(button)
  const field = document.createElement('label')
  field.className = 'field localProfiles'
  field.hidden = true
  const caption = document.createElement('span')
  caption.textContent = '本机配置'
  const select = document.createElement('select')
  select.dataset.localProfile = ''
  field.append(caption, select)
  row.after(field)
  let entries = []
  select.oninput = (e) => e.stopPropagation()
  select.onchange = (e) => {
    e.stopPropagation()
    const item = entries[select.selectedIndex - 1]
    if (item) read(() => host.colorProfile(item))
    select.value = ''
  }
  button.onclick = async () => {
    button.disabled = true
    field.hidden = false
    select.disabled = true
    select.replaceChildren(new Option('正在读取配置列表…', ''))
    try {
      const items = await host.colorProfiles()
      if (!button.isConnected || !button.closest('dialog')?.open) return
      entries = items
        .filter((p) => !mode || p.mode === mode || p.mode === 'CSF')
        .sort(
          (a, b) =>
            Number(b.mode === 'CSF') - Number(a.mode === 'CSF') ||
            a.mode.localeCompare(b.mode) ||
            a.name.localeCompare(b.name),
        )
      select.replaceChildren(
        new Option(
          entries.length ? '选择配置文件 · ' + entries.length + ' 项' : '未找到匹配的配置，可手动载入',
          '',
        ),
      )
      const groups = new Map()
      for (const [i, item] of entries.entries()) {
        const key = titles[item.mode] ?? 'Photoshop 颜色设置'
        if (!groups.has(key)) {
          const group = document.createElement('optgroup')
          group.label = key
          groups.set(key, group)
          select.appendChild(group)
        }
        const label = item.name.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
        groups.get(key).appendChild(new Option(label + ' · ' + item.group, String(i + 1)))
      }
      select.disabled = !entries.length
      if (entries.length) select.focus()
    } catch {
      select.replaceChildren(new Option('无法读取本机列表，可手动载入', ''))
    } finally {
      button.disabled = false
      button.textContent = '刷新列表'
    }
  }
}

// A slow read must not restore a cancelled preview or replace a newer choice.
export function bindProfileSource(root, { mode, begin, loaded, failed }) {
  const file = root.querySelector('input[type=file]')
  let version = 0
  const active = (v) => v === version && file.isConnected && !!file.closest('dialog')?.open
  const read = async (source) => {
    const v = ++version
    begin()
    try {
      const item = await source()
      if (!active(v)) return
      const profiles = await profileChoices(item)
      if (active(v)) loaded(profiles)
    } catch (error) {
      if (active(v)) failed(error)
    }
  }
  root.querySelector('[data-load]').onclick = () => file.click()
  file.onchange = () => {
    const item = file.files[0]
    file.value = ''
    if (item) read(() => item)
  }
  localPicker(root, mode, read)
  return () => {
    version++
  }
}
