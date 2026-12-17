import { $, btn, line, options, field, escape, showDialog } from './ui.js'
import { analysisPanel } from './analysis-panel.js'
import { analysisDialogs, diameters } from './analysis-dialog.js'
import { drawAnalysis, lineValues, closestPoint, nearLine, rulerDraft } from './analysis-overlay.js'
import { sampleColors, rulerData } from '../core/measurements.js'
import { canSamplePaint } from '../core/paint-color.js'
import { sampleInk } from './color.js'
import { check } from '../core/surface.js'

const names = ['pipette', 'sampler', 'rulerTool', 'note', 'count']
const b = (action, title, ico, text = '', enabled = true) =>
  btn('analysis:' + action, ico, title, text, 15, enabled ? '' : 'disabled')
const info = b('info', '信息面板 F8', 'Info', '信息')
const record = b('record', '记录测量…', 'Plus', '记录')
const fixed = (x, min, max) => Math.min(max, Math.max(min, x))
const coord = (n) => Math.round(n * 16) / 16
const xy = (p) => ({ x: p.x, y: p.y })
const noteTime = () => 'D:' + new Date().toISOString().replace(/\D/g, '').slice(0, 14) + 'Z'
export function analysisTools(host) {
  const { tab, tool, apply, viewport, paper, cmd, context, safe, setColor } = host
  let draft = null
  const active = () => names.includes(tool())
  const state = () => {
    const t = tab(),
      d = t.doc
    const s = (t.analysisState ??= {
      diameter: 1,
      note: 0,
      group: 0,
      point: -1,
      sampler: 0,
      log: 0,
      author: '',
      color: '#ffff83',
      one: 'rgb',
      two: 'cmyk',
      panel: null,
    })
    for (const [k, list] of Object.entries({
      note: d.notes,
      group: d.countGroups,
      sampler: d.samplers,
      log: d.measureLog,
    }))
      s[k] = fixed(s[k], 0, Math.max(0, (list?.length || 1) - 1))
    return s
  }
  function edit(op, label) {
    return apply(op, label, tab().selected)
  }
  function draw(doc = tab().doc) {
    if (!tab()) return
    if (draft && draft.doc !== tab().doc) draft = null
    drawAnalysis(host, state(), draft, doc)
  }
  function redraw() {
    context()
    draw()
  }
  function show(name) {
    state().panel = name
    panel.render()
    draw()
  }
  const h = { ...host, edit, redraw, show, state }
  const panel = analysisPanel(h)
  function changeTool(name) {
    draft = null
    const s = state()
    if (name === 'note') {
      s.hideNotes = false
      s.panel = 'notes'
    }
    if (name === 'count') {
      s.hideCount = false
      s.panel = 'groups'
    }
    if (name === 'sampler' || name === 'rulerTool') {
      s.panel = 'info'
      s.hideSamples = false
    }
  }
  function bar() {
    const d = tab().doc,
      s = state()
    if (tool() === 'sampler' || tool() === 'pipette')
      return `<label>取样大小 <select id="sampleDiameter">${options(diameters, String(s.diameter))}</select></label>${line}${info}${tool() === 'sampler' ? record + b('clearSample', '清除全部取样点', 'Trash2', '清除全部', !!d.samplers?.length) : ''}<span class="hint">${tool() === 'sampler' ? '拖动取样点 · ⌥ 单击删除' : '合成图像 · ⇧ 单击固定取样'}</span>`
    if (tool() === 'rulerTool')
      return `<span id="rulerRead">${escape(lineValues(d.rulerPoints, d.measureScale)) || '拖动测量长度与角度'}</span>${line}${b('scale', '设置测量比例…', 'Ruler', '比例')}${b('marker', '置入比例标记…', null, '比例标记')}${record}${b('straighten', '按测量线拉直画布', 'RotateCw', '拉直', !!d.rulerPoints)}${b('clearRuler', '清除测量线', 'X', '清除', !!d.rulerPoints)}<span class="hint">⇧ 约束角度 · ⌥ 延伸第二条线</span>`
    if (tool() === 'note')
      return `<label>作者 <input id="nextNoteAuthor" maxlength="255" value="${escape(s.author)}" placeholder="可选"></label><label>颜色 <input type="color" id="nextNoteColor" value="${s.color}"></label>${line}${b('notes', '注释面板', 'StickyNote', '注释' + (d.notes?.length ? '  ' + d.notes.length : ''))}${b('clearNotes', '清除所有注释', 'Trash2', '清除全部', !!d.notes?.length)}<span class="hint">单击创建 · 拖动定位 · ⌥ 单击删除</span>`
    const groups = d.countGroups || [],
      g = groups[s.group]
    const menu = Object.fromEntries(groups.map((group, i) => [i, group.name]))
    return `计数 <b>${g?.points.length || 0}</b>${line}${g ? `<select id="countGroup" aria-label="计数组">${options(menu, String(s.group))}</select>${b('visible-' + s.group, g.visible ? '隐藏此组' : '显示此组', g.visible ? 'Eye' : 'EyeOff')}` : ''}${b('newGroup', '新建计数组…', 'FolderPlus')}${b('groups', '计数面板', 'ListOrdered')}${g ? `<input aria-label="计数颜色" id="countColor" type="color" value="${g.color}"><label>标记 <input id="countSize" type="number" min="1" max="10" value="${g.size}"></label><label>标签 <input id="countFont" type="number" min="8" max="72" value="${g.fontSize}"></label>` : ''}${line}${b('auto', '从选区自动计数…', 'Wand', '自动计数')}${record}${b('clearCount', '清除组内所有标记', null, '清除', !!g?.points.length)}`
  }
  function bind() {
    panel.render()
    if (!active()) return
    const s = state()
    function on(id, handler) {
      const el = $(id)
      if (el) el.onchange = () => safe(() => handler(el.value))
    }
    on('#sampleDiameter', (v) => {
      s.diameter = +v
      panel.render()
    })
    on('#countGroup', (v) => {
      s.group = +v
      s.point = -1
      redraw()
    })
    on('#nextNoteAuthor', (v) => (s.author = v))
    on('#nextNoteColor', (v) => (s.color = v))
    for (const [id, key] of [
      ['#countSize', 'size'],
      ['#countFont', 'fontSize'],
      ['#countColor', 'color'],
    ]) {
      on(id, (v) =>
        edit(
          { op: 'count', action: 'setGroup', group: s.group, [key]: key === 'color' ? v : +v },
          '编辑计数组',
        ),
      )
    }
  }
  function command(key) {
    const s = state(),
      d = tab().doc
    const [action, arg] = key.split('-'),
      i = Number(arg)
    if (arg === undefined && analysisDialogs(h, s, action)) return
    const group = s.group,
      groups = d.countGroups || []
    const count = (action, data, label) => edit({ op: 'count', action, group, ...data }, label)
    const measure = (action, label) => edit({ op: 'measurement', action, index: s.log }, label)
    const ask = (label, fn) => showDialog(label, '<div>确定继续吗？可以从历史记录撤销。</div>', '确定', fn)
    switch (action) {
      case 'close':
        return show(null)
      case 'info':
      case 'log':
      case 'notes':
      case 'groups':
        return show(action)
      case 'showNotes':
        s.hideNotes = !s.hideNotes
        return draw()
      case 'showCount':
        s.hideCount = !s.hideCount
        return draw()
      case 'showSamples':
        s.hideSamples = !s.hideSamples
        return draw()
      case 'color':
        return setColor('#' + arg)
      case 'swatch': {
        const [x, y, diameter] = arg.split(',').map(Number)
        return sampleInk(d, sampleColors(d, [{ x, y }], diameter)[0])
      }
      case 'rulerTool':
        return cmd('tool-rulerTool')
      case 'sampleTool':
        return cmd('tool-sampler')
      case 'noteTool':
        return cmd('tool-note')
      case 'sample':
        s.sampler = i
        return cmd('tool-sampler')
      case 'clearSample':
        return edit({ op: 'sampler', action: 'clear' }, '清除颜色取样点')
      case 'deleteSample':
        return edit({ op: 'sampler', action: 'delete', index: i }, '删除颜色取样点')
      case 'clearRuler':
        return edit({ op: 'measurement', action: 'clearRuler' }, '清除测量线')
      case 'straighten': {
        const { angle } = rulerData(d.rulerPoints)
        const delta = angle - Math.round(angle / 90) * 90
        check(Math.abs(delta) > 0.0001, '测量线已沿水平或垂直方向')
        return edit({ op: 'rotateCanvas', angle: delta }, '按测量线拉直画布')
      }
      case 'prevNote':
      case 'nextNote':
        s.note = (s.note + (action === 'prevNote' ? -1 : 1) + d.notes.length) % d.notes.length
        return redraw()
      case 'deleteNote':
        return edit({ op: 'note', action: 'delete', index: s.note }, '删除注释')
      case 'clearNotes':
        return ask('清除全部注释', () => edit({ op: 'note', action: 'clear' }, '清除全部注释'))
      case 'visible':
        return count('setGroup', { group: i, visible: !groups[i].visible }, '切换计数组可见性')
      case 'group':
        s.group = i
        s.point = -1
        return cmd('tool-count')
      case 'editGroup':
        s.group = i
        return analysisDialogs(h, s, 'group')
      case 'earlier':
      case 'later': {
        const to = group + (action === 'earlier' ? -1 : 1)
        if (to < 0 || to >= groups.length) return
        s.group = to
        return count('moveGroup', { to }, '移动计数组')
      }
      case 'deleteGroup':
        return ask('删除计数组及其标记', () => count('deleteGroup', {}, '删除计数组'))
      case 'clearCount':
        return ask('清除本组全部标记', () => count('clear', {}, '清除计数'))
      case 'prevLog':
      case 'nextLog':
        s.log = (s.log + (action === 'prevLog' ? -1 : 1) + d.measureLog.length) % d.measureLog.length
        return redraw()
      case 'deleteLog':
        return measure('delete', '删除测量记录')
      case 'clearLog':
        return ask('清空测量日志', () => measure('clearLog', '清空测量日志'))
      case 'label':
        return showDialog(
          '测量标签',
          field('标签', 'label', d.measureLog[s.log].label, 'text', 'maxlength="255" autofocus'),
          '确定',
          (v) => edit({ op: 'measurement', action: 'rename', index: s.log, label: v.label }, '更改测量标签'),
        )
    }
  }
  function point(e) {
    const r = paper.getBoundingClientRect(),
      z = tab().zoom
    return { x: coord((e.clientX - r.left) / z), y: coord((e.clientY - r.top) / z) }
  }
  const inside = (d, p) => p.x >= 0 && p.y >= 0 && p.x < d.width && p.y < d.height
  function start(e, kind) {
    if (!names.includes(kind)) return false
    if (draft) return true
    const s = state(),
      d = tab().doc,
      p = point(e),
      z = tab().zoom,
      r = 8 / z
    if (kind === 'pipette' && !e.shiftKey && s.diameter === 1 && !canSamplePaint(d) && !e.altKey) return false
    if (kind === 'pipette' && !e.shiftKey) {
      if (inside(d, p)) sampleInk(d, sampleColors(d, [p], s.diameter)[0], e.altKey)
      return true
    }
    if (kind === 'pipette') kind = 'sampler'
    const capture = (opts) => {
      viewport.setPointerCapture(e.pointerId)
      draft = { kind, pid: e.pointerId, origin: p, doc: d, ...opts }
      draw()
    }
    const focus = () => {
      $('#noteMessage')?.focus({ preventScroll: true })
    }
    if (kind === 'note') {
      const index = s.hideNotes
        ? -1
        : (d.notes || []).findLastIndex(
            (n) =>
              (p.x - n.x) * z >= -3 &&
              (p.x - n.x) * z <= 20 &&
              (p.y - n.y) * z >= -3 &&
              (p.y - n.y) * z <= 22,
          )
      s.hideNotes = false
      s.panel = 'notes'
      if (index >= 0) {
        s.note = index
        if (e.altKey) command('deleteNote')
        else {
          panel.render()
          capture({ index, p: xy(d.notes[index]) })
        }
      } else if (!e.altKey && inside(d, p)) {
        s.note = d.notes?.length || 0
        edit(
          { op: 'note', action: 'add', ...p, author: s.author, color: s.color, date: noteTime() },
          '添加注释',
        )
        focus()
      }
      return true
    }
    if (kind === 'count') {
      const group = s.group,
        g = d.countGroups?.[group]
      check(!g || g.visible, '请先显示当前计数组')
      const index = closestPoint(g?.points, p, Math.max(5, g?.size + 3 || 0) / z)
      s.hideCount = false
      if (index >= 0) {
        s.point = index
        if (e.altKey) edit({ op: 'count', action: 'delete', group, index }, '删除计数点')
        else capture({ index, group, p: xy(g.points[index]) })
      } else if (!e.altKey && inside(d, p)) {
        s.point = g?.points.length || 0
        edit({ op: 'count', action: 'add', group, ...p }, '添加计数点')
      }
      return true
    }
    if (kind === 'sampler') {
      s.hideSamples = false
      s.panel = 'info'
      const index = closestPoint(d.samplers, p, r)
      if (index >= 0) {
        s.sampler = index
        if (e.altKey) command('deleteSample-' + index)
        else {
          panel.render()
          capture({ index, p: xy(d.samplers[index]) })
        }
      } else if (!e.altKey && inside(d, p)) {
        s.sampler = d.samplers?.length || 0
        edit({ op: 'sampler', action: 'add', ...p }, '添加颜色取样点')
      }
      return true
    }
    if (kind === 'rulerTool') {
      const line = d.rulerPoints
      const i = closestPoint(line, p, r)
      if (line && e.altKey) {
        const index = i === 1 ? 1 : 0
        const initial = [line[index], line[1 - index], p]
        capture({ index: 2, initial, line: initial })
      } else if (i >= 0) capture({ index: i, initial: line, line })
      else if (line && line.slice(1).some((b) => nearLine(line[0], b, p, 5 / z)))
        capture({ index: -1, initial: line, line })
      else if (inside(d, p)) capture({ index: 1, initial: [p, p], line: [p, p] })
      return true
    }
    return false
  }
  function move(e, space) {
    if (!draft) {
      if (!space && tab().analysisState?.panel === 'info') panel.live(point(e))
      return false
    }
    const a = draft
    if (a.pid !== e.pointerId) return false
    const p = point(e)
    if (a.kind === 'rulerTool') {
      a.line = rulerDraft(a, p, e.shiftKey)
      if ($('#rulerRead')) $('#rulerRead').textContent = lineValues(a.line, a.doc.measureScale)
    } else {
      const old =
        a.kind === 'count'
          ? a.doc.countGroups[a.group].points[a.index]
          : a.kind === 'note'
            ? a.doc.notes[a.index]
            : a.doc.samplers[a.index]
      a.p = { x: old.x + p.x - a.origin.x, y: old.y + p.y - a.origin.y }
      if (a.kind === 'sampler') panel.live(a.p)
    }
    a.moved = p.x !== a.origin.x || p.y !== a.origin.y
    draw()
    return true
  }
  function finish(e) {
    if (!draft || draft.pid !== e.pointerId) return false
    const a = draft
    draft = null
    if (viewport.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId)
    if (e.type === 'pointercancel' || !a.moved || a.doc !== tab().doc) {
      if (a.kind === 'note' && !a.moved && e.type !== 'pointercancel')
        $('#noteMessage')?.focus({ preventScroll: true })
      redraw()
      return true
    }
    const { kind, index, group, p } = a
    try {
      if (kind === 'rulerTool') edit({ op: 'measurement', action: 'ruler', points: a.line }, '标尺测量')
      if (kind === 'count') edit({ op: kind, action: 'move', group, index, ...p }, '移动计数点')
      if (kind === 'note') edit({ op: kind, action: 'set', index, ...p }, '移动注释')
      if (kind === 'sampler') {
        if (inside(a.doc, p)) edit({ op: kind, action: 'set', index, ...p }, '移动颜色取样点')
        else command('deleteSample-' + index)
      }
    } catch (error) {
      redraw()
      throw error
    }
    return true
  }
  function keyboard(e) {
    if (e.metaKey || e.ctrlKey) return false
    const s = state(),
      d = tab().doc,
      k = tool()
    if (e.key === 'F8') {
      show(s.panel === 'info' ? null : 'info')
      return true
    }
    if (e.altKey) return false
    if (e.code === 'KeyI' && e.shiftKey) {
      cmd('tool-' + names[(names.indexOf(k) + 1) % names.length])
      return true
    }
    if (draft && e.key === 'Escape') {
      draft = null
      redraw()
      return true
    }
    if (!active() || k === 'pipette') return false
    const remove = e.key === 'Delete' || e.key === 'Backspace'
    const arrow = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)
    if (!remove && !arrow) return false
    const amount = e.shiftKey ? 10 : 1
    const offset = (p) => ({
      x: p.x + amount * ((e.key === 'ArrowRight') - (e.key === 'ArrowLeft')),
      y: p.y + amount * ((e.key === 'ArrowDown') - (e.key === 'ArrowUp')),
    })
    if (k === 'rulerTool' && d.rulerPoints) {
      if (remove) command('clearRuler')
      else edit({ op: 'measurement', action: 'ruler', points: d.rulerPoints.map(offset) }, '移动标尺')
    } else if (k === 'count') {
      const pos = d.countGroups?.[s.group]?.points[s.point]
      if (pos)
        edit(
          {
            op: 'count',
            group: s.group,
            index: s.point,
            ...(remove ? { action: 'delete' } : { action: 'move', ...offset(pos) }),
          },
          remove ? '删除计数点' : '移动计数点',
        )
    } else if (k === 'note' || k === 'sampler') {
      const index = s[k],
        pos = (k === 'note' ? d.notes : d.samplers)?.[index]
      if (pos) {
        if (remove) command(k === 'note' ? 'deleteNote' : 'deleteSample-' + index)
        else
          edit({ op: k, action: 'set', index, ...offset(pos) }, k === 'note' ? '移动注释' : '移动颜色取样点')
      }
    }
    return true
  }
  return { active, bar, bind, changeTool, command, start, move, finish, draw, keyboard }
}
