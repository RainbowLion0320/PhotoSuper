import { segmentation } from './subject-provider.js'
import { actionsFromAtn } from '../core/atn-import.js'
import { chooseActions, originalStep, saveAtn } from './atn-review.js'
import { ActionRecorder } from '../core/action-recorder.js'
import { analyzeAction, compileAction, rearrangeAction } from '../core/action-sequence.js'
import { check } from '../core/surface.js'
import { icon } from './icons.js'
import { escape, field, showDialog, toast, warn, $ } from './ui.js'
import { trial } from './canvas-actions.js'
import { decodeEmbedded } from './smart-tools.js'
import { actionPlayer } from './action-player.js'
import { searchOperations } from '../cli/operation-guide.js'

const key = 'photosuper.actions.1'
const titles = Object.fromEntries(searchOperations().map((item) => [item.op, item.title]))
const actionSet = '常用动作'
const defaults = () =>
  [
    {
      name: '可调节的柔焦',
      color: '#b2a6ea',
      steps: [
        { op: 'duplicate', id: '@active', name: '柔焦' },
        { op: 'convertSmart', id: '$1' },
        {
          op: 'smartFilter',
          id: '$2',
          kind: 'gaussian blur',
          params: { radius: { $param: '半径', default: 7 } },
        },
        { op: 'set', id: '$2', opacity: { $param: '不透明度', default: 0.4 } },
      ],
    },
    {
      name: '替换标题和文字颜色',
      color: '#91e4c7',
      steps: [
        {
          op: 'editText',
          id: '@active',
          text: { $param: '标题', default: 'New Title' },
          color: { $param: '颜色', default: '#fff4d9' },
        },
      ],
    },
    {
      name: '暖调印片',
      color: '#f4ae7d',
      steps: [
        {
          op: 'adjustment',
          kind: 'photo filter',
          settings: { density: 0.19, color: '#ffb971' },
          name: '暖色',
        },
        {
          op: 'adjustment',
          kind: 'curves',
          points: [
            [0, 10],
            [70, 60],
            [160, 172],
            [255, 249],
          ],
          name: '明暗层次',
        },
        { op: 'group', ids: ['$1', '$2'], name: '暖调印片' },
      ],
    },
    {
      name: '副本转黑白',
      color: '#b1c4d0',
      steps: [
        { op: 'duplicate', id: '@active', name: '黑白副本' },
        { op: 'adjustment', kind: 'black & white', above: '$1' },
        { op: 'set', id: '$2', clipping: true },
      ],
    },
  ].map((p) => ({ version: 1, set: actionSet, ...p, steps: p.steps.map((operation) => ({ operation })) }))
const lastLabel = (s) => s.label || titles[s.operation?.op] || s.unavailable || '编辑'
const folderName = (a) => a.set || '我的动作'
const stepButton = (id, ico, label, active = false, disabled = false) =>
  `<button type="button" data-ax="${id}" aria-label="${escape(label)}" title="${escape(label)}" ${active ? 'class="on"' : ''} ${disabled ? 'disabled' : ''}>${ico ? icon(ico, 15) : escape(label)}</button>`
const fieldJSON = (name, v) =>
  `<textarea class="act-code" name="${name}" aria-label="操作 JSON" rows="9" spellcheck="false">${escape(JSON.stringify(v, null, 2))}</textarea>`
function actionInfo(a) {
  return (
    field('名称', 'title', a.name, 'text', 'maxlength="100" autofocus') +
    field('动作组', 'set', folderName(a), 'text', 'maxlength="100"') +
    `<label class="field"><span>快捷键</span><select name="shortcut"><option value="">无</option>${[
      '',
      'Shift+',
      'Alt+',
      'Shift+Alt+',
    ]
      .flatMap((prefix) =>
        [2, 3, 4, 6, 7, 8, 10, 11, 12].map((f) => {
          const name = prefix + 'F' + f
          return `<option ${a.shortcut === name ? 'selected' : ''}>${name}</option>`
        }),
      )
      .join('')}</select></label>` +
    field('按钮颜色', 'color', a.color || '#91e4c7', 'color')
  )
}
function readInfo(info, actions, current) {
  check(info.title.trim() && info.set.trim(), '请填写动作和动作组名称')
  check(
    !info.shortcut || !actions.some((a, i) => a.shortcut === info.shortcut && current !== i),
    '该快捷键已被其他动作使用',
  )
  return {
    name: info.title.trim(),
    set: info.set.trim(),
    color: info.color,
    ...(info.shortcut ? { shortcut: info.shortcut } : {}),
  }
}
function hydrate() {
  try {
    const file = localStorage.getItem(key)
    if (file) {
      const list = JSON.parse(file)
      check(Array.isArray(list) && list.length <= 256, '动作库需要核对')
      return list.map((a) => analyzeAction(a).action)
    }
  } catch {
    setTimeout(() => toast('无法读取本地动作库，现使用内置动作。', true))
  }
  return defaults()
}

export function actionPanel(host) {
  const { tab, download, commit } = host
  let actions = hydrate(),
    index = 0,
    step = -1,
    recorder = null,
    origin,
    style,
    playing = false,
    buttons = false
  const panel = document.createElement('section')
  panel.id = 'actionDock'
  panel.setAttribute('aria-label', '动作')
  panel.hidden = true
  panel.innerHTML = `<div class="act-drag"><strong>动作</strong><span class="recording" hidden>正在录制</span><span class="grow"></span>
 ${stepButton('buttons', 'Grid2x2', '按钮模式')}${stepButton('menu', 'Menu', '动作菜单')}${stepButton('close', 'X', '关闭动作面板')}</div>
 <div class="act-list"></div>
 <div class="act-nav"></div><div class="act-tools"></div>
 <nav hidden></nav><input type="file" data-ax="importFile" accept=".json,.atn" multiple hidden>`
  document.body.append(panel)
  const q = (s) => panel.querySelector(s),
    list = q('.act-list'),
    menu = q('nav'),
    loader = q('[data-ax=importFile]')
  const current = () => (recorder ? { ...recorder.action, ...style } : actions[index])
  const stepAt = () => current()?.steps[step]
  function persist() {
    try {
      localStorage.setItem(key, JSON.stringify(actions))
    } catch {
      toast('本机存储已满或不可用，请从动作菜单导出 JSON。', true)
      return false
    }
  }
  function draw(keepList = false) {
    if (panel.hidden) return
    const a = current(),
      recording = !!recorder
    q('.recording').hidden = !recording
    q('[data-ax=buttons]').classList.toggle('on', buttons)
    q('[data-ax=buttons]').disabled = recording
    q('[data-ax=menu]').disabled = recording
    const rows = recording ? [a] : actions
    const groups = new Set(rows.map(folderName))
    const html = [...groups]
      .map(
        (set) =>
          `<div class="act-group">${icon('FolderOpen', 14)}<span>${escape(set)}</span></div>` +
          rows
            .map((v, i) => {
              if (folderName(v) !== set) return ''
              const active = recording || i === index
              const tag = `<i style="background:${v.color || '#aaa'}"></i>`
              const title = `<span>${escape(v.name)}</span>`
              const blocked = v.steps.filter((s) => s.unavailable && !s.disabled).length
              const suffix = `<small class="${blocked ? 'blocked' : ''}">${escape(blocked ? '⚠ ' + blocked : v.shortcut || v.steps.length + ' 步')}</small>`
              if (buttons && !recording)
                return `<button class="act-tile" data-ax="tile" data-index="${i}">${tag}${title}${suffix}${icon('Play', 13)}</button>`
              const opener = `<button class="act-title ${active ? 'picked' : ''}" data-index="${i}" data-ax="choose" ${recording ? 'disabled' : ''}>${icon(active ? 'ChevronDown' : 'ChevronRight', 13)}${tag}${title}${suffix}</button>`
              if (!active) return opener
              return (
                opener +
                v.steps
                  .map(
                    (
                      s,
                      j,
                    ) => `<div class="act-item ${j === step ? 'here' : ''} ${s.disabled ? 'off' : ''}" data-n="${j}" draggable="${!recording}">
        ${stepButton('toggle', s.disabled ? 'Square' : 'Check', s.disabled ? '启用步骤' : '停用步骤', !s.disabled, recording)}
        ${stepButton('dialog', 'Settings2', '回放时显示参数', s.dialog, recording || !!s.unavailable || !!s.pause)}
        <button data-ax="selectStep" class="act-step ${s.unavailable ? 'blocked' : ''}" title="${escape(s.unavailable || s.caution || s.note || lastLabel(s))}">${s.unavailable ? '⚠ ' : ''}${escape(lastLabel(s))}</button>
        ${s.note ? '<small>提示</small>' : ''}${icon('GripVertical', 13)}
      </div>`,
                  )
                  .join('')
              )
            })
            .join(''),
      )
      .join('')
    if (!keepList) list.innerHTML = html || '<p>还没有动作。点下方加号开始录制。</p>'
    const ready = !!a && !recording && !playing
    q('.act-nav').innerHTML = recording
      ? `<span>已录制 ${a.steps.length} 步 · 撤销会同步调整录制</span>`
      : stepAt() && !buttons
        ? `<span>第 ${step + 1} 步</span>${stepButton('up', 'ChevronUp', '上移步骤', false, step < 1)}${stepButton('down', 'ChevronDown', '下移步骤', false, step === a.steps.length - 1)}${stepButton('edit', 'Settings2', '编辑步骤')}${stepButton('through', null, '预览到这步')}`
        : `${stepButton('preview', null, '预览动作', false, !ready)}${stepButton('batch', null, '批处理…', false, !ready)}<span></span>${stepButton('load', 'FolderOpen', '载入动作')}${stepButton('export', 'Download', '保存动作', false, !ready)}`
    q('.act-tools').innerHTML =
      stepButton('stop', 'Square', '停止录制', false, !recording) +
      stepButton('record', 'Circle', '录制新动作', recording, recording || playing) +
      stepButton('play', 'Play', '播放动作', false, !ready) +
      '<span></span>' +
      stepButton('settings', 'Settings2', '动作选项', false, !ready) +
      stepButton('duplicate', 'Copy', '复制动作', false, !ready) +
      stepButton('create', 'SquarePlus', '新建动作', false, recording || playing) +
      stepButton('delete', 'Trash2', stepAt() ? '删除步骤' : '删除动作', false, !ready)
    menu.hidden = true
    if (!keepList)
      (list.querySelector('.here') || list.querySelector('.picked'))?.scrollIntoView({ block: 'nearest' })
  }
  function choose(i) {
    index = Math.max(0, Math.min(i, actions.length - 1))
    step = -1
    draw()
  }
  function store(a, replace = false) {
    const next = analyzeAction(a).action
    check(replace || actions.length < 256, '请先导出并清理动作库')
    if (replace) actions[index] = next
    else {
      if (next.shortcut && actions.some((v) => v.shortcut === next.shortcut)) delete next.shortcut
      actions.push(next)
      index = actions.length - 1
    }
    persist()
    choose(index)
  }
  function patch(change) {
    const action = structuredClone(current())
    action.steps[step] = { ...action.steps[step], ...change }
    actions[index] = analyzeAction(action).action
    persist()
    draw()
  }
  function stop(message) {
    if (!recorder) return
    const result = current()
    recorder = null
    origin = null
    step = -1
    if (result.steps.length) store(result)
    else draw()
    toast(message || '录制结束 · ' + result.steps.length + ' 步', !!message)
  }
  function capture(before, after, ops, results, label) {
    if (!recorder || playing) return
    try {
      check(tab() === origin, '切换文档时已结束录制')
      recorder.capture(before, after, ops, results, label)
      step = recorder.length - 1
      draw()
      list.scrollTop = list.scrollHeight
    } catch (e) {
      stop('录制已停止，保留前面的步骤。' + e.message)
    }
  }
  function navigate(doc) {
    if (!recorder) return
    if (tab() !== origin) return stop('切换文档时已结束录制')
    try {
      recorder.seek(doc)
      step = recorder.length - 1
      draw()
    } catch {
      stop('已撤销到录制前的状态，录制结束')
    }
  }
  function move(to, from = step) {
    const order = current().steps.map((_, i) => i)
    if (to < 0 || to >= order.length || to === from) return
    order.splice(to, 0, ...order.splice(from, 1))
    actions[index] = rearrangeAction(current(), order)
    step = to
    persist()
    draw()
  }
  function preferences(create) {
    check(!create || actions.length < 256, '请先导出并清理动作库')
    const a = create ? { name: '动作 ' + (actions.length + 1), set: '我的动作' } : current()
    showDialog(
      create ? '新建动作' : '动作选项',
      actionInfo(a) +
        (create
          ? '<div class="note">开始后正常编辑画布。在动作面板中点方块停止。跨文档会结束录制。</div>'
          : ''),
      create ? '开始录制' : '确定',
      (values) => {
        const info = readInfo(values, actions, create ? -1 : index)
        if (create) {
          origin = tab()
          style = info
          recorder = new ActionRecorder(origin.doc, origin.id, info.name, info.set)
          step = -1
          panel.hidden = buttons = false
          draw()
        } else {
          const source = { ...a }
          delete source.shortcut
          store({ ...source, ...info }, true)
        }
      },
    )
  }
  function editStep(adding) {
    const item = adding ? { operation: { op: 'set', id: '@active', opacity: 0.8 } } : stepAt()
    if (item?.atnId != null && !item.operation) return originalStep(current(), item)
    if (!item?.operation) return raw()
    const body =
      field('步骤名', 'label', lastLabel(item), 'text', 'maxlength="100"') +
      fieldJSON('operation', item.operation) +
      `<div class="act-vars"><select aria-label="参数字段" name="key"></select><input name="variable" placeholder="变量名"><button type="button" data-var>设为变量</button></div>
      <label class="act-ack"><input name="dialog" type="checkbox" ${item.dialog ? 'checked' : ''}>回放前显示参数</label>
      <label class="field"><span>提示</span><input name="note" maxlength="1000" value="${escape(item.note)}" placeholder="可选，播放前需确认"></label>`
    showDialog(
      adding ? '添加步骤' : '编辑步骤',
      body,
      '保存',
      (values) => {
        const change = {
          label: values.label,
          operation: JSON.parse(values.operation),
          dialog: !!values.dialog,
          note: values.note.trim(),
        }
        if (adding) {
          const next = { ...current(), steps: [...current().steps, change] }
          const order = current().steps.map((_, i) => i)
          order.splice(step < 0 ? order.length : step + 1, 0, order.length)
          store(rearrangeAction(next, order), true)
        } else patch(change)
      },
      (form) => {
        const area = form.elements.operation
        const keys = Object.entries(item.operation).filter(
          ([k, v]) =>
            !['op', 'id', 'above', 'sourceId', 'boardId', 'sliceId', 'relativeTo', 'action', 'kind'].includes(
              k,
            ) && ['number', 'string', 'boolean'].includes(typeof v),
        )
        for (const [k] of keys) form.elements.key.add(new Option(k, k))
        form.querySelector('.act-vars').hidden = !keys.length
        form.querySelector('[data-var]').onclick = () => {
          try {
            const o = JSON.parse(area.value),
              k = form.elements.key.value,
              p = form.elements.variable.value.trim() || k
            check(
              Object.hasOwn(o, k) && ['number', 'string', 'boolean'].includes(typeof o[k]),
              '请选择一个普通参数',
            )
            o[k] = { $param: p, default: o[k] }
            area.value = JSON.stringify(o, null, 2)
            $('#formerror').textContent = ''
          } catch (e) {
            $('#formerror').textContent = e.message
          }
        }
      },
    )
  }
  function raw() {
    const { atn, ...a } = current()
    showDialog(
      '动作 JSON',
      fieldJSON('task', a) +
        '<p class="note">@active 表示录制开始时选中的图层。$1 表示第一步的结果。保存只做数据校验。</p>',
      '保存',
      (v) => store({ ...JSON.parse(v.task), atn }, true),
    )
  }
  async function play() {
    const a = current()
    check(a, '请先选择动作')
    const details = analyzeAction(a)
    if (
      Object.keys(details.params).length ||
      a.steps.some((s) => !s.disabled && (s.dialog || s.note || s.caution || s.unavailable))
    )
      return actionPlayer(host, a)
    check(!playing, '动作正在播放')
    playing = true
    draw()
    const t = tab(),
      original = t.doc
    try {
      const plan = compileAction(a, original, { active: t.id })
      const result = await trial(JSON.stringify(plan.ops), original, {
        action: true,
        decodeEmbedded,
        segment: segmentation,
      })
      check(t === tab() && t.doc === original, '预览期间文档已修改，请重新播放')
      commit(result.commands, a.name)
      toast('动作「' + a.name + '」· ' + plan.ops.length + ' 步')
    } finally {
      playing = false
      draw()
    }
  }
  function openMenu() {
    if (!menu.hidden) {
      menu.hidden = true
      return
    }
    const items = {
      create: '新建动作…',
      settings: '动作选项…',
      newStep: '插入步骤…',
      raw: '编辑动作 JSON…',
      load: '载入 ATN 或 JSON…',
      atn: '保存动作组为 ATN…',
      atnOne: '保存当前动作为 ATN…',
      export: '保存当前动作…',
      exportSet: '保存动作组…',
      defaults: '添加内置动作',
      buttons: '按钮模式',
    }
    menu.innerHTML = Object.entries(items)
      .map(([id, name]) =>
        stepButton(
          id,
          null,
          name,
          false,
          !current() && !['create', 'defaults', 'load', 'buttons'].includes(id),
        ),
      )
      .join('')
    menu.hidden = false
  }
  async function run(id) {
    if (id === 'togglePanel') {
      if (!panel.hidden) return run('close')
      panel.hidden = false
      draw()
      position()
      return
    }
    if (id === 'close') {
      if (recorder) stop()
      panel.hidden = true
      return
    }
    if (id === 'stop') return stop()
    check(!recorder, '请先停止录制')
    if (id === 'menu') return openMenu()
    menu.hidden = true
    if (id === 'buttons') {
      buttons = !buttons
      step = -1
      draw()
      return
    }
    if (['create', 'record', 'settings'].includes(id)) return preferences(id !== 'settings')
    if (id === 'load') return loader.click()
    if (id === 'defaults') {
      for (const a of defaults()) store(a)
      return
    }
    const a = current()
    check(a, '请先新建或载入动作')
    if (id === 'play') return play()
    if (id === 'batch' || id === 'preview' || id === 'through')
      return actionPlayer(host, a, {
        batch: id === 'batch',
        through: id === 'through' ? step + 1 : undefined,
      })
    if (id === 'toggle') return patch({ disabled: !stepAt().disabled })
    if (id === 'dialog') return patch({ dialog: !stepAt().dialog })
    if (id === 'edit' || id === 'newStep') return editStep(id === 'newStep')
    if (id === 'raw') return raw()
    if (id === 'up' || id === 'down') return move(step + (id === 'up' ? -1 : 1))
    if (id === 'duplicate') return store({ ...a, name: a.name + ' 副本' })
    if (id === 'atn' || id === 'atnOne')
      return saveAtn(id === 'atn' ? actions.filter((v) => folderName(v) === folderName(a)) : [a], download)
    if (id === 'export' || id === 'exportSet') {
      const all = id === 'exportSet'
      const payload = all
        ? { version: 1, actions: actions.filter((v) => folderName(v) === folderName(a)) }
        : a
      const name = (all ? folderName(a) : a.name).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') || 'Action'
      return download(
        name + '.json',
        new TextEncoder().encode(JSON.stringify(payload, null, 2)),
        'application/json',
      )
    }
    if (id === 'delete') {
      const single = stepAt() && a.steps.length > 1
      return showDialog(
        single ? '删除步骤' : '删除动作',
        escape(single ? lastLabel(stepAt()) : a.name),
        '删除',
        () => {
          if (single)
            store(
              rearrangeAction(
                a,
                a.steps.map((_, i) => i).filter((i) => i !== step),
              ),
              true,
            )
          else {
            actions.splice(index, 1)
            persist()
            choose(index)
          }
        },
      )
    }
  }
  loader.onchange = async () => {
    const files = [...loader.files]
    loader.value = ''
    try {
      const incoming = []
      for (const file of files) {
        if (/\.atn$/i.test(file.name)) {
          check(file.size <= 32 * 1024 * 1024, 'ATN 文件过大')
          incoming.push(...actionsFromAtn(new Uint8Array(await file.arrayBuffer())))
          continue
        }
        check(file.size <= 8_000_000, '动作文件过大')
        const json = JSON.parse((await file.text()).replace(/^\uFEFF/, ''))
        for (const a of json.version === 1 && Array.isArray(json.actions) ? json.actions : [json])
          incoming.push(analyzeAction(a).action)
      }
      const add = (rows) => {
        check(!recorder && !playing, '请先停止录制和回放')
        check(rows.length + actions.length <= 256, '动作库最多 256 个动作')
        for (const row of rows) {
          if (row.shortcut && actions.some((a) => a.shortcut === row.shortcut)) delete row.shortcut
          actions.push(row)
        }
        choose(actions.length - rows.length)
        if (persist() !== false) toast('已载入 ' + rows.length + ' 个动作。播放前请核对步骤。')
      }
      if (incoming.some((v) => v.atn)) chooseActions(incoming, add)
      else add(incoming)
    } catch (e) {
      warn(e)
    }
  }
  panel.addEventListener('click', (e) => {
    e.stopPropagation()
    const b = e.target.closest('button')
    if (!b) {
      menu.hidden = true
      return
    }
    const id = b.dataset.ax
    if (id === 'choose' || id === 'tile') {
      choose(Number(b.dataset.index))
      if (id === 'tile') run('play').catch(warn)
      return
    }
    const n = b.closest('[data-n]')
    if (n) step = Number(n.dataset.n)
    if (id === 'selectStep') {
      for (const el of list.querySelectorAll('[data-n]')) el.classList.toggle('here', el === n)
      if (!recorder) draw(true)
      return
    }
    run(id).catch(warn)
  })
  panel.addEventListener('dblclick', (e) => {
    if (recorder) return
    const n = e.target.closest('[data-n]')
    if (n) {
      step = Number(n.dataset.n)
      run('edit').catch(warn)
    }
  })
  let dragging
  list.ondragstart = (e) => {
    const n = e.target.closest('[data-n]')
    if (!n || recorder) return
    dragging = Number(n.dataset.n)
    e.dataTransfer.setData('text/plain', String(dragging))
    e.stopPropagation()
  }
  list.ondragover = (e) => {
    e.preventDefault()
    e.stopPropagation()
  }
  list.ondragend = () => {
    dragging = null
  }
  list.ondrop = (e) => {
    e.preventDefault()
    e.stopPropagation()
    const n = e.target.closest('[data-n]')
    try {
      if (dragging != null && n) move(Number(n.dataset.n), dragging)
    } catch (err) {
      warn(err)
    }
    dragging = null
  }
  let drag
  const header = q('.act-drag')
  header.onpointerdown = (e) => {
    if (e.target.closest('button')) return
    const r = panel.getBoundingClientRect()
    drag = { x: e.clientX - r.x, y: e.clientY - r.y }
    header.setPointerCapture(e.pointerId)
  }
  header.onpointermove = (e) => {
    if (drag) position(e.clientX - drag.x, e.clientY - drag.y)
  }
  header.onlostpointercapture = () => {
    drag = null
  }
  function position(x = panel.offsetLeft, y = panel.offsetTop) {
    if (panel.hidden) return
    panel.style.right = 'auto'
    panel.style.left = Math.max(0, Math.min(innerWidth - panel.offsetWidth, x)) + 'px'
    panel.style.top = Math.max(0, Math.min(innerHeight - panel.offsetHeight, y)) + 'px'
  }
  window.addEventListener('resize', () => position())
  document.addEventListener('pointerdown', (e) => {
    if (!panel.contains(e.target)) menu.hidden = true
  })
  function keyboard(e) {
    if (e.metaKey || e.ctrlKey) return false
    if (e.key === 'F9' && !e.shiftKey) {
      run('togglePanel').catch(warn)
      return true
    }
    const shortcut = (e.shiftKey ? 'Shift+' : '') + (e.altKey ? 'Alt+' : '') + e.key
    const i = actions.findIndex((a) => a.shortcut === shortcut)
    if (i < 0 || recorder || playing) return false
    if (!e.repeat) {
      choose(i)
      run('play').catch(warn)
    }
    return true
  }
  function fromJSON(ops, name) {
    const action = analyzeAction(ops).action
    store({ ...action, name, set: '我的动作' })
    panel.hidden = false
    buttons = false
    draw()
    position()
  }
  return { capture, navigate, keyboard, run, fromJSON, recording: () => !!recorder && !playing }
}
