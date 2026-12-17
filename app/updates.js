import { icon, logo } from './icons.js'
import { checkRelease, currentVersion, releases } from './update-feed.js'

const preference = 'photosuper.checkUpdatesAtStartup'
const mb = (bytes) => (bytes / 1048576).toFixed(1) + ' MB'
const platforms = { installed: 'Windows 安装版', portable: 'Windows 免安装版', mac: 'macOS 源码版', web: '网页版' }

export function updateController({ prepare, ready }) {
  const native = window.photoSuperWindows?.update
  const mac = window.photoSuperMac
  const dialog = document.createElement('dialog')
  dialog.id = 'updateDialog'
  dialog.setAttribute('aria-labelledby', 'updateTitle')
  dialog.innerHTML = `
    <div class="dialog-title">PhotoSuper 更新
      <button aria-label="关闭" data-dismiss>${icon('X')}</button>
    </div>
    <div class="updateBody">
      <div class="updateHeading">
        <div class="updateMark">${logo}<i>${icon('ArrowUp', 14)}</i></div>
        <div aria-live="polite"><h2 id="updateTitle"></h2><div class="updateVersion"></div></div>
      </div>
      <ul class="updateNotes"></ul>
      <details class="updateHistory"><summary>本版更新内容</summary></details>
      <div class="updateMeter"><progress max="100" aria-label="下载进度"></progress><output></output></div>
      <p class="updateHint"></p>
      <label><input type="checkbox">启动时自动检查更新</label>
    </div>
    <div class="updateActions">
      <button data-link>打开发行页</button>
      <button data-later>稍后</button>
      <button class="primary" data-go></button>
    </div>`
  const notice = document.createElement('aside')
  notice.id = 'updateNotice'
  notice.hidden = true
  notice.setAttribute('aria-label', '软件更新')
  notice.innerHTML = `
    <div class="updateTop">${logo}<strong role="status"></strong>
      <button aria-label="稍后提醒" title="稍后提醒">${icon('X', 15)}</button>
    </div>
    <div class="updateSummary"></div>
    <div class="updateActions"><button data-more>查看详情</button>
      <button data-defer>稍后</button><button class="primary" data-now></button></div>`
  document.body.append(dialog, notice)
  const q = s => dialog.querySelector(s)
  const auto = q('input'), go = q('[data-go]'), later = q('[data-later]'), dismiss = q('[data-dismiss]')
  const link = q('[data-link]'), notes = q('ul'), hint = q('.updateHint'), history = q('details')
  let checking, result, phase, attempt = 0, startup, showNotice = false
  const win = typeof native === 'function'
  const action = win ? '立即更新' : mac ? '查看新版' : '下载新版'
  const installLabel = win || mac ? action : '下载新版 HTML'
  const help = document.querySelector('nav [data-menu="帮助"]')
  let hideTimer, preferenceTouched = false, manuallyChecked = false
  auto.checked = true
  try { auto.checked = localStorage.getItem(preference) !== 'off' } catch {}
  // The macOS web view uses a nonpersistent data store.
  const loaded = mac?.updatesAtLaunch ? mac.updatesAtLaunch().then(value => {
    if (!preferenceTouched) auto.checked = value !== false
  }).catch(() => {}) : Promise.resolve()
  auto.onchange = async () => {
    preferenceTouched = true
    try {
      if (mac?.updatesAtLaunch) await mac.updatesAtLaunch(auto.checked)
      else localStorage.setItem(preference, auto.checked ? 'on' : 'off')
    } catch { hint.textContent = '偏好设置无法写入，选择仅在本次使用期间生效。' }
    if (!auto.checked) {
      clearTimeout(startup)
      notice.hidden = true
      showNotice = false
    }
  }
  function openPage(download = false) {
    if (win) return native('releases').catch(e => { hint.textContent = e.message })
    if (mac) return mac.updatePage().catch(e => { hint.textContent = e.message })
    const a = document.createElement('a')
    a.href = releases + (download ? 'download/v' + result.version + '/PhotoSuper.html' : 'latest')
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    if (download) a.download = 'PhotoSuper.html'
    a.click()
  }
  function progress(value) {
    q('progress').value = value
    q('output').textContent = value + '%'
    if (value >= 100) {
      q('h2').textContent = '正在校验更新文件'
      hint.textContent = '校验通过后，PhotoSuper 会自动重启。'
    }
  }
  window.addEventListener('photosuper-update-progress', e => {
    if (phase === 'download' && dialog.open && Number.isInteger(e.detail)) progress(e.detail)
  })
  function render(next, message) {
    phase = next
    dialog.dataset.phase = phase
    const available = phase === 'available', failed = phase === 'error'
    const busy = phase === 'download', install = phase === 'install', checkingNow = phase === 'check'
    const platform = result?.platform || (mac ? 'mac' : 'web')
    const current = result?.current || currentVersion
    const version = result?.version
    const about = win && !result ? 'Windows' : platforms[platform]
    const title = {
      check: '正在检查更新', current: '已是最新版本', available: '发现新版本 ' + version,
      download: '正在下载 ' + version, install: '正在启动更新', error: '更新未完成',
    }
    const description = {
      check: '正在连接 GitHub，获取最新正式版信息。',
      current: '已完成检查，你可以继续创作。',
      available: win ? '更新前会先提示保存作品，完成后自动重启。'
        : mac ? 'macOS 桌面版需要从源代码构建。可在 GitHub 查看新版。'
          : '新版 HTML 会单独下载。保存作品后，打开新文件即可使用。',
      download: '下载完成后会核对文件，再更新并重启。',
      install: '请稍候，PhotoSuper 会自动重新打开。',
      error: message,
    }
    q('.updateMark i').innerHTML = icon(phase === 'current' ? 'Check' : failed ? 'Info' : busy ? 'Download' : 'ArrowUp', 14)
    q('h2').textContent = title[phase]
    q('.updateVersion').textContent = about + '  ·  ' + (available || busy || install ? '当前 ' : '') + current +
      ((available || busy || install) && !mac ? '  ·  ' + mb(result.size) : '')
    history.hidden = phase !== 'current' || current !== version
    history.open = false
    if (history.hidden) history.before(notes)
    else history.append(notes)
    notes.hidden = !available && history.hidden
    notes.replaceChildren()
    if (!notes.hidden) for (const item of result.notes) {
      const li = document.createElement('li')
      li.textContent = item
      notes.append(li)
    }
    q('.updateMeter').hidden = !busy
    if (busy) progress(0)
    hint.textContent = phase === 'current' && current !== version
      ? '当前版本高于 GitHub 正式版 ' + version + '，已保留本机版本。'
      : description[phase]
    q('label').hidden = install || busy
    link.hidden = !failed
    later.hidden = !available && !failed
    later.textContent = failed ? '关闭' : '稍后'
    dismiss.disabled = install
    dismiss.setAttribute('aria-label', busy ? '取消下载' : '关闭')
    go.hidden = install
    go.classList.toggle('primary', !busy && !checkingNow)
    go.textContent = available ? installLabel : busy ? '取消下载' : failed ? '重试' : checkingNow ? '取消' : '完成'
    if (!dialog.open) {
      dialog.showModal()
      // A late result must not make an Enter intended for Cancel start an update.
      dismiss.focus()
    }
  }
  function announce() {
    notice.querySelector('strong').textContent = 'PhotoSuper ' + result.version + ' 可用'
    notice.querySelector('.updateSummary').textContent = mac ? '在 GitHub 查看更新内容与源码' :
      mb(result.size) + (win ? '  ·  更新后自动重启，未保存时会先提示' : '  ·  下载独立的 HTML 文件，保留当前作品')
    notice.querySelector('[data-now]').textContent = action
    notice.hidden = false
    clearTimeout(hideTimer)
    hideTimer = setTimeout(() => {
      if (!notice.matches(':hover, :focus-within') && !document.querySelector('dialog[open]')) notice.hidden = true
    }, 24000)
  }
  function close() {
    if (phase === 'install') return
    showNotice = false
    if (phase === 'download') {
      ++attempt
      native('cancel').catch(() => {})
    }
    phase = null
    dialog.close()
  }
  async function check(manual) {
    if (manual) {
      manuallyChecked = true
      clearTimeout(startup)
      notice.hidden = true
      showNotice = false
      if (dialog.open && (phase === 'download' || phase === 'install')) return
      result = null
      render('check')
    } else if (!auto.checked || dialog.open || checking) return
    else showNotice = true
    // A manual check during startup joins the in-flight request.
    if (checking) return
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12000)
    checking = true
    try {
      result = win ? await native('check') : await checkRelease(controller.signal)
      if (!win) result.platform = mac ? 'mac' : 'web'
      help?.classList.toggle('hasUpdate', result.available)
      if (phase === 'check' && dialog.open) render(result.available ? 'available' : 'current')
      else if (result.available && showNotice && auto.checked) announce()
    } catch (error) {
      if (phase === 'check' && dialog.open) render('error', error.message)
    } finally {
      clearTimeout(timer)
      checking = false
    }
  }
  async function download() {
    const id = ++attempt
    render('download')
    try {
      await native('download')
      if (attempt !== id || !dialog.open) return
      if (!ready()) throw Error('作品有新的修改，请先保存后再更新。')
      render('install')
      await native('install')
    } catch (e) {
      if (attempt !== id) return
      await native('cancel').catch(() => {})
      if (attempt === id && dialog.open) render('error', e.message)
    }
  }
  function apply() {
    notice.hidden = true
    showNotice = false
    if (!result?.available) return
    if (!win) { openPage(true); close(); return }
    if (dialog.open) close()
    prepare(download)
  }
  go.onclick = () => {
    if (phase === 'available') apply()
    else if (phase === 'error') check(true)
    else close()
  }
  dialog.oncancel = e => { e.preventDefault(); close() }
  dismiss.onclick = later.onclick = close
  link.onclick = () => openPage()
  notice.onkeydown = e => {
    if (e.key === 'Escape') {
      e.preventDefault()
      notice.hidden = true
      help?.focus()
    }
    if (['Enter', ' ', 'Escape', 'Tab'].includes(e.key)) e.stopPropagation()
  }
  notice.querySelector('[data-more]').onclick = () => { notice.hidden = true; render('available') }
  notice.querySelector('[data-now]').onclick = apply
  notice.querySelector('[data-defer]').onclick = notice.querySelector('.updateTop button').onclick = () => {
    notice.hidden = true
  }
  return {
    async start() {
      await loaded
      if (auto.checked && !manuallyChecked) startup = setTimeout(() => check(false), 1600)
    },
    show: () => check(true),
  }
}
