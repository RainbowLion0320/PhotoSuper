import { icon } from './icons.js'
import { escape } from './ui.js'
import { migrationCopy } from './migrate-copy.js'
import { readFontPreset } from '../core/type-search.js'
import { plainSourcePath } from '../core/migration-zip.js'
import { previewNotice } from '../core/preview-source.js'
import { openProfileOptions } from './profile-panel.js'
import { profileLoader, bindProfileSource, usableProfiles } from './profile-source.js'

const formats = '.psd,.psb,.png,.jpg,.jpeg,.webp,.gif,.tif,.tiff,.pdf,.ai'
const units = (n) =>
  n >= 1073741824
    ? (n / 1073741824).toFixed(2) + ' GiB'
    : n >= 1048576
      ? (n / 1048576).toFixed(1) + ' MiB'
      : Math.ceil(n / 1024) + ' KiB'
const states = { ok: '已重开', failed: '未生成', review: '需核对', pending: '待处理' }
const perPage = 64
const label = (p) => p.split('/').pop()

function riskDetail(row) {
  if (!row.photoshop?.length) return ''
  const n = row.photoshop.length
  const protectedLayers = row.output && row.protection
  const title = protectedLayers ? '已保护 ' + n + ' 个图层' : n + ' 个图层有风险'
  const summary = protectedLayers
    ? '智能对象内有 ' +
      protectedLayers.embeddedLayers +
      ' 层，外部保留 ' +
      protectedLayers.remainingLayers +
      ' 层。屏幕预览最大色阶差 ' +
      protectedLayers.display.max +
      '。请用 PhotoSuper 编辑内部图层。以下为原稿风险。'
    : ''
  const items = row.photoshop.map(
    (r) =>
      `<p><strong>${escape(r.name || r.kind)}${r.visible ? '' : '（隐藏）'}</strong> · ${escape(r.message)}</p>`,
  )
  return `<details data-risk><summary>${title}</summary>${summary ? '<p>' + summary + '</p>' : ''}${items.join('')}</details>`
}

function previewDetail(row) {
  if (row.error || (!row.previewIssue && !row.previewRepair)) return ''
  const warning = row.previewIssue === 'missing' ? '原稿缺少完整的合成预览。' : previewNotice[row.previewIssue]
  const repair = row.previewRepair
  const title = repair ? '已按图层重建预览' : '预览可能异常，已保留原稿'
  const readback = repair?.readback
  const result = readback
    ? readback.max ? '重开后与重绘结果最大相差 ' + readback.max + ' 级。' : '重开后与重绘结果逐像素一致。'
    : '可在左侧选择仅修复异常预览。'
  return `<details data-risk data-preview-result><summary>${title}</summary><p>${escape((warning || '') + result)}</p></details>`
}

function entry(row) {
  const { source, status, output, page, pages, error, warnings } = row
  const title = label(source) + (page ? ' · ' + page + ' / ' + pages + ' 页' : '')
  const changes = [
    row.check === 'indexed' && '分区检查',
    row.typeLayers && row.typeLayers + ' 个文字层',
    row.embedded && '嵌入 ' + row.embedded + ' 份素材',
    row.thumbnail && '缩略图已更新',
    row.previewRepair?.restoredText && '补绘 ' + row.previewRepair.restoredText + ' 个文字层',
    row.workingProfile && '临时 CMYK · ' + row.workingProfile,
    row.unchanged && (row.previewRepair ? '文件内容未变' : '原样复制'),
  ].filter(Boolean)
  const detail =
    error ||
    warnings?.join(' · ') ||
    changes.join(' · ') ||
    source.slice(0, -label(source).length).replace(/\/$/, '')
  const about = output
    ? [source, '→ ' + output, ...changes, ...(warnings || []), row.sha256].join('\n')
    : source
  return `<li class="${status}" title="${escape(about)}">
   <div><b>${escape(title)}</b><small>${escape(detail)}</small>${previewDetail(row)}${riskDetail(row)}</div>
   <span>${row.bytes ? units(row.bytes) : '—'}</span>
   <em>${states[status]}</em>
 </li>`
}

export function projectMigrate(files, download) {
  const box = document.createElement('dialog')
  box.className = 'projectMigrate'
  box.setAttribute('aria-label', '批量迁移')
  const total = files.reduce((n, f) => n + f.size, 0)
  box.innerHTML = `
 <header><strong>${icon('FolderOpen', 19)}批量迁移</strong><span>已筛选 ${files.length} 份 · ${units(total)}</span>
 <button data-close aria-label="关闭">${icon('X', 18)}</button></header>
 <div class="pmBody">
  <fieldset>
   <section>
    <strong>文稿副本</strong>
    <p>保留目录和 PSD、PSB 格式。分层 PDF 和 TIFF 按页迁移。原稿保留在本机。</p>
    <label class="pmRebuild">合成预览
     <select data-rebuild aria-label="合成预览">
      <option value="">保留原预览</option>
      <option value="flagged">仅修复异常预览</option>
      <option value="all">全部按图层重绘</option>
     </select>
    </label>
    <p data-rebuild-info></p>
    <label hidden data-restore-label><input type="checkbox" data-restore>补绘缺失文字</label>
    <label hidden class="pmRebuild" data-placement-label>文字位置
     <select data-placement aria-label="补绘文字位置">
      <option value="keep">保留原位置</option>
      <option value="fit">移入画布</option>
     </select>
    </label>
    <label><input type="checkbox" data-preview>更新内嵌缩略图</label>
    <label><input type="checkbox" data-protect>保护易丢失的调整层和渐变</label>
    <p data-protect-info>预检会列出 Photoshop 重存时可能丢失的图层或色标。未勾选时保留原分层结构。</p>
   </section>
   <section data-press>
    <strong>未标记的 CMYK 文稿</strong>
    <p data-press-info></p>
    <div class="proofLoad">${profileLoader}<button data-clear-press aria-label="清除临时工作空间" hidden>${icon('X', 15)}</button></div>
   </section>
   <section>
    <strong>外链素材</strong>
    <p data-asset-info>不选择原件时保留链接。添加原件后，自动嵌入能唯一匹配的素材。</p>
    <div><button data-add>${icon('FilePlus2', 15)}添加文件</button><button data-tree>${icon('FolderOpen', 15)}文件夹</button><button data-forget aria-label="清除素材" hidden>${icon('X', 15)}</button></div>
    <input hidden data-assets type="file" multiple accept="${formats}">
    <input hidden data-dir type="file" multiple webkitdirectory>
   </section>
   <section>
    <strong>文字图层</strong>
    <p data-preset-info>保留原字体。可从字体替换面板导出方案，统一更新多份文稿。</p>
    <div><button data-select>导入替换方案…</button><button data-reset aria-label="清除方案" hidden>${icon('X', 15)}</button></div>
    <input hidden data-preset type="file" accept=".json,application/json">
   </section>
  </fieldset>
  <div class="pmResults">
   <div class="pmHeading"><strong data-summary>本次文稿</strong><label><input type="checkbox" data-issues disabled>只看问题</label></div>
   <ol aria-label="迁移文稿"></ol>
   <div class="pmIndex"><span data-count></span><button data-prev aria-label="上一组">‹</button><span data-index></span><button data-next aria-label="下一组">›</button></div>
  </div>
 </div>
 <progress hidden value="0" max="1"></progress>
 <footer><span data-info role="status"></span>
   <button data-stop hidden>停止迁移</button>
   <button data-dry>${icon('Scan', 15)}运行预检</button>
   <button class="primary" data-save>${icon('Download', 16)}保存迁移包…</button>
 </footer>`
  document.body.append(box)
  const q = (s) => box.querySelector(s)
  const info = q('[data-info]'),
    bar = q('progress'),
    list = q('ol'),
    issues = q('[data-issues]')
  const dry = q('[data-dry]'),
    save = q('[data-save]'),
    stop = q('[data-stop]')
  const assets = q('[data-assets]'),
    directory = q('[data-dir]'),
    source = q('[data-preset]')
  const presetInfo = q('[data-preset-info]'),
    assetInfo = q('[data-asset-info]')
  const presetHint = presetInfo.textContent,
    assetHint = assetInfo.textContent
  const pending = files.map((f) => ({ source: plainSourcePath(f), bytes: f.size, status: 'pending' }))
  let { workingProfile } = openProfileOptions()
  const protect = q('[data-protect]')
  const rebuild = q('[data-rebuild]'), restore = q('[data-restore]'), placement = q('[data-placement]')
  const protectionHint = q('[data-protect-info]').textContent
  let preset,
    materials = [],
    run,
    rows = pending,
    page = 0,
    report,
    loading = false
  function message(text, alert = false) {
    info.textContent = text
    info.title = text
    info.classList.toggle('issue', alert)
  }
  function buttons() {
    const busy = !!run
    q('fieldset').disabled = busy || loading
    dry.hidden = save.hidden = busy
    dry.disabled = save.disabled = loading
    stop.hidden = !busy
    q('[data-close]').disabled = busy
    bar.hidden = !busy
    issues.disabled = !report || !(report.summary.failed + report.summary.review)
  }
  function display() {
    const filtered = issues.checked
      ? rows.filter((r) => r.status === 'review' || r.status === 'failed')
      : rows
    const pages = Math.max(1, Math.ceil(filtered.length / perPage))
    page = Math.max(0, Math.min(page, pages - 1))
    list.innerHTML = filtered
      .slice(page * perPage, (page + 1) * perPage)
      .map(entry)
      .join('')
    list.scrollTop = 0
    q('[data-count]').textContent = filtered.length + ' 项'
    q('[data-index]').textContent = page + 1 + ' / ' + pages
    q('[data-prev]').disabled = page === 0
    q('[data-next]').disabled = page + 1 === pages
  }
  function reset() {
    rows = pending
    box.classList.remove('pmComplete')
    page = 0
    report = null
    issues.checked = false
    q('[data-summary]').textContent = '本次文稿'
    q('[data-forget]').hidden = !materials.length
    q('[data-reset]').hidden = !preset
    q('[data-protect-info]').textContent = protect.checked
      ? '把有风险的图层及其依赖嵌入智能对象，含隐藏源稿。无法安全保护的页面将跳过。'
      : protectionHint
    q('[data-restore-label]').hidden = !rebuild.value
    if (!rebuild.value) restore.checked = false
    q('[data-placement-label]').hidden = !restore.checked
    if (!restore.checked) placement.value = 'keep'
    q('[data-rebuild-info]').textContent = !rebuild.value
      ? '预检会标出白边、空白或缺少文字画面的文稿。'
      : (rebuild.value === 'all' ? '所有可重绘的副本都可能改变外观。' : '仅重绘缺少预览或预览异常的副本。') +
        (placement.value === 'fit' ? '只移动被裁切的补绘文字，放不下时等比缩小。'
          : restore.checked ? '补绘后请核对字体和基线。' : '缺少文字画面的文稿将保留原预览。')
    q('[data-clear-press]').hidden = !workingProfile
    q('[data-press-info]').textContent = workingProfile
      ? '临时使用 ' + workingProfile.name + '。副本仍保留未标记状态。'
      : '可载入 ICC 或 Photoshop 颜色设置。已有配置的文稿沿用原配置。'
    assetInfo.textContent = materials.length
      ? '已添加 ' + materials.length + ' 份原件。同名时核对所在目录、大小和尺寸，无法确认的链接会保留。'
      : assetHint
    presetInfo.textContent = preset
      ? preset.mapping.length + ' 条替换规则 · ' + preset.mapping.map((m) => m.from + ' → ' + m.to).join('，')
      : presetHint
    presetInfo.title = presetInfo.textContent
    message('预检不写入文件。保存的 ZIP 内附清单与校验值。')
    buttons()
    display()
  }
  async function start(preflight) {
    if (run || loading) return
    reset()
    run = new AbortController()
    const { signal } = run
    bar.value = 0
    buttons()
    stop.disabled = false
    stop.focus()
    message(preflight ? '正在预检…' : '准备迁移…')
    const completed = []
    const task = preflight ? '预检' : '迁移'
    try {
      report = await migrationCopy(
        files,
        {
          assets: materials,
          preset,
          previews: q('[data-preview]').checked,
          rebuildPreviews: rebuild.value || undefined,
          restoreText: restore.checked && placement.value === 'fit' ? 'fit' : restore.checked,
          protectAdjustments: protect.checked,
          workingProfile,
        },
        {
          signal,
          dry: preflight,
          download,
          progress({ index, total, source, done, size }) {
            bar.value = (index + (size ? done / size : 0)) / total
            message(
              task +
                ' ' +
                (index + 1) +
                ' / ' +
                total +
                ' · ' +
                label(source) +
                (size ? ' · ' + Math.floor((done / size) * 100) + '%' : ''),
            )
          },
          row(row) {
            completed.push(row)
            const n = completed.length - 1 - page * perPage
            const node = list.children[n]
            if (node) node.outerHTML = entry(row)
          },
        },
      )
      if (!report) {
        reset()
        message('已取消保存')
        return
      }
      const { copies, failed, review, embedded, typeLayers, thumbnails, atRisk, protectedAdjustments } =
        report.summary
      q('[data-summary]').textContent = copies + ' 份副本 · ' + review + ' 份需核对 · ' + failed + ' 份未生成'
      rows = report.files
      page = 0
      display()
      box.classList.add('pmComplete')
      q('.pmBody').scrollTop = 0
      message(
        (preflight ? '预检完成' : '已生成迁移包') +
          ' · ' +
          units(report.bytes) +
          (rebuild.value ? ' · 重建 ' + report.summary.rebuiltPreviews + ' 份预览' : '') +
          (report.summary.restoredText ? ' · 补绘 ' + report.summary.restoredText + ' 个文字层' : '') +
          (embedded ? ' · 嵌入 ' + embedded + ' 份素材' : '') +
          (typeLayers ? ' · 更新 ' + typeLayers + ' 个文字层' : '') +
          (thumbnails ? ' · 更新 ' + thumbnails + ' 张缩略图' : '') +
          (atRisk ? ' · 已保护 ' + protectedAdjustments + ' / ' + atRisk + ' 个风险图层' : ''),
        !!(review || failed),
      )
    } catch (e) {
      reset()
      if (signal.aborted || e.name === 'AbortError') message('已取消，未生成迁移包')
      else message(e.message, true)
    } finally {
      run = null
      buttons()
      save.focus()
    }
  }
  function add(input) {
    const found = Array.from(input.files).filter(
      (f) => !f.name.startsWith('._') && formats.split(',').some((s) => f.name.toLowerCase().endsWith(s)),
    )
    input.value = ''
    if (!found.length) return message('未找到支持的素材文件', true)
    materials.push(...found)
    reset()
  }
  assets.onchange = () => add(assets)
  directory.onchange = () => add(directory)
  q('[data-tree]').hidden = !('webkitdirectory' in directory)
  q('[data-add]').onclick = () => assets.click()
  q('[data-tree]').onclick = () => directory.click()
  q('[data-forget]').onclick = () => {
    materials = []
    reset()
  }
  q('[data-select]').onclick = () => source.click()
  source.onchange = async () => {
    const file = source.files[0]
    source.value = ''
    if (!file) return
    loading = true
    preset = null
    reset()
    try {
      if (file.size > 2 * 1048576) throw Error('字体替换方案不能超过 2 MiB')
      const data = JSON.parse(await file.text())
      readFontPreset(data)
      preset = data
      reset()
    } catch (e) {
      message(e.name === 'SyntaxError' ? '请选择有效的字体替换 JSON 方案' : e.message, true)
    } finally {
      loading = false
      buttons()
    }
  }
  q('[data-reset]').onclick = () => {
    preset = null
    reset()
  }
  q('[data-preview]').onchange = reset
  rebuild.onchange = restore.onchange = placement.onchange = reset
  protect.onchange = reset
  q('[data-clear-press]').onclick = () => {
    workingProfile = undefined
    reset()
  }
  bindProfileSource(q('[data-press]'), {
    mode: 'CMYK',
    begin() {
      loading = true
      reset()
      message('正在载入 CMYK 工作空间…')
    },
    loaded(profiles) {
      workingProfile = usableProfiles(profiles, 'CMYK').values().next().value
      loading = false
      reset()
    },
    failed(error) {
      loading = false
      reset()
      message(error.message, true)
    },
  })
  dry.onclick = () => start(true)
  save.onclick = () => start(false)
  stop.onclick = () => {
    stop.disabled = true
    run?.abort()
  }
  q('[data-close]').onclick = () => box.close()
  issues.onchange = () => {
    page = 0
    display()
  }
  q('[data-prev]').onclick = () => {
    page--
    display()
  }
  q('[data-next]').onclick = () => {
    page++
    display()
  }
  box.oncancel = (e) => {
    if (run) {
      e.preventDefault()
      stop.click()
    }
  }
  box.onclose = () => {
    run?.abort()
    box.remove()
  }
  reset()
  box.showModal()
  dry.focus()
}
