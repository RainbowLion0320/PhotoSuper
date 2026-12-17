import { $, tools, submenus, showDialog, choose, field, escape, popup, toast, warn } from './ui.js'
import { icon } from './icons.js'
import {
  workspaceLibrary,
  workspaceKey,
  newLayoutName,
  layoutName,
  presetNames,
  densityNames,
  dockModes,
  upperNames,
  pageNames,
  paperColors,
} from './workspace-state.js'
import { workspaceDock, relative } from './workspace-dock.js'
import { editToolbar } from './workspace-tools.js'

const check = (ok, msg) => {
  if (!ok) throw Error(msg)
}
const mark = (k, name, v) =>
  `<label><input type="checkbox" name="${k}" ${v ? 'checked' : ''}> ${name}</label>`
const floating = { histogram: '#histogramWindow', actions: '#actionDock', analysis: '#analysisWindow' }
const directions = { left: '左侧', right: '右侧' }
const resetVisibility = () => {
  document.body.classList.remove('wsQuiet')
  $('#editor').classList.remove('wsHideTools')
  $('#desk').classList.remove('hidePanel')
}

export function workspaces(host) {
  const lib = workspaceLibrary(tools)
  let shelf = { active: 'basic', draft: lib.builtIn('basic'), custom: [] },
    restored = false,
    ready = false,
    broken = false
  try {
    const saved = localStorage.getItem(workspaceKey)
    if (saved) {
      shelf = lib.shelf(JSON.parse(saved))
      restored = true
    }
  } catch {
    broken = true
  }
  const s = () => shelf.draft
  const stock = () => Object.hasOwn(presetNames, shelf.active)
  const index = () => Number(shelf.active.slice(2))
  const name = () => (stock() ? presetNames[shelf.active] : shelf.custom[index()].name)
  const original = () => (stock() ? lib.builtIn(shelf.active) : lib.layout(shelf.custom[index()].layout))
  const dock = workspaceDock(s, () => store())
  const pick = $('#workspaceName')
  const rail = $('#tools')
  const more = $('#wsExtras')
  const nodes = [...rail.querySelectorAll('[data-group]')]
  const groups = new Map(nodes.map((b) => [b.dataset.group, b]))
  const file = $('#workspaceFile')
  function toolOrder() {
    const { order, hidden, separators } = s()
    for (const line of rail.querySelectorAll('hr')) line.remove()
    for (const k of order) {
      const b = groups.get(k)
      b.hidden = hidden.includes(k)
      if (!b.hidden && separators.includes(k)) rail.insertBefore(document.createElement('hr'), more)
      rail.insertBefore(b, more)
    }
    more.hidden = !hidden.length
    submenus.更多工具 = tools
      .filter((t) => t && hidden.includes(t[4] || t[0]))
      .map(([k, , name, code]) => ['tool-' + k, name + '工具', code])
    submenus.更多工具.push(null, ['workspace:tools', '编辑工具栏…'])
    toolChanged()
  }
  function toolChanged() {
    const button = rail.querySelector('.active[data-group]')
    const extra = button?.hidden
    more.classList.toggle('activeExtra', !!extra)
    more.innerHTML = extra ? button.innerHTML : icon('Ellipsis', 17)
    more.title = extra ? button.title + ' · 更多工具' : '更多工具'
  }
  function names() {
    return { ...presetNames, ...Object.fromEntries(shelf.custom.map(({ name }, i) => ['my' + i, name])) }
  }
  function updateName() {
    const title = name()
    const dirty = JSON.stringify(s()) !== JSON.stringify(original())
    pick.querySelector('span').textContent = title
    pick.title = '切换工作区 · ' + title + (dirty ? ' · 已调整' : '')
    pick.classList.toggle('adjusted', dirty)
    submenus.工作区 = [
      ...Object.entries(names()).map(([key, n]) => [
        'workspace:use:' + key,
        (key === shelf.active ? '✓　' : '　　') + escape(n),
      ]),
      null,
      ['workspace:manage', '工作区设置…'],
      ['workspace:new', '新建工作区…'],
      ['workspace:reset', '复位「' + escape(title) + '」'],
      ['workspace:delete', '管理自定工作区…'],
      ['workspace:tools', '编辑工具栏…'],
      null,
      ['workspace:export', '导出当前工作区…'],
      ['workspace:import', '导入工作区…'],
    ]
  }
  function store() {
    if (!ready) return
    updateName()
    try {
      localStorage.setItem(workspaceKey, JSON.stringify(lib.shelf(shelf)))
    } catch (e) {
      toast('未能记住布局，可用导出工作区保存。' + e.message, true)
    }
  }
  function capture() {
    const layout = lib.layout(s())
    layout.collapsed = $('#upper').classList.contains('collapsed')
    layout.rulers = !$('#workspace').classList.contains('norulers')
    layout.page = host.page()
    layout.upper = host.upper()
    const visible = !$('#timeline').hidden
    if (visible !== !!(host.tab().doc.frameMode || host.tab().doc.videoMode) || layout.timeline !== 'auto')
      layout.timeline = visible ? 'on' : 'off'
    for (const [k, id] of Object.entries(floating)) {
      const el = $(id)
      const v = layout[k]
      v.open = !el.hidden
      if (!el.hidden && el.offsetWidth) {
        v.x = relative(el.offsetLeft, innerWidth, el.offsetWidth)
        v.y = relative(el.offsetTop, innerHeight, el.offsetHeight)
      }
    }
    if (layout.analysis.open) layout.analysisTab = $('#analysisPanel').value
    return lib.layout(layout)
  }
  function appearance() {
    const state = s()
    const desk = $('#desk')
    desk.dataset.density = state.density
    desk.dataset.columns = String(state.columns)
    desk.dataset.mat = state.backdrop
    dock.draw()
    toolOrder()
    updateName()
  }
  function restorePanels() {
    const state = s()
    for (const [k, id] of Object.entries(floating)) {
      const el = $(id)
      const v = state[k]
      if (k === 'analysis') host.analysis.command(v.open ? state.analysisTab : 'close')
      else if (v.open === el.hidden) {
        if (k === 'histogram') host.histograms.toggle()
        else if (!host.actions.recording()) host.actions.run('togglePanel').catch(warn)
      }
      if (!el.hidden) {
        el.style.right = 'auto'
        el.style.left = Math.round(v.x * Math.max(0, innerWidth - el.offsetWidth)) + 'px'
        el.style.top = Math.max(34, Math.round(v.y * Math.max(0, innerHeight - el.offsetHeight))) + 'px'
        if (k !== 'actions') el.style.maxHeight = Math.max(76, innerHeight - el.offsetTop - 8) + 'px'
      }
    }
  }
  function forTab(t) {
    const state = s()
    if (state.timeline !== 'auto' && t.timelineVisible === undefined)
      t.timelineVisible = state.timeline === 'on'
    return state.page
  }
  function install(layout, persist = true) {
    shelf.draft = lib.layout(layout)
    resetVisibility()
    const v = s()
    $('#workspace').classList.toggle('norulers', !v.rulers)
    const collapsed = v.collapsed
    for (const t of host.tabs) t.timelineVisible = v.timeline === 'auto' ? undefined : v.timeline === 'on'
    host.setPanels(v.upper, v.page)
    v.collapsed = collapsed
    appearance()
    restorePanels()
    if (persist) store()
  }
  function use(key) {
    check(Object.hasOwn(names(), key), '找不到工作区')
    shelf.active = key
    install(original())
    toast('已切换到「' + name() + '」')
  }
  function reveal(k) {
    resetVisibility()
    const wasHidden = s()[k].mode === 'hide' || s().folded
    dock.show(k)
    if (wasHidden) store()
  }
  function hide(keepTools) {
    const panel = $('#desk')
    const tools = $('#editor')
    const hidden = panel.classList.contains('hidePanel')
    const except = hidden && !tools.classList.contains('wsHideTools')
    resetVisibility()
    if (hidden && except === keepTools) return
    panel.classList.add('hidePanel')
    tools.classList.toggle('wsHideTools', !keepTools)
    document.body.classList.add('wsQuiet')
  }
  function saveAs(layout, title = '新建工作区', suggestion = '我的工作区') {
    check(shelf.custom.length < 30, '本机最多 30 个自定工作区，请先导出备份并整理')
    showDialog(
      title,
      field('名称', 'name', newLayoutName(suggestion, shelf.custom), 'text', 'maxlength="48" autofocus') +
        '<p class="note">保存面板位置、标签顺序、浮窗、工具栏和显示设置。图稿与路径不会写入工作区。</p>',
      '保存并切换',
      (v) => {
        const n = layoutName(v.name)
        check(!Object.values(names()).includes(n), '名称已占用，请改名')
        const i = shelf.custom.length
        shelf.custom.push({ name: n, layout: lib.layout(layout) })
        use('my' + i)
      },
    )
  }
  function manage() {
    check(shelf.custom.length, '还没有自定工作区，请先新建')
    const list = Object.fromEntries(shelf.custom.map((r, i) => [i, r.name]))
    const first = stock() ? 0 : index()
    const current = capture()
    showDialog(
      '管理自定工作区',
      choose('工作区', 'item', list, String(first)) +
        choose(
          '操作',
          'task',
          { rename: '重命名', replace: '用当前布局更新', delete: '删除保存的布局' },
          'rename',
        ) +
        field('新名称', 'name', list[first], 'text', 'maxlength="48"') +
        '<p class="note" data-warning></p>',
      '确定',
      (v) => {
        const i = +v.item
        const entry = shelf.custom[i]
        check(entry, '该工作区已不存在')
        if (v.task === 'delete') {
          const at = stock() ? -1 : index()
          shelf.custom.splice(i, 1)
          if (at === i) return use('basic')
          if (at > i) shelf.active = 'my' + (at - 1)
        } else if (v.task === 'replace') {
          entry.layout = lib.layout(current)
          return use('my' + i)
        } else {
          const n = layoutName(v.name)
          check(n === entry.name || !Object.values(names()).includes(n), '名称重复')
          entry.name = n
        }
        store()
      },
      (form) => {
        const f = (k) => form.elements.namedItem(k)
        const draw = () => {
          f('name').value = list[f('item').value]
          f('name').disabled = f('task').value !== 'rename'
          f('name').parentNode.hidden = f('name').disabled
          form.querySelector('[data-warning]').textContent =
            f('task').value === 'delete'
              ? '删除后无法恢复，请先导出需要保留的布局。'
              : f('task').value === 'replace'
                ? '当前面板与工具顺序会覆盖这个私有预设。'
                : ''
        }
        f('task').onchange = f('item').onchange = draw
        draw()
      },
    )
  }
  function settings() {
    const a = capture()
    const dim = (name, label, old, min, max) =>
      `<label class="field"><span>${label}</span><input type=number name="${name}" value="${old || ''}" min="${min}" max="${max}" placeholder="自动"></label>`
    const html = `<div class="wsOptions">
   <section><h4>面板</h4>
    ${choose('停靠侧', 'side', directions, a.side)}${dim('width', '面板宽度 px', a.width, 252, 640)}
    ${choose('颜色与属性', 'top', dockModes, a.top.mode)}${choose('默认上组', 'upper', upperNames, a.upper)}
    ${dim('upperHeight', '上组高度 px', a.upperHeight, 100, 1280)}
    ${choose('图层与通道', 'bottom', dockModes, a.bottom.mode)}
    ${choose('默认下组', 'page', pageNames, a.page)}
    <div class="wsFlags">${mark('reverse', '图层组在上', a.reverse)}${mark('collapsed', '折叠上组', a.collapsed)}${mark('folded', '收为图标', a.folded)}</div>
   </section>
   <section><h4>画布与工具</h4>
    ${choose('画布周围', 'backdrop', paperColors, a.backdrop)}
    ${choose('工具栏', 'toolSide', directions, a.toolSide)}
    ${choose('工具列数', 'columns', { 1: '单列', 2: '双列' }, String(a.columns))}
    ${choose('图层行距', 'density', densityNames, a.density)}
    ${choose('时间轴', 'timeline', { auto: '按文档自动', on: '显示', off: '隐藏' }, a.timeline)}
    <div class="wsFlags">${mark('rulers', '标尺', a.rulers)}${mark('histogram', '直方图', a.histogram.open)}${mark('actions', '动作', a.actions.open)}${mark('analysis', '信息面板', a.analysis.open)}</div>
    <p>拖动标签左边的手柄可浮动或停靠面板。双击分隔线恢复自动尺寸。</p>
   </section></div>`
    showDialog('工作区设置 · ' + escape(name()), html, '应用', (v) => {
      for (const k of ['top', 'bottom']) a[k].mode = v[k]
      for (const k of ['side', 'upper', 'page', 'backdrop', 'toolSide', 'density', 'timeline']) a[k] = v[k]
      for (const k of ['width', 'upperHeight', 'columns']) a[k] = Number(v[k])
      for (const k of ['reverse', 'collapsed', 'folded', 'rulers']) a[k] = !!v[k]
      for (const k of Object.keys(floating)) a[k].open = !!v[k]
      install(a)
    })
  }
  file.onchange = async () => {
    const chosen = file.files[0]
    file.value = ''
    if (!chosen) return
    try {
      check(chosen.size <= 200000, '工作区文件过大')
      const result = lib.read(await chosen.text())
      saveAs(result.layout, '导入工作区', result.name)
    } catch (e) {
      warn(e)
    }
  }
  async function command(key) {
    const [op, k, value] = key.split(':')
    if (op === 'picker') return popup('工作区', pick)
    if (op === 'more') return popup('更多工具', more)
    if (op === 'use') return use(k)
    if (op === 'group') return dock.choose(k, value)
    if (op === 'tools')
      return editToolbar(
        capture(),
        (s) => {
          shelf.draft = lib.layout(s)
          appearance()
          store()
        },
        lib.builtIn('basic'),
      )
    if (op === 'manage') return settings()
    if (op === 'new') return saveAs(capture())
    if (op === 'delete') return manage()
    if (op === 'reset') return use(shelf.active)
    if (op === 'import') return file.click()
    if (op === 'export') {
      const text = lib.write(name(), capture())
      return host.download('PhotoSuper.workspace.json', new TextEncoder().encode(text), 'application/json')
    }
    if (op === 'fold') {
      s().folded = !s().folded
      dock.sizes()
      store()
    }
  }
  function boot() {
    if (restored) install(s(), false)
    else appearance()
    ready = true
    if (broken) toast('未能读取本机工作区，已使用基本布局', true)
  }
  updateName()
  rail.addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented || e.target.closest('button:not(#wsExtras)')) return
    e.preventDefault()
    host.trigger('workspace:tools')
  })
  return {
    command,
    forTab,
    reveal,
    hide,
    boot,
    toolChanged,
    resize: dock.sizes,
    collapsed() {
      if (!ready) return
      s().collapsed = $('#upper').classList.contains('collapsed')
      dock.sizes()
    },
    isQuiet: () => document.body.classList.contains('wsQuiet'),
  }
}
