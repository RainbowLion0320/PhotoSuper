import { $, escape, toast } from './ui.js'
import { icon } from './icons.js'
import { surface } from '../core/surface.js'
import { recoveryStore } from './recovery-store.js'
import { RecoveryJournal } from './recovery-journal.js'
import { makeRecoveryCopy } from './background-save.js'
import { proofPanel } from './compare.js'

function preview(p) {
  if (!p) return ''
  const canvas = surface(p.width, p.height)
  canvas.getContext('2d').putImageData(new ImageData(p.data, p.width, p.height), 0, 0)
  const data = canvas.toDataURL('image/webp', 0.89)
  if (data.length <= 220000) return data
  const small = surface(Math.ceil(p.width / 2), Math.ceil(p.height / 2))
  small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height)
  return small.toDataURL('image/png')
}
function thumb(item) {
  return /^data:image\/(?:png|webp);base64,[A-Za-z0-9+/=]+$/.test(item.thumb)
    ? `<img src="${item.thumb}" alt="">`
    : icon('History', 24)
}
const size = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MiB' : Math.ceil(n / 1024) + ' KiB')
const format = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})
const when = (m) => format.format(m.created)
const safeName = (name) =>
  name
    .replace(/\.[^.]+$/, '')
    .replace(/[\/\\:*?"<>|\x00-\x1F]/g, '-')
    .slice(0, 80)
const title = (m) => safeName(m.name) + ' - ' + safeName(m.label || '恢复') + (m.psb ? '.psb' : '.psd')
function failure(e) {
  return '本机版本未更新。' + (e?.message || String(e)) + '。请另存 PSD 或 PSB。'
}

export function recoveryTools({ desktop, tab, tabs, changed, newTab, download }) {
  const button = $('#recover')
  let view, issue
  const notices = new Set()
  function problem(e) {
    issue = e
    update()
    const message = failure(e)
    if (!notices.has(message)) {
      notices.add(message)
      toast(message, true)
    }
  }
  const journal = new RecoveryJournal({
    store: recoveryStore(desktop),
    encode: makeRecoveryCopy,
    preview,
    change: update,
    error: problem,
  })
  const doneKey = 'photosuper.recovery-resolved.v1'
  function resolved() {
    try {
      const ids = JSON.parse(localStorage.getItem(doneKey))
      return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string').slice(-2048) : []
    } catch {
      return []
    }
  }
  journal.resolved = new Set(resolved())
  function saved(t) {
    const id = journal.resolve(t)
    if (id) {
      try {
        localStorage.setItem(doneKey, JSON.stringify([...new Set([...resolved(), id])].slice(-2048)))
      } catch { /* No recovery file depends on this optional reminder state. */ }
    }
    return journal.clean(t)
  }
  function update() {
    const t = tab(),
      state = journal.tabs.get(t)
    const n = journal.outstanding()
    const bad = state?.error || (!journal.available && issue)
    const busy = state?.controller
    const saved = state?.latest && state.latest === t?.states[t.index]?.revision
    const note = bad
      ? '备份异常'
      : n
        ? '待恢复 ' + n
        : busy
          ? '备份中'
          : !journal.enabled
            ? '版本'
            : saved
              ? '已备份'
              : '版本'
    button.innerHTML =
      icon(bad ? 'TriangleAlert' : busy ? 'Timer' : saved && !n ? 'ShieldCheck' : 'History', 15) +
      '<span>' +
      note +
      '</span>'
    button.classList.toggle('warned', !!bad)
    button.classList.toggle('recoverable', !!n && !bad)
    button.title = bad
      ? failure(bad)
      : '版本与恢复' + (state?.last ? ' · 上次备份 ' + format.format(state.last) : '')
    button.setAttribute('aria-label', button.title)
    view?.()
  }
  function sync() {
    for (const t of tabs) journal.track(t, changed(t))
    update()
  }
  async function start() {
    try {
      await journal.start()
      if (journal.outstanding()) toast('发现本机未保存的文档。点击标签栏的「待恢复」查看副本。')
    } catch (e) {
      problem(e)
    }
  }
  function promptName() {
    const t = tab()
    const { step } = t.states[t.index]
    const now = new Date()
    return step + ' · ' + [now.getHours(), now.getMinutes()].map((v) => ('0' + v).slice(-2)).join('∶')
  }
  async function open(focusName = false) {
    const t = tab()
    const box = document.createElement('dialog')
    box.className = 'recoveryPanel'
    box.setAttribute('aria-label', '版本与恢复')
    box.innerHTML = `<div class="dialog-title">版本与恢复<button data-close aria-label="关闭">${icon('X')}</button></div>
      <form class="saveRevision"><div><b>${escape(t.name)}</b><small>${t.doc.width} × ${t.doc.height} px　${escape(t.doc.mode)} / ${t.doc.depth} 位</small></div>
      <input aria-label="版本名称" name="version" placeholder="给当前版本命名" maxlength="80" required value="${escape(promptName())}">
      <button data-capture class="primary">${icon('Save', 15)}保存版本</button></form>
      <div class="revTools"><div class="channelTabs"><button data-show="all">全部</button><button data-show="named">命名版本</button><button data-show="auto">自动恢复</button></div>
      <button data-resume hidden></button><span class="grow"></span><input type="search" aria-label="搜索本机版本" placeholder="搜索文档或版本"></div>
      <div class="revBody"><div class="revRows" role="listbox" aria-label="本机版本"></div><div class="revDetail"></div></div>
      <div class="revAlert" role="status" hidden></div>
      <div class="revBottom"><div><label><input type="checkbox" name="auto">自动恢复</label><small class="revTotal"></small></div>
      <small class="revPolicy">${desktop?.recoveryPages ? '<button data-folder>打开恢复目录</button>' : desktop ? '仅保存在此 Mac。' : '仅保存在此浏览器，清除网站数据会移除版本。'}每个打开的文档保留最近两份自动副本。命名版本可手动移除。</small></div>`
    document.body.append(box)
    const q = (s) => box.querySelector(s)
    const field = q('[name=version]'),
      auto = q('[name=auto]'),
      rows = q('.revRows'),
      detail = q('.revDetail')
    const alert = q('.revAlert')
    const resume = q('[data-resume]')
    const controller = new AbortController()
    let selected,
      scope = 'all',
      query = '',
      confirm = false,
      busy = false,
      visible = []
    function message(msg = '', error = false) {
      alert.hidden = !msg
      alert.classList.toggle('bad', error)
      alert.textContent = msg
    }
    function slice() {
      return journal.records.filter(
        (m) =>
          (scope === 'all' || m.automatic === (scope === 'auto')) &&
          (m.name + ' ' + m.label).toLowerCase().includes(query),
      )
    }
    function display() {
      if (!box.isConnected) return
      auto.checked = journal.enabled
      const pending = journal.outstanding()
      resume.hidden = pending < 2
      resume.textContent = '恢复全部 (' + pending + ')'
      q('.revTotal').textContent =
        journal.records.length + ' 份 · ' + size(journal.records.reduce((s, m) => s + m.size, 0))
      if (journal.store.notice) message(journal.store.notice, true)
      for (const b of box.querySelectorAll('[data-show]'))
        b.setAttribute('aria-pressed', String(b.dataset.show === scope))
      visible = slice()
      selected = visible.find((m) => m.id === selected?.id) ?? visible[0]
      const previous = rows.scrollTop
      rows.innerHTML =
        visible
          .map(
            (m, i) => `<button role="option" data-version="${i}" aria-selected="${m === selected}">
      <span class="revThumb checked">${thumb(m)}</span><span><b>${escape(m.label)}</b><span>${escape(m.name)}</span>
      <small>${m.automatic ? journal.resolved.has(m.id) ? '已另存' : '自动' : '命名'}${m.legacy ? ' · 旧版' : ''}　${when(m)}</small></span></button>`,
          )
          .join('') ||
        `<div class="revEmpty">${icon('History', 30)}<b>${query ? '没有匹配的版本' : '这里还没有版本'}</b><span>${query ? '请更换搜索词。' : '保存一个版本，稍后可以对照或重新打开。'}</span></div>`
      rows.scrollTop = previous
      details()
    }
    function details() {
      const m = selected
      if (!m) {
        detail.innerHTML = `<div class="revEmpty">${icon('ShieldCheck', 36)}<b>保留一个创作节点</b><span>保存完整的 PSD 或 PSB 副本。<br>恢复时另开文档，当前编辑保持不变。</span></div>`
        return
      }
      const compare = m.width === t.doc.width && m.height === t.doc.height
      detail.innerHTML = `<div class="revLarge checked">${thumb(m)}</div>
       <b>${escape(m.label)}</b><small>${escape(m.name)}　·　${m.psb ? 'PSB' : 'PSD'}　${size(m.size)}</small>
       <small>${m.width} × ${m.height} px　${escape(m.mode)} / ${m.depth} 位　${when(m)}</small>
       <div class="revControls">${
         confirm
           ? `<span>删除这份本地副本？</span><button data-cancel>取消</button><button class="revDanger" data-confirm>确认删除</button>`
           : `<button class="primary" data-restore>打开副本</button>
        <button data-compare ${compare ? '' : 'disabled title="画布尺寸不同，无法逐像素对照"'}>对照当前</button>
        <button data-export title="导出分层文件" aria-label="导出分层文件">${icon('Download')}</button>
        <button data-remove title="删除此版本" aria-label="删除此版本">${icon('Trash2')}</button>`
       }</div>`
    }
    function choose(i, focus) {
      if (!visible[i]) return
      selected = visible[i]
      confirm = false
      for (const b of rows.querySelectorAll('[data-version]'))
        b.setAttribute('aria-selected', String(+b.dataset.version === i))
      if (focus) q('[data-version="' + i + '"]').focus()
      message()
      details()
    }
    async function run(fn) {
      if (busy) return
      busy = true
      box.setAttribute('aria-busy', 'true')
      message()
      try {
        await fn()
      } catch (e) {
        message(e.message || String(e), true)
        auto.checked = journal.enabled
      } finally {
        busy = false
        box.removeAttribute('aria-busy')
      }
    }
    q('[data-close]').onclick = () => box.close()
    resume.onclick = () => run(async () => {
      const result = await journal.recoverPending(
        ({ doc, id }, m) => newTab(doc, title(m), id, '恢复版本 · ' + m.label, true),
        (m, r, count) => message('正在恢复 ' + (r.restored + r.failed.length + 1) + ' / ' + count + ' · ' + m.name),
        controller.signal,
      )
      if (controller.signal.aborted) return
      const summary = '已在新标签打开 ' + result.restored + ' 份文稿'
      if (result.failed.length || result.older) {
        const issues = result.failed.map((f) => f.name + ' · ' + f.error)
        if (result.older) issues.unshift(result.older + ' 份较新备份不可用，已打开较早版本')
        message([summary, ...issues].join('。'), true)
      } else {
        box.close()
        toast(summary)
      }
    })
    if (q('[data-folder]')) q('[data-folder]').onclick = () => run(() => desktop.recovery('folder'))
    q('form').onsubmit = (e) => {
      e.preventDefault()
      run(async () => {
        message('正在保存并检查分层副本…')
        const saved = await journal.snapshot(t, field.value)
        selected = saved
        q('input[type=search]').value = query = ''
        scope = 'all'
        confirm = false
        display()
        rows.scrollTop = 0
        message('版本已保存在本机。原稿未更改。')
        field.value = promptName()
      })
    }
    rows.onclick = (e) => {
      const el = e.target.closest('[data-version]')
      if (el && !busy) choose(+el.dataset.version, false)
    }
    rows.onkeydown = (e) => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
      e.preventDefault()
      const i = visible.indexOf(selected)
      choose(
        e.key === 'Home' ? 0 : e.key === 'End' ? visible.length - 1 : i + (e.key === 'ArrowUp' ? -1 : 1),
        true,
      )
    }
    rows.ondblclick = (e) => {
      if (e.target.closest('[data-version]')) q('[data-restore]')?.click()
    }
    q('input[type=search]').oninput = (e) => {
      query = e.target.value.trim().toLowerCase()
      confirm = false
      display()
    }
    for (const b of box.querySelectorAll('[data-show]'))
      b.onclick = () => {
        scope = b.dataset.show
        confirm = false
        display()
      }
    auto.onchange = () =>
      run(async () => {
        await journal.configure(auto.checked)
        message(journal.enabled ? '将为空闲时的更改保留副本。' : '已暂停自动写入，已有副本仍保留。')
      })
    detail.onclick = (e) => {
      const key = e.target.closest('button')?.dataset,
        m = selected
      if (!key || !m || busy) return
      if ('remove' in key || 'cancel' in key) {
        confirm = 'remove' in key
        details()
        return
      }
      run(async () => {
        if ('confirm' in key) {
          confirm = false
          await journal.remove(m)
          display()
          return
        }
        message('正在校验文件…')
        if ('export' in key) {
          const bytes = await journal.bytes(m)
          const ok = await download(title(m), bytes, 'image/vnd.adobe.photoshop')
          message(ok ? '已提交导出。' : '已取消导出。')
          return
        }
        const { doc, id } = await journal.restore(m)
        message()
        if (!box.open) return
        if ('compare' in key)
          return proofPanel({
            doc: t.doc,
            name: t.name,
            tabs: [{ doc, name: m.label }],
            source: 'other0',
            download,
          })
        box.close()
        journal.recovered(newTab(doc, title(m), id, '恢复版本 · ' + m.label, true), m)
        toast('已在新标签中打开。保存可另存为分层文件。')
      })
    }
    box.onclose = () => {
      controller.abort()
      view = null
      box.remove()
    }
    box.showModal()
    view = display
    display()
    if (focusName) {
      field.focus()
      field.select()
    } else q('input[type=search]').focus()
    try {
      if (!journal.available) {
        await journal.start()
        issue = null
      } else await journal.refresh()
      if (!focusName && journal.outstanding()) {
        const pending = journal.pending()[0]?.[0]
        if (pending) {
          selected = pending
          display()
        }
      }
    } catch (e) {
      message(failure(e), true)
    }
  }
  return {
    open,
    start,
    sync,
    close: (t) => journal.clean(t, true),
    saved,
    flush: (t) => journal.flush(t),
  }
}
