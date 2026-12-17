import { $, btn, options, escape, confirmKey } from './ui.js'
import { rowDetail } from './analysis-dialog.js'
import { decimal } from './analysis-overlay.js'
import { sampleColors, rulerData, defaultScale } from '../core/measurements.js'

const panels = { info: '信息', notes: '注释', log: '测量日志', groups: '计数' }
const b = (action, title, ico, text = '') => btn('analysis:' + action, ico, title, text, 14)
const choice = (id, label, values, v) =>
  `<select id="${id}" aria-label="${label}">${options(values, String(v))}</select>`
const group = (...body) => '<div class="analysisGroup">' + body.join('') + '</div>'
const hint = (message) => `<div class="analysisHint">${message}</div>`
function notes(d, s) {
  const list = d.notes || [],
    a = list[s.note]
  if (!a)
    return (
      hint('在画布上单击以添加注释。注释不会出现在合成图像中。') +
      group(b('noteTool', '使用注释工具', 'StickyNote', '注释工具'))
    )
  const i = s.note
  const names = Object.fromEntries(
    list.map((n, j) => [
      j,
      `${j + 1}. ${n.author || n.name || (n.kind === 'sound' ? '声音注释' : n.text?.slice(0, 30) || '无标题')}`,
    ]),
  )
  return (
    group(
      b('prevNote', '上一条注释', 'ChevronLeft'),
      choice('noteList', '切换注释', names, i),
      b('nextNote', '下一条注释', 'ChevronRight'),
      `<span>${i + 1} / ${list.length}</span>`,
    ) +
    group(
      `<input type="color" id="noteColor" aria-label="注释颜色" value="${escape(a.color)}"><input type="text" maxlength="255" placeholder="作者" aria-label="注释作者" id="noteAuthor" value="${escape(a.author)}">`,
      b('deleteNote', '删除当前注释', 'Trash2'),
    ) +
    (a.kind === 'text'
      ? `<textarea id="noteMessage" maxlength="262144" aria-label="注释内容" placeholder="写下注释…" style="border-left:3px solid ${a.color}">${escape(a.text)}</textarea>`
      : hint('声音注释保留原始录音，可调整位置和属性。')) +
    group(
      `<span class="note" id="notePosition">X ${a.x}　Y ${a.y}</span>`,
      b('noteTool', '定位及移动注释', 'StickyNote', '定位'),
      b('export', '导出注释…', 'Download'),
    ) +
    hint('移开焦点或按 ' + confirmKey + ' 保存编辑。按 Esc 放弃当前输入。')
  )
}
function log(d, s) {
  const list = d.measureLog || [],
    a = list[s.log]
  const scale = d.measureScale || defaultScale
  const actions = group(
    b('record', '记录测量…', 'Plus', '记录'),
    b('table', '打开完整日志…', 'PanelTop', '表格'),
    b('export', '导出测量数据…', 'Download', '导出'),
  )
  if (!a)
    return (
      actions +
      hint('可以从选区、计数组、颜色取样点或标尺记录数据。') +
      group(
        b(
          'scale',
          '设置测量比例…',
          'Ruler',
          escape(decimal(scale.pixels) + ' px = ' + decimal(scale.length) + ' ' + scale.units),
        ),
      )
    )
  const first = Math.min(Math.max(0, list.length - 180), Math.max(0, s.log - 90))
  const rows = list.slice(first, first + 180).map((item, k) => {
    const j = first + k
    return `<button data-analysis-log="${j}" aria-pressed="${s.log === j}"><span>${j + 1}　${escape(item.label)}</span><b>${rowDetail(item, true)}</b></button>`
  })
  return (
    actions +
    `<div class="measureRecords">${rows.join('')}</div>` +
    group(
      b('prevLog', '上一条测量', 'ChevronLeft'),
      s.log + 1 + ' / ' + list.length,
      b('nextLog', '下一条测量', 'ChevronRight'),
      b('label', '重命名当前条目', 'Pencil'),
      b('deleteLog', '删除当前条目', 'Trash2'),
      b('clearLog', '清空测量日志', null, '清空'),
    ) +
    rowDetail(a)
  )
}
function groups(d, s) {
  const items = d.countGroups || []
  const total = items.reduce((sum, g) => sum + g.points.length, 0)
  const more = group(
    b('newGroup', '新建计数组', 'FolderPlus', '新建组'),
    b('auto', '从选区自动计数…', 'Wand', '自动计数'),
    b('record', '记录测量…', 'Plus'),
  )
  const list = items
    .map((g, k) =>
      group(
        b('visible-' + k, g.visible ? '隐藏此组' : '显示此组', g.visible ? 'Eye' : 'EyeOff'),
        `<button data-action="analysis:group-${k}" aria-pressed="${k === s.group}" class="measureGroup"><i style="background:${g.color}"></i><span>${escape(g.name)}</span><b>${g.points.length}</b></button>`,
        b('editGroup-' + k, '计数组属性…', 'Settings2'),
      ),
    )
    .join('')
  return (
    group(`<b>标记总数　${total}</b><span class="note">${items.length} 组</span>`) +
    more +
    (items.length
      ? '<div class="measureGroups">' +
        list +
        '</div>' +
        group(
          b('earlier', '将此组上移', 'ArrowUp'),
          b('later', '将此组下移', 'ArrowDown'),
          b('clearCount', '清除组内所有标记', null, '清除标记'),
          b('deleteGroup', '删除计数组', 'Trash2'),
        )
      : '') +
    hint('单击添加，拖动改变位置。按住 ⌥ 单击删除并自动重新编号。自动计数采用当前选区。')
  )
}
const modes = { rgb: 'sRGB', cmyk: 'CMYK', lab: 'Lab', hsb: 'HSB', nativeRgb: '合成 RGB', ink: '油墨总量' }
function channel(v, mode) {
  if (v.outside) return '画布外'
  const numbers = Array.isArray(v[mode]) ? v[mode] : [v[mode]]
  const fmt = mode === 'nativeRgb' ? 4 : mode === 'rgb' ? 0 : 1
  return numbers.map((n) => decimal(n, fmt)).join('  ') + (mode === 'cmyk' || mode === 'ink' ? ' %' : '')
}
const swatch = (r, label) =>
  !r.hex
    ? '<i></i>'
    : `<button data-action="analysis:swatch-${Math.floor(r.x)},${Math.floor(r.y)},${r.diameter}" class="analysisInk" title="${label} · ${r.hex}" aria-label="设为前景色 ${r.hex}" style="background:${r.hex}"></button>`
function info(d, s) {
  const readout =
    group(choice('readOne', '第一读数', modes, s.one), choice('readTwo', '第二读数', modes, s.two)) +
    '<div id="analysisLive" class="measureRead"><span class="note">移动指针以查看合成图像读数</span></div>'
  const bar = group(
    b('sampleTool', '使用颜色取样器', 'Crosshair', '取样器'),
    b('rulerTool', '使用标尺工具', 'Ruler', '标尺'),
    b('record', '记录测量…', 'Plus', '记录'),
  )
  let ruler = ''
  if (d.rulerPoints)
    ruler = `<div class="measureRead">${rowDetail({ row: rulerData(d.rulerPoints, d.measureScale), scale: d.measureScale || defaultScale, date: '', document: '' })}</div>`
  const pts = sampleColors(d, (d.samplers || []).slice(0, 64), s.diameter)
  const list = pts
    .map(
      (r, i) => `<div class="measureRow" data-active="${i === s.sampler}">
 ${swatch(r, '取样 ' + (i + 1))}<button data-action="analysis:sample-${i}" title="取样点 X ${decimal(r.x)}  Y ${decimal(r.y)}"><span>#${i + 1}　${r.hex || '画布外'}</span><span>${channel(r, s.one)}<br>${channel(r, s.two)}</span></button>${b('deleteSample-' + i, '删除取样点 ' + (i + 1), 'X')}</div>`,
    )
    .join('')
  return (
    readout +
    bar +
    list +
    ruler +
    (!pts.length && !ruler
      ? hint('按住 Shift 用吸管单击可固定取样点。取样按不透明度加权，RGB 显示使用 sRGB。')
      : '')
  )
}
export function dragWindow(el, title) {
  const clamp = (a, min, max) => Math.min(Math.max(min, max), Math.max(min, a))
  function position(x, y) {
    el.style.right = 'auto'
    el.style.left = clamp(x, 0, innerWidth - el.offsetWidth) + 'px'
    el.style.top = clamp(y, 32, innerHeight - 64) + 'px'
    el.style.maxHeight = Math.max(70, innerHeight - el.offsetTop - 6) + 'px'
  }
  title.onpointerdown = (e) => {
    if (e.button !== 0 || e.target.closest('button,select')) return
    const x = el.offsetLeft - e.clientX,
      y = el.offsetTop - e.clientY
    title.setPointerCapture(e.pointerId)
    title.onpointermove = (t) => position(x + t.clientX, y + t.clientY)
    title.onpointerup = title.onpointercancel = () => {
      title.onpointermove = null
    }
  }
  window.addEventListener('resize', () => {
    if (!el.hidden && el.style.left) position(el.offsetLeft, el.offsetTop)
  })
}
export function analysisPanel(h) {
  const panel = document.createElement('section')
  panel.id = 'analysisWindow'
  panel.hidden = true
  panel.innerHTML = `<div class="analysisTitle">${choice('analysisPanel', '分析面板', panels, 'info')}<span></span>${b('close', '关闭面板', 'X')}</div><div id="analysisBody"></div>`
  document.body.appendChild(panel)
  dragWindow(panel, $('.analysisTitle'))
  const body = $('#analysisBody')
  $('#analysisPanel').onchange = (e) => h.show(e.target.value)
  let activeTab,
    activePanel,
    pending,
    editing = false
  function render() {
    const tab = h.tab(),
      s = h.state(),
      d = tab.doc
    panel.hidden = !s.panel
    if (!s.panel || editing) return
    $('#analysisPanel').value = s.panel
    const y = s.panel === activePanel && activeTab === tab ? body.scrollTop : 0
    activeTab = tab
    activePanel = s.panel
    try {
      body.innerHTML = { info, groups, notes, log }[s.panel](d, s)
      body.scrollTop = y
    } catch (error) {
      body.innerHTML = hint(escape(error.message))
      return
    }
    const bind = (id, k, transform = (x) => x) => {
      const el = $('#' + id)
      if (el)
        el.onchange = (e) =>
          h.safe(() => {
            s[k] = transform(e.target.value)
            h.redraw()
          })
    }
    bind('noteList', 'note', Number)
    bind('readOne', 'one')
    bind('readTwo', 'two')
    const preserve = (id, field) => {
      const el = $('#' + id)
      if (!el) return
      let old = el.value
      el.onkeydown = (e) => {
        if (e.isComposing) return
        e.stopPropagation()
        if (e.key === 'Escape') {
          el.value = old
          el.blur()
        }
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || id !== 'noteMessage')) {
          e.preventDefault()
          el.blur()
        }
        if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
          e.preventDefault()
          el.blur()
          h.safe(() => h.cmd('save'))
        }
      }
      el.onchange = () =>
        h.safe(() => {
          if (el.value === tab.doc.notes?.[s.note]?.[field] || tab !== h.tab()) return
          editing = true
          try {
            const note = tab.doc.notes[s.note]
            if (note[field] !== el.value) {
              h.edit({ op: 'note', action: 'set', index: s.note, [field]: el.value }, '编辑注释')
              if (field === 'author') s.author = el.value
              if (field === 'color') s.color = el.value
            }
            old = el.value
            const n = tab.doc.notes[s.note]
            $('#noteList').selectedOptions[0].textContent =
              `${s.note + 1}. ${n.author || n.name || n.text?.slice(0, 30) || '无标题'}`
            if ($('#noteMessage')) $('#noteMessage').style.borderLeftColor = n.color
          } catch (error) {
            el.focus()
            throw error
          } finally {
            editing = false
          }
        })
    }
    preserve('noteMessage', 'text')
    preserve('noteAuthor', 'author')
    preserve('noteColor', 'color')
    for (const row of body.querySelectorAll('[data-analysis-log]'))
      row.onclick = () => {
        s.log = +row.dataset.analysisLog
        render()
      }
    const row = body.querySelector('[data-analysis-log][aria-pressed=true]')
    if (row) row.scrollIntoView({ block: 'nearest' })
  }
  function live(p) {
    if (panel.hidden || !$('#analysisLive') || pending) return
    pending = requestAnimationFrame(() => {
      pending = null
      const el = $('#analysisLive')
      if (!el || panel.hidden || !h.tab()) return
      try {
        const s = h.state(),
          r = sampleColors(h.tab().doc, [p], s.diameter)[0]
        el.innerHTML = `<div class="analysisGroup">${swatch(r, '当前颜色')}<b>${r.hex || '画布外'}</b>X ${Math.floor(p.x)}　Y ${Math.floor(p.y)}</div>
       <div class="measureList"><span>${modes[s.one]}</span><b>${channel(r, s.one)}</b><span>${modes[s.two]}</span><b>${channel(r, s.two)}</b><span>不透明度</span><b>${decimal(r.opacity)} %</b></div>`
      } catch (err) {
        el.textContent = err.message
      }
    })
  }
  return { render, live }
}
