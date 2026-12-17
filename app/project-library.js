import { icon } from './icons.js'
import { escape, toast } from './ui.js'
import { readThumbnail } from '../core/thumbnail.js'
import { openArchives, archiveReport } from './archive-read.js'
import { projectMigrate } from './project-migrate.js'
import { inspectCopy } from './background-save.js'
import { matchLocalFonts } from './local-fonts.js'
import { largeIndex } from '../core/large-index.js'
import { fileSource } from '../core/large-source.js'
import { previewCopy } from '../core/large-output.js'
import { saveLargeParts } from './large-panel.js'
import {
  indexProject, previewProject, checkProject, libraryReport, projectFile, relativeName, nativeProject,
} from '../core/project-library.js'

const perPage = 24
const labels = { pending: '读取中', error: '读取失败', indexed: '已索引', large: '建议分区', review: '需核对', checked: '已检查' }
const units = (size) => size >= 1073741824 ? (size / 1073741824).toFixed(2) + ' GiB' :
  size >= 1048576 ? (size / 1048576).toFixed(1) + ' MiB' : Math.max(1, Math.round(size / 1024)) + ' KiB'
const normalize = (s) => s.normalize('NFKC').toLowerCase()
const compare = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const folder = (file) => relativeName(file).split('/').slice(0, -1).join(' / ')
const content = (row) => normalize([relativeName(row.file), row.info?.mode, row.audit?.profile,
  ...row.audit?.fonts.map((f) => f.name) || [], ...row.audit?.assets.map((a) => a.name) || [],
].filter(Boolean).join(' '))
const choose = (row, key) => {
  const info = row.info, audit = row.audit
  switch (key) {
    case 'page': return !!info?.page
    case 'psb': return info?.format === 'PSB'
    case 'deep': return info?.depth > 8
    case 'text': return info?.counts.text
    case 'smart': return info?.counts.smart
    case 'missing': return audit?.fonts.some((f) => f.status === 'missing')
    case 'linked': return audit?.linked
    case 'all': return true
    default: return checkProject(row) === key
  }
}
const sorters = {
  name: (a, b) => compare.compare(relativeName(a.file), relativeName(b.file)),
  date: (a, b) => b.file.lastModified - a.file.lastModified,
  size: (a, b) => b.file.size - a.file.size,
  layers: (a, b) => (b.info?.layerCount || 0) - (a.info?.layerCount || 0),
}
const missing = (a) => a.fonts.filter((f) => f.status === 'missing').map((f) => f.name)
function description(row) {
  const { info: i, file, audit: a } = row
  const status = checkProject(row)
  const badges = []
  if (file.migration?.review) badges.push('原迁移清单标为需核对，请检查字体、外链与画面')
  if (i) {
    if (i.heavy) badges.push('建议分区编辑，已跳过整稿检查')
    if (!i.composite) badges.push('文件未保存可用合成图')
    if (i.ambiguous) badges.push('多个图层区，请核对原文件')
    if (a) {
      if (!a.editable) badges.push('整稿仅可只读打开')
      if (missing(a).length) badges.push('未匹配字体　' + missing(a).join('、'))
      if (a.fonts.some((f) => f.status === 'family')) badges.push('只匹配到字体家族，请检查字形')
      if (a.fonts.some((f) => f.status === 'unchecked')) badges.push('部分字体尚未确认')
      if (a.protectedLayers) badges.push(a.protectedLayers + ' 个受保护图层')
      if (a.unavailable) badges.push(a.unavailable + ' 个原件不可用')
      if (a.linked) badges.push('外部链接　' + a.assets.filter((f) => f.kind === 'linked').map((f) => f.name).join('、'))
    }
  }
  if (row.error || row.auditError) badges.push(row.error || row.auditError)
  const meta = [
    ['文件大小', units(file.size)],
    ['修改时间', new Date(file.lastModified).toLocaleDateString('zh-CN')],
  ]
  if (file.migration) meta.push(['迁移包', file.migration.name], ['SHA-256', file.migration.sha256.slice(0, 12) + '… 已校验'])
  if (i) meta.push(['尺寸', i.width + ' × ' + i.height + ' px'], ['颜色', i.mode + ' / ' + i.depth + ' 位'],
    ['图层', i.layerCount + ' 层 · ' + i.counts.group + ' 个组'],
    ['文字 / 智能对象', i.counts.text + ' / ' + i.counts.smart])
  if (i?.page) meta.push(['检查范围', '第 1 页 / 共 ' + i.pages + ' 页'])
  if (a) meta.push(['颜色配置', a.profile || '未标记'], ['嵌入 / 链接', a.embedded + ' / ' + a.linked])
  return `<div class="libState" data-state="${status}">${labels[status]}</div>
    <h3>${escape(file.name)}</h3><small>${escape(folder(file) || '所选文件')}</small>
    <dl>${meta.map(([k,v]) => '<dt>' + k + '</dt><dd>' + escape(v) + '</dd>').join('')}</dl>
    ${badges.map((v) => '<p class="libWarning">' + escape(v) + '</p>').join('')}
    ${i?.layers.length ? '<h4>顶层记录</h4>' + i.layers.map((l) =>
      '<span class="libLayer" title="' + escape(l.name) + '">' +
      icon(l.group ? 'FolderClosed' : l.text ? 'Type' : l.smart ? 'Box' : 'Image', 14) + escape(l.name || '未命名') + '</span>').join('') : ''}
    ${a?.warnings.length ? '<details><summary>兼容性提示 · ' + a.warnings.length + '</summary>' +
      a.warnings.map((w) => '<p>' + escape(w) + '</p>').join('') + '</details>' : ''}`
}
function imageCanvas(pixels) {
  const { width, height, data } = pixels
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  const frame = ctx.createImageData(width, height)
  frame.data.set(data)
  ctx.putImageData(frame, 0, 0)
  return canvas
}

// Keep File objects for this editor session only. Closing or clearing the
// library cancels reads. No source path or document is persisted in storage.
let rows = [], selected, page = 0
let currentLibrary, lastArchive
export async function projectLibrary({ open, region, download, archive }) {
  if (currentLibrary?.box.open) return archive ? currentLibrary.addFiles([archive]) : false
  const box = document.createElement('dialog')
  box.className = 'projectLibrary'
  box.setAttribute('aria-label', '文稿浏览器')
  box.innerHTML = `
    <div class="libHeader">
      <strong>${icon('Grid2x2', 19)}文稿浏览器</strong>
      <span data-count></span><i></i>
      <button data-add>${icon('FilePlus2',16)}选择文件</button>
      <button data-folder>${icon('FolderOpen',16)}选择文件夹</button>
      <button data-clear title="清空本次列表，保留磁盘文件" aria-label="清空列表">${icon('Trash2',16)}</button>
      <button data-close aria-label="关闭">${icon('X',18)}</button>
      <input hidden data-files type="file" multiple accept=".psd,.psb,.psdt,.pdd,.pdf,.tif,.tiff,.zip">
      <input hidden data-tree type="file" webkitdirectory multiple>
    </div>
    <div class="libBody">
      <section>
        <div class="libBar">
          <label>${icon('Search',16)}<input autofocus type="search" placeholder="查找文稿、目录、字体或素材" aria-label="查找文稿"></label>
          <select data-filter aria-label="筛选文稿">
            <option value="all">全部文稿</option><option value="psb">PSB 文档</option><option value="page">TIFF / PDF</option><option value="deep">16 / 32 位</option>
            <option value="text">有文字层</option><option value="smart">有智能对象</option>
            <option value="large">建议分区</option><option value="error">读取失败</option>
            <option value="review">需核对</option><option value="missing">字体未匹配</option><option value="linked">含外链</option>
          </select>
          <select data-sort aria-label="排序"><option value="name">名称顺序</option><option value="date">最近修改</option>
            <option value="size">文件大小</option><option value="layers">图层数量</option></select>
        </div>
        <div class="libGrid" aria-label="本地文稿"></div>
        <div class="libFoot"><span role="status" data-status></span><i></i>
          <button data-prev aria-label="上一页">‹</button><span data-page></span><button data-next aria-label="下一页">›</button></div>
      </section>
      <aside>
        <div class="libDetails"></div>
        <div class="libOpen"><button data-preview>查看合成图</button><button data-region>分区打开</button>
          <button data-open class="primary">打开文稿</button></div>
      </aside>
    </div>
    <div class="libActions">
      <button data-archive-result hidden title="查看迁移包校验结果"></button><span data-audit-tip></span><i></i>
      <button data-export>${icon('Download',16)}导出清单</button>
      <button data-audit>${icon('Scan',16)}检查字体与链接</button>
      <button data-migrate class="primary">批量迁移…</button>
    </div>`
  document.body.append(box)
  const q = (s) => box.querySelector(s)
  const grid = q('.libGrid'), details = q('.libDetails'), status = q('[data-status]')
  const filter = q('[data-filter]'), search = q('[type=search]'), sort = q('[data-sort]')
  const add = q('[data-files]'), tree = q('[data-tree]')
  q('[data-folder]').hidden = !('webkitdirectory' in tree)
  const abort = () => new AbortController()
  let reading, job, previews, full, visible = [], matches = [], working = false
  const active = () => box.open && selected && visible.includes(selected)
  const show = (s) => { status.textContent = s }
  function stop() {
    for (const controller of [reading, job, previews, full]) controller?.abort()
  }
  box.addEventListener('close', () => { stop(); if (currentLibrary?.box === box) currentLibrary = null; box.remove() }, { once: true })
  box.showModal()
  function focusRow(row, focus = false) {
    selected = row
    for (const b of grid.querySelectorAll('[data-index]')) {
      const current = visible[+b.dataset.index] === selected
      b.setAttribute('aria-pressed', String(current))
      b.tabIndex = current ? 0 : -1
      if (current && focus) { b.focus(); b.scrollIntoView({ block: 'nearest' }) }
    }
    details.innerHTML = row ? description(row) :
      '<h3>本地文稿</h3><p>选择文件或文件夹后，在此查看颜色模式、图层和迁移提示。双击缩略图可直接编辑。</p>' +
      '<p>只读取所选文件，列表只在本次运行中保留。TIFF 和 PDF 检查第一页。</p>'
    details.scrollTop = 0
    q('[data-open]').disabled = !row
    q('[data-region]').disabled = !row || !nativeProject(row.file) || !row.info
    q('[data-preview]').disabled = !row?.info?.composite
    q('[data-open]').textContent = row?.info?.large ? '打开分区编辑器' : '打开文稿'
  }
  async function previewCards(entries, signal) {
    for (const [j, row] of entries.entries()) {
      if (signal.aborted) return
      const frame = q('[data-index="' + j + '"] .libThumb')
      if (!row.info || !frame) continue
      try {
        const pixels = await previewProject(row.file, row.info, signal)
        if (signal.aborted) return
        if (pixels) {
          frame.replaceChildren(imageCanvas(pixels))
          frame.title = pixels.embedded ? '内嵌缩略图 · 可点击查看合成图核对' : '合成图采样'
        }
      } catch {
        if (signal.aborted) return
        frame.title = '预览不可用，仍可尝试打开原件'
      }
      if (j % 3 === 2) await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
  function updateButtons() {
    const busy = !!working || !!job
    q('[data-count]').textContent = rows.length ? rows.length + ' 份文稿' : ''
    q('[data-migrate]').disabled = q('[data-export]').disabled = !matches.length || busy
    q('[data-audit]').disabled = working || (!job && !matches.some((r) => r.info && !r.info.heavy))
    q('[data-audit]').textContent = job ? '停止检查' : '检查字体与链接'
    q('[data-add]').disabled = q('[data-folder]').disabled = !!job
    q('[data-clear]').disabled = !rows.length
    const archiveButton = q('[data-archive-result]')
    archiveButton.hidden = !lastArchive
    archiveButton.textContent = lastArchive?.message || ''
    archiveButton.classList.toggle('issue', !!lastArchive?.issue)
    q('[data-audit-tip]').hidden = !!lastArchive
    const checked = rows.filter((r) => r.audit).length, errors = rows.filter((r) => r.error || r.auditError).length
    q('[data-audit-tip]').textContent = !rows.length ? '本机处理 · 原件保持不变' :
      '仅处理筛选结果 · 已检查 ' + checked + ' 份' + (errors ? ' · ' + errors + ' 份读取异常' : '')
  }
  function draw(reset = false) {
    if (reset) page = 0
    const term = normalize(search.value.trim())
    matches = rows.filter((r) => choose(r, filter.value) && (!term || content(r).includes(term)))
      .sort(sorters[sort.value])
    const pages = Math.ceil(matches.length / perPage)
    page = Math.max(0, Math.min(page, pages - 1))
    visible = matches.slice(page * perPage, (page + 1) * perPage)
    q('[data-page]').textContent = pages ? page + 1 + ' / ' + pages : ''
    q('[data-prev]').disabled = page === 0
    q('[data-next]').disabled = page + 1 >= pages
    updateButtons()
    grid.classList.toggle('libEmpty', !visible.length)
    if (visible.length) {
      grid.innerHTML = visible.map((row, j) => {
        const { info, file } = row, state = checkProject(row)
        const meta = info ? info.width + ' × ' + info.height + '　' + info.mode + '/' + info.depth : labels[state]
        const kind = info?.format || file.name.split('.').pop().toUpperCase()
        return `<button data-index="${j}" data-state="${state}" title="${escape(relativeName(file))}">
          <div class="libThumb">${icon(info?.heavy ? 'Scan' : 'Image', 30)}</div>
          <div class="libCardLabel"><b>${escape(file.name)}</b><small>${escape(meta)}</small></div>
          <span class="libKind">${escape(kind)}</span>
          ${['review','large','error'].includes(state) ? '<em>' + labels[state] + '</em>' : ''}
        </button>`
      }).join('')
    } else grid.innerHTML = rows.length ?
      '<div><h3>没有匹配的文稿</h3><p>检查字体与链接后，可按字体和外链筛选。</p><button data-reset>清除筛选</button></div>' :
      '<div>' + icon('FolderOpen', 44) + '<h3>把旧稿拖到这里</h3>' +
      '<p>PSD、PSB、TIFF、Photoshop PDF 和迁移包 ZIP</p><button class="primary" data-pick>选择本地文稿</button></div>'
    focusRow(visible.includes(selected) ? selected : visible[0])
    if (reset) grid.scrollTop = 0
    previews?.abort()
    previews = abort()
    if (!working && !job) {
      show(rows.length ? '显示 ' + matches.length + ' 份 · 双击打开' : '支持子文件夹')
      previewCards(visible, previews.signal)
    }
  }
  function reset() { filter.value = 'all'; search.value = ''; draw(true) }
  async function inspect(file, signal, options) {
    if (file.size > 512 * 1024 * 1024) throw Error('文件超过 512 MiB')
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (signal.aborted) throw new DOMException('已停止', 'AbortError')
    return (await inspectCopy(bytes, signal, options)).report
  }
  async function scan() {
    reading?.abort()
    reading = abort()
    const { signal } = reading
    const tasks = rows.filter((r) => !r.info && !r.error)
    working = !!tasks.length
    draw()
    if (!working) return
    let last = performance.now()
    for (const [j, row] of tasks.entries()) {
      if (signal.aborted) return
      show('读取结构　' + (j + 1) + ' / ' + tasks.length)
      try {
        const info = nativeProject(row.file) ? await indexProject(row.file, signal) :
          await inspect(row.file, signal, { index: true })
        if (signal.aborted) return
        row.info = info
      } catch (e) {
        if (signal.aborted) return
        row.error = e.message
      }
      if (performance.now() - last > 600) { draw(); last = performance.now() }
    }
    working = false
    draw()
  }
  async function addFiles(files, folder = false) {
    if (job) return false
    const all = Array.from(files)
    const source = all.filter(projectFile)
    // Only scan explicitly chosen bundles. A folder might contain unrelated archives.
    const archives = folder ? [] : all.filter(f=>/\.zip$/i.test(f.name))
    if (archives.length) {
      const result = await openArchives(archives)
      if (!result || !box.open) return false
      lastArchive = archiveReport(result)
      updateButtons()
      for (const file of result.files) source.push(file)
    }
    if (!source.length) {
      if (archives.length) lastArchive.show()
      else show('未找到 PSD、PSB、PDF 或 TIFF 文件')
      return false
    }
    const identity = (f) => f.webkitRelativePath ?
      JSON.stringify([f.webkitRelativePath, f.size, f.migration?.sha256 || f.lastModified]) : f
    const known = new Set(rows.map((r) => identity(r.file)))
    const count = rows.length
    for (const file of source) {
      const key = identity(file)
      if (known.has(key)) continue
      known.add(key)
      file.retain?.()
      rows.push({ file })
    }
    if (rows.length === count) { show('所选文稿已在列表中'); return false }
    selected = null
    page = 0
    filter.value = 'all'
    search.value = ''
    scan()
    return true
  }
  async function audit() {
    if (job) { job.abort(); return }
    const batch = matches.filter((r) => r.info && !r.info.heavy)
    job = abort()
    const { signal } = job
    updateButtons()
    try {
      for (const [j, row] of batch.entries()) {
        if (signal.aborted) return
        show('检查字体与链接　' + (j + 1) + ' / ' + batch.length)
        try {
          const a = await inspect(row.file, signal)
          const fonts = await matchLocalFonts(a.fonts.map((f) => f.name), signal)
          if (signal.aborted) return
          for (const f of a.fonts) Object.assign(f, fonts.get(f.name))
          row.audit = a
          delete row.auditError
        } catch (e) {
          if (signal.aborted) return
          row.auditError = e.message
        }
        if (selected === row) focusRow(row)
      }
    } finally {
      job = undefined
      if (box.open) {
        draw()
        show(signal.aborted ? '检查已停止，已完成的结果保留' : '检查完成 · ' + batch.length + ' 份')
      }
    }
  }
  async function fullPreview() {
    if (!active() || !selected.info?.composite) return
    const row = selected
    full = abort()
    const { signal } = full
    const modal = document.createElement('dialog')
    modal.className = 'libZoom'
    modal.setAttribute('aria-label', '查看合成图')
    modal.innerHTML = '<div><span>' + escape(relativeName(row.file)) +
      '</span><button data-update-thumb hidden title="仅替换副本中的缩略图，保留图层和像素数据">另存带预览副本</button>' +
      '<button aria-label="关闭预览">' + icon('X',17) + '</button></div><figure>正在读取合成图…</figure>'
    document.body.append(modal)
    modal.querySelector('[aria-label="关闭预览"]').onclick = () => modal.close()
    modal.onclose = () => { full.abort(); modal.remove() }
    modal.showModal()
    const frame = modal.querySelector('figure')
    try {
      const pixels = nativeProject(row.file) ? await previewProject(row.file, row.info, signal, true) :
        readThumbnail((await inspect(row.file, signal, { index: true, limit: 840 })).poster)
      if (signal.aborted) return
      if (!pixels) throw Error('此文档未保存合成图')
      frame.replaceChildren(imageCanvas(pixels))
      const button = modal.querySelector('[data-update-thumb]')
      if (nativeProject(row.file) && !row.info.ambiguous) {
        button.hidden = false
        button.onclick = async () => {
          button.disabled = true
          button.textContent = '正在核对副本…'
          try {
            const index = await largeIndex(fileSource(row.file), signal)
            const {output} = await previewCopy(index, signal, pixels)
            const name = row.file.name.replace(/\.[^.]+$/, '') + ' - 预览' + (index.psb ? '.psb' : '.psd')
            if (await saveLargeParts(row.file, name, output, download, signal, () => {}))
              button.textContent = '已生成副本'
            else button.textContent = '另存带预览副本'
          } catch (e) {
            if (!signal.aborted) {
              button.textContent = '重试'
              frame.textContent = e.message
            }
          } finally {
            button.disabled = false
          }
        }
      }
    } catch (e) {
      if (!signal.aborted) frame.textContent = e.message
    }
  }
  async function launch(regional = false) {
    if (!active()) return
    const file = selected.file
    stop()
    box.close()
    try { await (regional ? region : open)(file) } catch (error) { toast(error.message) }
  }
  grid.onclick = (e) => {
    const b = e.target.closest('[data-index]')
    if (b) focusRow(visible[+b.dataset.index])
    if (e.target.closest('[data-reset]')) reset()
    if (e.target.closest('[data-pick]')) add.click()
  }
  grid.ondblclick = (e) => { if (e.target.closest('[data-index]')) launch() }
  grid.onkeydown = (e) => {
    if (!active()) return
    const n = visible.indexOf(selected)
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length || 1
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[e.key]
    if (delta == null && !['Enter', ' '].includes(e.key)) return
    e.preventDefault()
    if (e.key === 'Enter') return launch()
    if (e.key === ' ') return fullPreview()
    const next = n + delta
    if (visible[next]) focusRow(visible[next], true)
    else if (page * perPage + next >= 0 && page * perPage + next < matches.length) {
      selected = matches[page * perPage + next]
      page += Math.sign(delta)
      draw()
      focusRow(selected, true)
    }
  }
  add.onchange = tree.onchange = (e) => {
    addFiles(e.target.files, e.target === tree).catch(e => show(e.message))
    e.target.value = ''
  }
  box.ondragover = (e) => { e.preventDefault(); e.stopPropagation(); box.classList.add('libDrop') }
  box.ondragleave = (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove('libDrop') }
  box.ondrop = (e) => {
    e.preventDefault()
    e.stopPropagation()
    box.classList.remove('libDrop')
    addFiles(e.dataTransfer.files).catch(e => show(e.message))
  }
  search.oninput = filter.onchange = sort.onchange = () => draw(true)
  q('[data-audit]').onclick = audit
  q('[data-migrate]').onclick = () => projectMigrate(matches.map((row) => row.file), download)
  q('[data-export]').onclick = async () => {
    try {
      const data = new TextEncoder().encode(JSON.stringify(libraryReport(matches), null, 2))
      if (await download('PhotoSuper 文稿清单.json', data, 'application/json')) show('已导出筛选结果')
    } catch (e) { show(e.message) }
  }
  q('[data-prev]').onclick = () => { page--; draw(); grid.scrollTop = 0 }
  q('[data-next]').onclick = () => { page++; draw(); grid.scrollTop = 0 }
  q('[data-add]').onclick = () => add.click()
  q('[data-folder]').onclick = () => tree.click()
  q('[data-archive-result]').onclick = () => lastArchive?.show()
  q('[data-clear]').onclick = () => {
    stop()
    for (const row of rows) row.file.release?.()
    rows = []
    lastArchive = selected = undefined
    working = false
    reset()
  }
  q('[data-close]').onclick = () => box.close()
  q('[data-preview]').onclick = fullPreview
  q('[data-open]').onclick = () => launch()
  q('[data-region]').onclick = () => launch(true)
  currentLibrary = { box, addFiles }
  scan()
  if (archive) return addFiles([archive])
}
