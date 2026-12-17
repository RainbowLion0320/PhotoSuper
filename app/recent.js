import { icon } from './icons.js'
import { escape, toast } from './ui.js'
import { photoshopPath, templatePath } from '../core/project-path.js'

const key = (s) => s.normalize('NFKC').toLowerCase()
export async function showRecent(store, read) {
  let state = await store.snapshot()
  if (document.querySelector('dialog[open]')) return
  const dialog = document.createElement('dialog')
  dialog.className = 'recentFiles'
  dialog.setAttribute('aria-labelledby', 'recentTitle')
  dialog.innerHTML = `
    <div class="dialog-title"><strong id="recentTitle">${icon('History', 18)}最近使用的文件</strong>
      <button type="button" data-close aria-label="关闭">${icon('X')}</button></div>
    <div class="recentBar"><label>${icon('Search')}<input type="search" placeholder="搜索文件或文件夹" aria-label="搜索最近文件"></label>
      <button data-pause></button><button data-clear>清空记录</button></div>
    <div class="recentList" role="group" aria-label="最近文件"></div>
    <p class="recentInfo" aria-live="polite"></p>
    <div class="recentFoot"><span></span><button data-region>分区打开…</button><button class="primary" data-open>打开</button></div>`
  document.body.append(dialog)
  dialog.onclose = () => dialog.remove()
  const el = (q) => dialog.querySelector(q)
  const list = el('.recentList')
  const input = el('input')
  const info = el('.recentInfo')
  const clear = el('[data-clear]')
  const pause = el('[data-pause]')
  const region = el('[data-region]')
  const open = el('[data-open]')
  let visible = [],
    cursor = 0,
    armed = false,
    busy = false
  const hint = () =>
    state.damaged
      ? '记录无法读取。清空记录可重置列表，文件会保留。'
      : state.paused
        ? '已暂停记录。仍可重新打开已有条目。'
        : state.native
          ? '记录保存在本机。拖入和从文稿浏览器打开的文件仅在本次会话可用。'
          : '仅保留本页打开的文件引用。刷新或关闭页面后清除。'
  function disarm() {
    armed = false
    clear.textContent = '清空记录'
    info.textContent = hint()
  }
  function select(index, scroll = false) {
    cursor = Math.max(0, Math.min(index, visible.length - 1))
    const item = visible[cursor]
    list.querySelectorAll('[data-row]').forEach((node, i) => {
      node.classList.toggle('chosen', i === cursor)
      node.querySelector('[data-select]').setAttribute('aria-pressed', i === cursor)
    })
    if (scroll) list.children[cursor]?.scrollIntoView({ block: 'nearest' })
    el('.recentFoot span').textContent = visible.length ? cursor + 1 + ' / ' + visible.length : ''
    region.hidden = !item || !photoshopPath(item.name)
    open.disabled = !item
    open.textContent = item && templatePath(item.name) ? '从模板新建' : '打开'
  }
  function paint() {
    disarm()
    list.style.setProperty('--rows', Math.min(7, state.items.length) * 56 + 'px')
    const terms = key(input.value).trim().split(/\s+/)
    visible = state.items.filter((f) => terms.every((t) => key(f.folder + '/' + f.name).includes(t)))
    clear.disabled = !state.items.length && !state.damaged
    pause.textContent = state.paused ? '恢复记录' : '暂停记录'
    pause.disabled = !!state.damaged
    list.innerHTML =
      visible
        .map((f, i) => {
          const note = [f.folder, state.native && f.file ? '仅本次会话' : ''].filter(Boolean).join(' · ')
          const pin = f.pinned ? '取消固定' : '固定'
          const ext = f.name.split('.').at(-1).toUpperCase()
          return `<div data-row="${i}" class="recentItem">
        <button data-select aria-label="${escape(f.name)}"><span>${escape(ext.slice(0, 5))}</span>
          <bdi>${escape(f.name)}</bdi><small>${escape(note)}</small></button>
        <button data-pin aria-label="${pin}" title="${pin}" aria-pressed="${!!f.pinned}">${icon('Pin', 15)}</button>
        <button data-remove aria-label="从列表移除" title="从列表移除">${icon('X', 15)}</button></div>`
        })
        .join('') ||
      `<div class="recentEmpty">${icon('FolderOpen', 26)}
      ${state.items.length ? '没有匹配的文件' : state.paused ? '已暂停记录' : '打开一份文稿后，就能在这里找到它'}</div>`
    select(cursor, true)
  }
  async function change(step, item) {
    if (busy) return
    busy = true
    try {
      state = await store.snapshot(step, item?.token)
      if (step === 'pin') {
        const matching = state.items.findIndex((x) => x.name === item.name && x.folder === item.folder)
        if (matching >= 0 && !input.value) cursor = matching
      }
      paint()
    } catch (e) {
      info.textContent = e.message
    } finally {
      busy = false
    }
  }
  async function launch(large) {
    const item = visible[cursor]
    if (!item || busy) return
    busy = true
    dialog.close()
    try {
      await store.open(item, large, read)
    } catch (e) {
      toast(e.message || '无法打开文稿，请重新选择')
    }
  }
  open.onclick = () => launch(false)
  region.onclick = () => launch(true)
  el('[data-close]').onclick = () => dialog.close()
  pause.onclick = () => change(state.paused ? 'resume' : 'pause')
  clear.onclick = () => {
    if (armed) return change('clear')
    armed = true
    clear.textContent = '确认清空'
    info.textContent = '将移除包括固定项在内的所有记录。磁盘上的文件保持原样。'
  }
  input.oninput = () => {
    cursor = 0
    paint()
  }
  list.onclick = (e) => {
    const row = e.target.closest('[data-row]')
    if (!row) return
    disarm()
    const n = Number(row.dataset.row)
    if (e.target.closest('[data-remove]')) return change('remove', visible[n])
    if (e.target.closest('[data-pin]')) return change('pin', visible[n])
    select(n)
    if (e.detail === 2) launch(false)
  }
  dialog.onkeydown = (e) => {
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
    if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault()
      disarm()
      select(cursor + (e.key === 'ArrowUp' ? -1 : 1), true)
    } else if (e.key === 'Enter' && (e.target === input || e.target.closest('[data-select]'))) {
      e.preventDefault()
      launch(false)
    }
  }
  dialog.showModal()
  paint()
  input.focus()
}
