import { linkTargets, matchProjectLinks, linkOperations } from '../core/link-package.js'
import { packageCopy } from './background-save.js'
import { decodeEmbedded } from './smart-tools.js'
import { escape, toast } from './ui.js'
import { icon } from './icons.js'
import { check } from '../core/surface.js'

const size = (n) => n ? (n < 1048576 ? Math.ceil(n / 1024) + ' KiB' : (n / 1048576).toFixed(1) + ' MiB') : '大小未知'
const hints = {
  missing: '未选择', size: '大小不同', locked: '已锁定', ambiguous: '同名待选', matched: '已匹配', picked: '手动指定',
}
const choices = {
  package: ['导出 ZIP', '解压后可在 Photoshop 中打开分层文稿。直接用 PhotoSuper 打开 ZIP 会生成嵌入素材的工作副本。'],
  embed: ['嵌入所选', '将所选外部文件嵌入当前文稿。更新所有共享实例，可一次撤销。'],
  link: ['重新链接', '按相对文件名重新链接，更新所有共享实例。请把文稿放在素材旁，可一次撤销。'],
}
export function linkPanel({ tab, current, psb, download, apply, validate, initial = 'package' }) {
  const { doc, name } = tab, targets = linkTargets(doc)
  const box = document.createElement('dialog')
  box.className = 'linkPackage'
  box.setAttribute('aria-label', '整理链接素材')
  let files = [], bindings = [], busy = false
  const controller = new AbortController(), signal = controller.signal
  const q = (sel) => box.querySelector(sel)
  box.innerHTML = `<div class="dialog-title">整理链接素材<button data-cancel aria-label="关闭">${icon('X')}</button></div>
  <div class="lpProject">${icon('Layers', 17)}<b>${escape(name)}</b><span>${targets.length} 个链接原件 · ${targets.reduce((n, r) => n + r.ids.length, 0)} 个实例</span></div>
  <div class="lpBar">
    <label>处理方式 <select name="target">
      <option value="package">打包文档与素材 · ZIP</option>
      <option value="embed">嵌入当前文档</option>
      <option value="link">重新链接当前文档</option>
    </select></label>
    <button data-add>${icon('FilePlus2')}选择原件…</button>
    <button data-folder title="在所选目录及其子目录中按文件名查找原件">查找文件夹…</button>
    <button data-reset>清空</button>
    <input hidden multiple type="file" accept=".psd,.psb,.psdt,.pdd,.tif,.tiff,.pdf,.ai,.eps,.epsi,.epsf,.png,.jpeg,.jpg,.gif,.webp">
  </div>
  <div class="lpList"></div>
  <div class="lpInfo">
    <p data-explain></p><p data-tally></p><p data-note role="status"></p>
  </div>
  <div class="actions">
    <button data-cancel>取消</button>
    <button data-go class="primary"></button>
  </div>`
  const mode = q('[name=target]'), list = q('.lpList'), go = q('[data-go]'), note = q('[data-note]')
  const input = q('input')
  const folder = document.createElement('input')
  folder.type = 'file'
  folder.multiple = true
  folder.hidden = true
  q('.lpBar').append(folder)
  folder.webkitdirectory = true
  q('[data-folder]').hidden = !folder.hasAttribute('webkitdirectory')
  const wanted = new Set(targets.map((t) => t.name.normalize('NFC').toLowerCase()))
  const manual = new Map()
  mode.value = targets.length ? initial : 'package'
  document.body.append(box)
  box.showModal()
  box.addEventListener('close', () => { controller.abort(); box.remove() }, { once: true })
  for (const b of box.querySelectorAll('[data-cancel]')) b.onclick = () => box.close()
  function status() {
    const total = bindings.filter((b) => b.index >= 0).length
    const group = mode.value === 'package'
    q('[data-explain]').textContent = choices[mode.value][1]
    q('[data-tally]').textContent = targets.length
      ? '已指定 ' + total + ' / ' + targets.length + '　·　' + files.length + ' 份候选文件。' +
        (total < targets.length && group ? '打包需补齐全部链接。' : '') +
        '仅按文件名和记录大小匹配，请核对内容。'
      : '当前文稿没有外部智能对象，包中仅包含分层文档。'
    go.textContent = choices[mode.value][0]
    go.disabled = busy || (group ? total < targets.length : !total) || (!!total && !doc.compatibility.editable)
    mode.disabled = busy || !targets.length
    q('[data-add]').disabled = q('[data-folder]').disabled = busy || !targets.length
    q('[data-reset]').disabled = busy || !files.length
    for (const select of list.querySelectorAll('select')) {
      const i = +select.dataset.index
      select.disabled = busy || targets[i].locked && !group || !files.length
      const tag = select.parentElement.querySelector('small')
      const value = bindings[i]
      tag.textContent = value.byFolder ? '目录匹配' : hints[value.reason]
      tag.dataset.ready = String(value.index >= 0)
    }
  }
  const none = '<option value="-1">不处理此项</option>'
  const option = (file, index) => '<option value="' + index + '">' + (index + 1) +
    '　' + escape(file.webkitRelativePath || file.name) + ' · ' + size(file.size) + '</option>'
  // Thousands of links can otherwise allocate millions of <option> nodes.
  // Expand only the active picker and keep its chosen filename when idle.
  let lazy, options
  const collapsed = (index) => none + (index >= 0 ? option(files[index], index) : '')
  function refreshChoices(e) {
    const select = e.target.closest('select')
    if (!lazy || !select || select.disabled) return
    const active = e.type !== 'focusout'
    if (active === !!select.dataset.expanded) return
    const index = bindings[+select.dataset.index].index
    if (active) select.dataset.expanded = '1'
    else delete select.dataset.expanded
    select.innerHTML = active ? options : collapsed(index)
    select.value = String(index)
  }
  for (const type of ['pointerdown', 'focusin', 'focusout']) list.addEventListener(type, refreshChoices)
  function draw() {
    bindings = matchProjectLinks(doc, targets, files, mode.value === 'package')
    for (const [i, row] of manual) if (bindings[i].reason !== 'locked') bindings[i] = row
    options = none + files.map(option).join('')
    lazy = targets.length * files.length > 4096
    list.innerHTML = targets.map((row, i) =>
      '<div class="lpItem"><div><b title="' + escape(row.name) + '">' + escape(row.name) + '</b>' +
      '<span title="' + escape(row.labels.join(' / ')) + '">#' + row.ids.join(' / #') + ' · ' +
      row.ids.length + ' 个实例 · ' + size(row.size) + '</span></div><small></small>' +
      '<select data-index="' + i + '" aria-label="为 ' + escape(row.name) + ' 选择来源">' +
      (lazy ? collapsed(bindings[i].index) : options) + '</select></div>').join('') || '<div class="mgEmpty">' + icon('Box', 28) + '未发现外部链接</div>'
    for (const select of list.querySelectorAll('select')) select.value = String(bindings[+select.dataset.index].index)
    status()
  }
  const add = (sources) => {
    if (busy || !targets.length) return
    note.textContent = ''
    for (const file of sources) files.push(file)
    draw()
  }
  mode.onchange = () => { note.textContent = ''; draw() }
  q('[data-add]').onclick = () => input.click()
  input.onchange = () => { add([...input.files]); input.value = '' }
  q('[data-folder]').onclick = () => folder.click()
  folder.onchange = () => {
    const found = Array.from(folder.files).filter((file) => wanted.has(file.name.normalize('NFC').toLowerCase()))
    add(found)
    note.textContent = '扫描 ' + folder.files.length + ' 份文件，找到 ' + found.length +
      ' 份同名候选。仅在确认处理时读取指定的素材。'
    folder.value = ''
  }
  q('[data-reset]').onclick = () => { files = []; manual.clear(); note.textContent = ''; draw() }
  list.onchange = (e) => {
    const select = e.target.closest('select')
    if (!select) return
    const value = +select.value, row = bindings[+select.dataset.index]
    Object.assign(row, { index: value, reason: value < 0 ? 'missing' : 'picked' })
    manual.set(+select.dataset.index, row)
    note.textContent = ''
    status()
  }
  for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) box.addEventListener(type, (e) => {
    e.preventDefault()
    e.stopPropagation()
    box.classList.toggle('lpOver', ['dragenter', 'dragover'].includes(type))
    if (type === 'drop') add([...e.dataTransfer.files])
  })
  function verify() {
    check(current() === tab && tab.doc === doc, '文档已切换或修改，请重新打开素材面板')
    validate(tab)
  }
  go.onclick = async () => {
    if (busy) return
    busy = true
    status()
    note.classList.remove('warn')
    try {
      verify()
      const selected = bindings.filter((r) => r.index >= 0).map((r) => ({ id: r.id, file: files[r.index] }))
      const plan = await linkOperations(doc, selected, mode.value, decodeEmbedded, {
        psb, name, signal, progress: (file, index, total) => {
          note.textContent = '检查 ' + (index + 1) + ' / ' + total + '　' + file
        },
      })
      if (signal.aborted) return
      verify()
      const count = plan.entries.reduce((n, item) => n + item.instances, 0)
      if (mode.value === 'package') {
        note.textContent = '正在校验分层文稿和相对链接…'
        const result = await packageCopy(doc, plan, psb, signal)
        if (signal.aborted) return
        verify()
        const archive = plan.project.replace(/\.[^.]+$/, '') + ' - 素材包.zip'
        if (!await download(archive, result.bytes, 'application/zip')) {
          note.textContent = '已取消导出'
          return
        }
        toast('已生成 ' + plan.project + ' 和 ' + plan.entries.length + ' 份链接原件')
      } else {
        apply(plan.steps, choices[mode.value][0] + ' · ' + plan.steps.length + ' 份素材')
        toast('已更新 ' + count + ' 个实例。' + (mode.value === 'link' ? '请将 PSD 与素材放在同一目录。' : '原件将随文档保存。'))
      }
      box.close()
    } catch (error) {
      note.classList.add('warn')
      note.textContent = error.message
    } finally {
      busy = false
      status()
    }
  }
  draw()
}
