import { migrationReport } from '../core/migration.js'
import { needsPreviewCheck } from '../core/preview-source.js'
import { typeNames } from '../core/document.js'
import { documentFonts } from './local-fonts.js'
import { readback } from './background-save.js'
import { escape } from './ui.js'
import { icon } from './icons.js'

const kinds = { group: 'Layers', text: 'Type', smart: 'Box', vector: 'PenTool', adjustment: 'Contrast', pixel: 'Image' }
const labels = { ready: '常规', review: '复核', protected: '受限' }
const statusText = { exact: '本机已匹配', family: '家族匹配', missing: '未匹配', unchecked: '未确认' }
const assetText = { linked: '外部链接', embedded: '已嵌入', unavailable: '无原件' }
const mb = (bytes) => bytes < 1048576 ? (bytes / 1024).toFixed(1) + ' KiB' : (bytes / 1048576).toFixed(2) + ' MiB'
const badge = (level, label) => '<span class="mgBadge" data-level="' + level + '">' + label + '</span>'
const panelButton = (id, label, ico) =>
  '<button type="button" data-do="' + id + '">' + (ico ? icon(ico, 14) : '') + label + '</button>'

function layerAction(row) {
  if (row.level === 'protected') return ''
  if (row.type === 'text') return panelButton('editText', '编辑文字')
  if (row.type === 'smart') return panelButton('smart-edit', '编辑内容')
  if (row.type === 'vector') return panelButton('path-edit', '编辑形状')
  if (row.type === 'adjustment') return panelButton('editAdjustment', '调整参数')
  return ''
}

// The preview comes from the active canvas. An outline shows the selected
// item's raster bounds, independently of the current viewport and zoom.
function preview(canvas, picture) {
  const ratio = Math.min(620 / picture.width, 374 / picture.height)
  canvas.width = Math.max(1, Math.round(picture.width * ratio))
  canvas.height = Math.max(1, Math.round(picture.height * ratio))
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(picture, 0, 0, canvas.width, canvas.height)
}
export function migrationPanel({ doc, psb, name, profile, picture, download, run }) {
  const box = document.createElement('dialog')
  box.className = 'migration'
  box.setAttribute('aria-labelledby', 'mg-title')
  const controller = new AbortController()
  const { signal } = controller
  let report = migrationReport(doc), checked, fontsPending = report.fonts.length > 0
  let section = report.stats.review + report.stats.protected ? 'review' : 'all'
  let limit = 60, active = -1, rows = [], layerById = new Map()
  box.innerHTML = `<div class="dialog-title"><strong id="mg-title">${icon('Scan', 17)} PSD 迁移检查</strong>
    <span class="mgName" title="${escape(name)}">${escape(name)}</span>
    <button data-close aria-label="关闭检查">${icon('X')}</button></div>
    <div class="mgBody">
      <aside class="mgSummary">
        <div class="mgPreview"><div class="mgFrame checked"><canvas></canvas><span hidden></span></div></div>
        <div class="mgSpecs"><strong>${escape(report.format)}　${escape(doc.mode)} / ${doc.depth} 位</strong>
          <span>${doc.width} × ${doc.height} px</span><span>${escape(profile)}</span></div>
        <div class="mgDelivery"><strong>${report.editable ? '保存策略' : '只读预览'}</strong>
          <p>${!report.editable ? '保留原文件，也可以复制合成图到新文档后编辑。' :
            report.originalBytes && psb === !!doc.psb ? '未编辑时可原字节另存。编辑后按修改范围更新图层与通道。'
            : '存为分层 ' + (psb ? 'PSB' : 'PSD') + ' 工作副本，保留源文件。'}</p>
          ${report.handoff16 ? '<p>交付时可在另存为中选择 Photoshop 16 位色阶。</p>' : ''}
          ${report.warnings.length ? '<details><summary>文档提示（' + report.warnings.length + '）</summary>' +
            report.warnings.map((s) => '<p>' + escape(s) + '</p>').join('') + '</details>' : ''}
        </div>
        <div class="mgRun">
          ${needsPreviewCheck(report.previewState)
            ? panelButton('rebuildComposite', '按图层重建预览…', 'Layers') : ''}
          <button data-test>${icon('ShieldCheck')} 试保存并重开</button>
          <div data-result role="status">仅在内存中运行，检查图层记录与可见像素。不会写入磁盘。</div>
        </div>
      </aside>
      <section class="mgInventory">
        <div class="mgTabs" aria-label="检查项目"></div>
        <label class="mgFilter">${icon('Search')}<input type="search" autofocus placeholder="查找图层、字体或素材" aria-label="筛选检查结果"></label>
        <div class="mgRows"></div>
        <div class="mgDetail"></div>
      </section>
    </div>
    <div class="actions">${panelButton('export', '导出清单', 'Download')}
      <span class="mgNote">本机检查结果需在目标 Photoshop 中复核</span>
      ${panelButton('proof', '像素对照', 'ArrowLeftRight')}
      ${panelButton('smart-saveCopy', '另存为…', 'Save')}
    </div>`
  const q = (sel) => box.querySelector(sel)
  q('[data-do="smart-saveCopy"]').classList.add('primary')
  const list = q('.mgRows'), detail = q('.mgDetail'), input = q('input')
  document.body.append(box)
  box.addEventListener('close', () => {
    controller.abort()
    box.remove()
  }, { once: true })
  box.showModal()
  preview(q('canvas'), picture)
  const frame = q('.mgFrame'), canvas = q('canvas')
  function size() {
    const holder = q('.mgPreview')
    const ratio = Math.min(holder.clientWidth / canvas.width, holder.clientHeight / canvas.height)
    frame.style.width = Math.max(1, Math.round(canvas.width * ratio)) + 'px'
    frame.style.height = Math.max(1, Math.round(canvas.height * ratio)) + 'px'
  }
  size()
  const observer = new ResizeObserver(size)
  observer.observe(q('.mgPreview'))
  box.addEventListener('close', () => observer.disconnect(), { once: true })

  function createRow(row) {
    if (section === 'fonts') {
      const status = row.status
      return { row, ids: row.ids, title: row.name, info: row.family + ' · ' + row.ids.length + ' 个图层',
        level: status === 'exact' && !row.missingGlyphs ? 'ready' : status === 'missing' ? 'protected' : 'review',
        badge: fontsPending ? '核对中' : row.missingGlyphs ? '缺 ' + row.missingGlyphs + ' 字' : statusText[status], icon: 'Type' }
    }
    if (section === 'assets')
      return { row, ids: row.ids, title: row.name,
        info: [row.format.toUpperCase(), row.bytes ? mb(row.bytes) : '', row.ids.length + ' 个实例'].filter(Boolean).join(' · '),
        level: row.kind === 'embedded' ? 'ready' : row.kind === 'linked' ? 'review' : 'protected',
        badge: assetText[row.kind], icon: row.kind === 'linked' ? 'Link2' : 'Box' }
    return { row, ids: [row.id], title: row.name,
      info: [typeNames[row.type], !row.visible ? '隐藏' : '', row.notes[0]?.message].filter(Boolean).join(' · '),
      level: row.level, badge: labels[row.level], icon: kinds[row.type] || 'Layers' }
  }

  function choose(i) {
    const item = rows[i]
    list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false')
    active = i
    list.querySelector('[data-row="' + i + '"]')?.setAttribute('aria-pressed', 'true')
    const overlay = q('.mgFrame span')
    overlay.hidden = true
    if (!item) {
      detail.innerHTML = '<p>可切换检查项目或清空筛选条件。</p>'
      return
    }
    const { row, ids } = item
    let buttons = '', description = ''
    if (section === 'fonts') {
      description = row.editable + ' 个文字图层可替换。' +
        (row.missingGlyphs ? '已核对 ' + row.checkedGlyphs + ' 个字符，缺少 ' + row.missingGlyphs + ' 个。可在批量替换中只补缺字。' :
          row.status === 'exact' ? '已找到本机字体，行距和换行仍需复核。' :
          row.status === 'family' ? '家族可用，具体字重与原字体可能不同。' : '替换前可检查每个匹配区域的文字。')
      if (row.editable) buttons = panelButton('replaceFont', '替换此字体…', 'Type')
      if (report.editable && report.fonts.some(f => f.editable))
        buttons += panelButton('mapFonts', '批量替换字体…')
    } else if (section === 'assets') {
      description = row.kind === 'linked' ? '未自动访问外部路径。重新链接时请确认源图和共享实例。'
        : row.kind === 'embedded' ? '原件已嵌入文档，可提取到本地。' : '当前仅有图层预览，可指定新的源文件。'
      if (report.editable) buttons = row.kind === 'linked' ? panelButton('smart-relink', '重新链接…', 'Link2') + panelButton('linkBatch', '批量整理…')
        : row.kind === 'embedded' ? panelButton('smart-extract', '提取原件…', 'Download') : panelButton('smart-replace', '替换内容…')
    } else {
      description = [...new Set(row.notes.map((item) => item.message))].join('。') || '未识别到此图层的特殊兼容问题。'
      buttons = layerAction(row)
      if (row.level !== 'protected' && row.notes.some(n => n.code === 'patternScale'))
        buttons += panelButton('pattern:smooth', '对照旧版图案…', 'Grid2x2')
      if (row.fonts.length) buttons += panelButton('fonts', '查看字体')
      if (row.type === 'smart') buttons = panelButton('assets', '查看素材')
    }
    const picks = ids.map((id) => layerById.get(id)).filter(Boolean)
    detail.innerHTML = '<div class="mgSelected"><b>' + escape(item.title) + '</b></div><p>' + escape(description) +
      '</p><div class="mgTools">' + (picks.length > 1 ? '<select aria-label="选择关联图层">' +
        picks.map((l) => '<option value="' + l.id + '">#' + l.id + '　' + escape(l.name) + '</option>').join('') + '</select>' : '') +
      buttons + panelButton('jump', '定位图层', 'Crosshair') + '</div>'
    const bounds = () => {
      const layer = layerById.get(+(detail.querySelector('select')?.value ?? ids[0]))
      const rect = layer?.box
      overlay.hidden = !rect || !rect.w || !rect.h
      if (!overlay.hidden) Object.assign(overlay.style, {
        left: 100 * rect.x / doc.width + '%', top: 100 * rect.y / doc.height + '%',
        width: 100 * rect.w / doc.width + '%', height: 100 * rect.h / doc.height + '%',
      })
    }
    detail.onchange = bounds
    bounds()
  }

  function draw(keep = false) {
    const stats = report.stats
    layerById = new Map(report.layers.map((l) => [l.id, l]))
    q('.mgTabs').innerHTML = [
      ['review', '待复核', stats.review + stats.protected], ['all', '全部图层', stats.layers],
      ['fonts', '字体', stats.fonts], ['assets', '素材', report.assets.length],
    ].map(([key, title, count]) => '<button data-tab="' + key + '" aria-pressed="' + (section === key) + '">' +
      title + '<small>' + count + '</small></button>').join('')
    const filter = input.value.trim().toLowerCase()
    const data = section === 'review' ? report.layers.filter((l) => l.level !== 'ready')
      : section === 'all' ? report.layers : report[section]
    const old = keep && rows[active]
    const scroll = keep ? list.scrollTop : 0
    rows = data.map(createRow).filter((item) => !filter || [item.title, item.info, item.badge, ...(item.row.fonts || []),
      ...item.ids.map((id) => layerById.get(id)?.name), ...(item.row.notes || []).map((v) => v.message)]
      .join(' ').toLowerCase().includes(filter))
    list.innerHTML = rows.slice(0, limit).map((entry, i) =>
      '<button data-row="' + i + '" aria-pressed="false">' + icon(entry.icon, 17) +
      '<span><b>' + escape(entry.title) + '</b><small>' + escape(entry.info) + '</small></span>' +
      badge(entry.level, entry.badge) + '</button>').join('') +
      (rows.length > limit ? '<button data-more>显示更多 · 还有 ' + (rows.length - limit) + ' 条</button>' : '')
    if (!rows.length) list.innerHTML = '<div class="mgEmpty">' + icon(filter ? 'Search' : 'Check', 26) +
      (filter ? '没有匹配的结果' : section === 'review' ? '没有需要特别复核的图层' :
        section === 'assets' ? '未发现智能对象素材' : section === 'fonts' ? '未发现文字字体' : '没有图层') + '</div>'
    list.scrollTop = scroll
    const existing = old ? rows.findIndex((v) => v.title === old.title && v.ids[0] === old.ids[0]) : -1
    choose(existing >= 0 ? existing : rows.length ? 0 : -1)
  }
  input.oninput = () => { limit = 60; draw() }
  list.onkeydown = (e) => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return
    e.preventDefault()
    const i = Math.max(0, Math.min(active + (e.key === 'ArrowDown' ? 1 : -1), rows.length - 1))
    if (i >= limit) { limit += 60; draw(true) }
    choose(i)
    list.querySelector('[data-row="' + i + '"]')?.focus()
  }
  function switchTo(next, find = '') {
    section = next
    input.value = find
    limit = 60
    draw()
  }
  box.onclick = async (e) => {
    const b = e.target.closest('button')
    if (!b) return
    const data = b.dataset
    if ('close' in data) return box.close()
    if (data.tab) return switchTo(data.tab)
    if ('row' in data) return choose(+data.row)
    if ('more' in data) { limit += 60; return draw(true) }
    const target = q('[data-result]')
    if ('test' in data) {
      b.disabled = true
      target.dataset.status = 'running'
      target.textContent = '正在编码文档并检查图层、通道和像素…'
      try {
        const { report: result } = await readback(doc, signal, psb)
        if (signal.aborted) return
        checked = result
        const m = result.metrics, issues = result.structure.count
        target.dataset.status = m.affected || issues ? 'review' : 'pass'
        target.textContent = result.format + ' · ' + mb(result.bytes) + ' · ' +
          (issues ? issues + ' 处结构差异' : '图层结构一致') + '。' +
          (m.changed ? '最大通道差 ' + m.max + '，' + m.affected + ' 像素超出 ±2。' : '可见像素和透明度一致。')
      } catch (error) {
        checked = { engine: 'PhotoSuper', error: error.message }
        target.dataset.status = 'error'
        target.textContent = '读回未通过。' + error.message
      } finally { b.disabled = false }
      return
    }
    if (data.do === 'export') {
      b.disabled = true
      try {
        const json = JSON.stringify({ name, ...report, roundtrip: checked }, null, 2)
        if (await download(name.replace(/\.[^.]+$/, '') + ' - 迁移清单.json', new TextEncoder().encode(json), 'application/json'))
          b.textContent = '已导出清单'
      } catch (error) { target.dataset.status = 'error'; target.textContent = error.message }
      finally { b.disabled = false }
      return
    }
    const item = rows[active]
    const id = +(detail.querySelector('select')?.value ?? item?.ids[0])
    if (data.do === 'fonts') return switchTo('fonts', item.row.fonts.length === 1 ? item.row.fonts[0] : '')
    if (data.do === 'assets') {
      switchTo('assets')
      const index = rows.findIndex((r) => r.ids.includes(id))
      if (index >= 0) {
        if (index >= limit) { limit = index + 1; draw() }
        choose(index)
        list.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
      }
      return
    }
    if (data.do) {
      box.close()
      run(data.do, id, item?.row)
    }
  }
  draw()
  if (fontsPending) {
    q('[data-do="export"]').disabled = true
    documentFonts(doc, signal).then((matches) => {
      if (signal.aborted) return
      report = migrationReport(doc, matches)
      fontsPending = false
      if (section === 'review' && !report.stats.review && !report.stats.protected) section = 'all'
      draw(true)
    }).catch(() => { fontsPending = false; draw(true) })
      .finally(() => { q('[data-do="export"]').disabled = false })
  }
}
