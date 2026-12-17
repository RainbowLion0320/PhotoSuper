import { applyOperation, locate, snapshot } from '../core/document.js'
import { effectKeys, effectNames } from '../core/styles.js'
import { getStyle, styleInfo, multipleEffects } from '../core/style-edit.js'
import { contourPresets } from '../core/style-contour.js'
import { maxPAT, readPAT } from '../core/pattern-library.js'
import { hexColor } from '../core/colors.js'
import { check } from '../core/surface.js'
import { floating, live } from './adjust.js'
import { icon } from './icons.js'
import { escape } from './ui.js'
import { readSetting, slider, toggle, propertyPanel } from './styles-panel.js'
import { blendingPanel } from './blending.js'
import { gradientPanel } from './gradient-panel.js'
import { ink } from './color.js'
import { editContour } from './style-contour.js'
import { renderStyleControls, gradientData } from './style-controls.js'
import { libraryPanel } from './style-presets.js'

const fxOrder = [
  'bevel',
  'stroke',
  'innerShadow',
  'innerGlow',
  'satin',
  'solidFill',
  'gradientOverlay',
  'patternOverlay',
  'outerGlow',
  'dropShadow',
]
const button = (key, ico, label, disabled = false) =>
  `<button type="button" data-do="${key}" title="${label}" aria-label="${label}" ${disabled ? 'disabled' : ''}>${icon(ico)}</button>`
const matching = (a, b) => a.kind === b.kind && a.index === b.index
export function stylesPanel({ doc, layer, paint, apply, download, initial }) {
  const id = layer.id
  const ops = []
  let draft = snapshot(doc),
    selected = initial || styleInfo(layer)?.find((e) => e.enabled) || { kind: 'dropShadow', index: 0 }
  let current, frame, coalesce, drag, angle
  const actual = () => locate(draft, id).l
  const { box, q } = floating(
    '图层样式 <small>' + escape(layer.name) + '</small>',
    `
   <div class="effects"><aside><div class="fxTabsHead">
    <button data-do="library">${icon('FolderOpen')} 样式库…</button>
    <button data-do="blend">${icon('SlidersHorizontal')} 混合选项…</button>
   </div><nav></nav>
   <div class="fxManage">${button('up', 'ArrowUp', '上移效果')}${button('down', 'ArrowDown', '下移效果')}${button('duplicate', 'Copy', '复制效果')}${button('delete', 'Trash2', '删除效果')}</div>
   </aside>
   <div class="fxBody"><div class="effectTitle"></div><div class="settings"></div></div>
   </div>
   <div class="fxFooter">${live}${toggle('显示全部效果', 'master', true)}<input type="file" name="pat" hidden accept=".pat"><span></span><button data-do="light">${icon('Sun', 14)} 全局光…</button><button data-do="reset">${icon('RotateCcw', 14)} 复位</button></div>`,
    () => {
      if (ops.length) apply(ops, '图层样式')
    },
    () => {
      cancelAnimationFrame(frame)
      paint()
    },
  )
  box.classList.add('propertyPanel', 'fxPanel')
  const pane = q('.settings'),
    nav = q('nav')
  function message(e) {
    q('.warn').hidden = !e
    q('.warn').textContent = e?.message ?? ''
  }
  function guard(cb) {
    try {
      cb()
      message()
    } catch (e) {
      message(e)
      refresh()
    }
  }
  function show(copy = draft) {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (!box.open) return
      try {
        if (q('[name=live]').checked) paint(copy)
        else paint()
      } catch (e) {
        message(e)
      }
    })
  }
  function temp(steps) {
    if (!steps) return show()
    const copy = snapshot(draft)
    for (const op of [].concat(steps)) applyOperation(copy, op)
    show(copy)
  }
  function run(steps, signature) {
    const list = [].concat(steps)
    const copy = snapshot(draft)
    for (const op of list) applyOperation(copy, op)
    if (signature && coalesce === signature && list.length === 1) ops.pop()
    coalesce = signature
    ops.push(...list)
    draft = copy
    show()
  }
  const init = (values = {}) => ({ op: 'effect', id, kind: selected.kind, index: selected.index, ...values })
  const active = () => getStyle(actual(), selected.kind, selected.index)
  function adjust(data, redraw = false) {
    const change = init({ enabled: true, ...data })
    const single = Object.keys(data)[0]
    // A partial gradient change can depend on the previous set of stops.
    // Only coalesce self-contained scalar updates from a single control.
    const scalar = Object.keys(data).length === 1 && typeof data[single] !== 'object'
    run(change, scalar ? [selected.kind, selected.index, single].join('-') : null)
    if (redraw) refresh()
    else {
      q('[name=enabled]').checked = active().enabled
      q('[name=master]').disabled = false
      q('[name=master]').checked = !actual().effects?.disabled
      tabs()
    }
  }
  function tabs() {
    const entries = styleInfo(actual()) || [],
      old = nav.scrollTop
    const rows = []
    for (const kind of fxOrder) {
      const items = entries.filter((e) => e.kind === kind)
      const list = items.length ? items : [{ kind, index: 0 }]
      for (const [i, t] of list.entries()) {
        const label = effectNames[kind] + (items.length > 1 ? ' ' + (i + 1) : '')
        const chosen = matching(t, selected)
        const repeated = multipleEffects.has(kind)
        const amount = actual().effects?.[kind]?.length || 0
        if (chosen) {
          current = {
            ...t,
            label,
            exists: !!items.length,
            previous: items[i - 1]?.index,
            next: items[i + 1]?.index,
          }
          q('[data-do=up]').disabled = current.previous == null
          q('[data-do=down]').disabled = current.next == null
          q('[data-do=duplicate]').disabled = !repeated || !items.length || amount >= 10
          q('[data-do=delete]').disabled = !items.length
        }
        rows.push(`<div class="fxRow ${chosen ? 'selected' : ''}" data-kind="${kind}" data-slot="${t.index}" draggable="${!!items.length && repeated}">
        <input data-check="${effectKeys.indexOf(kind)}" type="checkbox" aria-label="启用${label}" ${t.enabled ? 'checked' : ''}>
        <button data-tab="${effectKeys.indexOf(kind)}" aria-pressed="${chosen}">${label}</button>
        ${repeated && i === 0 && amount < 10 ? `<button class="fxAdd" data-add title="新增${effectNames[kind]}" aria-label="新增${effectNames[kind]}">${icon('SquarePlus', 14)}</button>` : ''}
       </div>`)
      }
    }
    nav.innerHTML = rows.join('')
    nav.scrollTop = old
  }
  function refresh(reset = false) {
    const top = reset ? 0 : pane.scrollTop
    tabs()
    const e = active()
    q('.effectTitle').innerHTML =
      `<b>${current.label}</b>${toggle('启用', 'enabled', e.enabled)}<span></span>${button('defaults', 'RotateCcw', '恢复此项默认值', !current.exists)}`
    q('[name=master]').disabled = !actual().effects
    q('[name=master]').checked = !actual().effects?.disabled
    renderStyleControls(pane, e, selected.kind, draft, layer.effects?.[selected.kind])
    pane.scrollTop = top
    if (reset) q('.fxRow.selected')?.scrollIntoView({ block: 'nearest' })
  }
  function pick(candidate) {
    const { kind, index = 0 } = candidate
    selected = { kind, index }
    coalesce = null
    refresh(true)
  }
  function changeOrder(order) {
    run(init({ moveTo: order }))
    pick({ kind: selected.kind, index: order })
  }
  function address(row) {
    return { kind: row.dataset.kind, index: +row.dataset.slot }
  }
  nav.onclick = (e) =>
    guard(() => {
      const row = e.target.closest('.fxRow')
      if (!row || e.target.closest('input')) return
      pick(address(row))
      if (e.target.closest('[data-add]')) {
        const kind = selected.kind
        const index = current.exists ? actual().effects?.[kind]?.length || 0 : 0
        run({ op: 'effect', id, kind, index })
        pick({ kind, index })
      }
    })
  nav.onchange = (e) =>
    guard(() => {
      const value = e.target.checked
      selected = address(e.target.closest('.fxRow'))
      adjust({ enabled: value }, true)
    })
  nav.ondragstart = (e) => {
    const r = e.target.closest('[draggable=true]')
    if (r) {
      drag = address(r)
      e.dataTransfer.setData('text/plain', drag.kind)
    }
  }
  nav.ondragover = (e) => {
    const el = e.target.closest('.fxRow')
    if (el && drag?.kind === el.dataset.kind) e.preventDefault()
  }
  nav.ondrop = (e) =>
    guard(() => {
      const el = e.target.closest('.fxRow')
      if (el && drag?.kind === el.dataset.kind) {
        e.preventDefault()
        selected = drag
        changeOrder(+el.dataset.slot)
      }
    })
  nav.ondragend = () => {
    drag = null
  }
  const op = (action, props = {}) => ({ op: 'layerStyle', action, ...props })
  function done(steps) {
    run(steps)
    selected = styleInfo(actual())?.[0] || { kind: 'dropShadow', index: 0 }
    refresh(true)
  }
  const callbacks = {
    light: () =>
      lightPanel({
        doc: draft,
        apply: (s) => {
          run(s)
          refresh()
        },
        paint: (d) => show(d || draft),
      }),
    library: () =>
      libraryPanel({ doc: draft, layer: actual(), download, apply: done, paint: (d) => show(d || draft) }),
    blend: () => blendingPanel({ doc: draft, layer: actual(), apply: run, paint: (d) => show(d || draft) }),
    up: () => changeOrder(current.previous),
    down: () => changeOrder(current.next),
    duplicate: () => {
      run(init({ duplicate: true }))
      pick({ kind: selected.kind, index: selected.index + 1 })
    },
    delete: () => {
      const { kind, index } = selected
      run(init({ remove: true }))
      const items = (styleInfo(actual()) || []).filter((e) => e.kind === kind)
      pick(items.find((e) => e.index >= index) ?? items.at(-1) ?? { kind, index: 0 })
    },
    defaults: () => {
      run(init({ reset: true }))
      refresh()
    },
    reset: () => {
      ops.length = 0
      draft = snapshot(doc)
      pick(initial ?? styleInfo(layer)?.[0] ?? { kind: 'dropShadow', index: 0 })
      show()
    },
  }
  box.addEventListener('click', (e) => {
    const key = e.target.closest('[data-do]')?.dataset.do
    if (key) guard(callbacks[key])
  })
  q('.effectTitle').onchange = (e) => guard(() => adjust({ enabled: e.target.checked }))
  q('[name=live]').onchange = () => show()
  q('[name=master]').onchange = (e) => guard(() => run(op('visibility', { id, visible: e.target.checked })))
  let importKind
  function importPattern(kind) {
    importKind = kind
    q('[name=pat]').click()
  }
  q('[name=pat]').onchange = async (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    try {
      check(file.size <= maxPAT, '图案文件超出容量')
      const library = readPAT(new Uint8Array(await file.arrayBuffer()))
      if (!box.open) return
      const patternId = library.entries[0].pattern.id
      run([
        { op: 'pattern', action: 'import', library },
        { op: 'effect', id, kind: importKind, index: selected.index, patternId, enabled: true },
      ])
      refresh()
    } catch (error) {
      message(error)
    }
  }
  function input(key, value) {
    let e = active()
    if (key === 'fade') {
      if (value === 'custom') {
        refresh()
        q('[data-open-ramp]').click()
      } else if (value === 'restore') {
        const { opacityStops } = gradientData(layer.effects[selected.kind].gradient)
        adjust({ gradient: { opacityStops } }, true)
      } else adjust({ fade: value }, true)
      return
    }
    if (key === 'paintType') {
      if (value === 'gradient') {
        const glow = selected.kind === 'innerGlow' || selected.kind === 'outerGlow'
        adjust({ from: e.color ? hexColor(e.color) : ink.fg, to: ink.bg, ...(glow ? { fade: 'out' } : {}) }, true)
      } else if (value === 'pattern') {
        if (!draft.patterns?.length) {
          refresh()
          importPattern(selected.kind)
        } else adjust({ patternId: draft.patterns[0].id }, true)
      } else
        adjust(
          { color: e.gradient?.colorStops?.[0]?.color ? hexColor(e.gradient.colorStops[0].color) : ink.fg },
          true,
        )
      return
    }
    if (key === 'useTexture' && value && !draft.patterns?.length) {
      refresh()
      importPattern('bevel')
      return
    }
    if (key === 'angle') q('[data-angle]')?.style.setProperty('--deg', -value + 'deg')
    if ((key === 'angle' || key === 'altitude') && e.useGlobalLight) {
      run([init({ enabled: true, useGlobalLight: true }), op('globalLight', { [key]: value })])
      q('[name=enabled]').checked = true
      tabs()
      return
    }
    if (key === 'useGlobalLight' && !value) {
      const local = { useGlobalLight: false, angle: draft.globalAngle ?? 120 }
      if (selected.kind === 'bevel') local.altitude = draft.globalAltitude ?? 30
      adjust(local, true)
      return
    }
    adjust(
      { [key]: value },
      ['patternId', 'useTexture', 'useShape', 'useGlobalLight', 'reverse', 'method', 'style'].includes(key),
    )
    if (key === 'useTexture' || key === 'useShape') pane.scrollTop = pane.scrollHeight
  }
  pane.oninput = (event) =>
    guard(() => {
      const pair = readSetting(event.target)
      if (pair) input(...pair)
    })
  pane.onpointerdown = (e) => {
    const dial = e.target.closest('[data-angle]')
    if (!dial) return
    dial.setPointerCapture(e.pointerId)
    angle = (event) => {
      const r = dial.getBoundingClientRect()
      const v = Math.round(
        (Math.atan2(r.y + r.height / 2 - event.clientY, event.clientX - r.x - r.width / 2) * 180) / Math.PI,
      )
      const slider = q('[name=angle]')
      slider.value = String(v)
      guard(() => input(...readSetting(slider)))
    }
    angle(e)
  }
  pane.onpointermove = (e) => {
    if (angle && e.target.hasPointerCapture(e.pointerId)) angle(e)
  }
  pane.onlostpointercapture = () => {
    angle = null
  }
  pane.onclick = (event) =>
    guard(() => {
      const b = event.target.closest('button')
      if (!b) return
      const e = active()
      const key = b.dataset.curve
      const temporary = (patch) => temp(patch ? init({ enabled: true, ...patch }) : null)
      if (key)
        editContour({
          title: key === 'shapeContour' ? '形状等高线' : selected.kind === 'bevel' ? '光泽等高线' : '等高线',
          current: e[key] ?? contourPresets['直线'],
          preview: (c) => temporary({ [key]: c }),
          commit: (c) => adjust({ [key]: c }, true),
          cancel: () => show(),
        })
      if (b.hasAttribute('data-open-ramp')) {
        const g = gradientData(e.gradient)
        g.method ??= e.interpolationMethod ?? 'classic'
        gradientPanel({
          current: g,
          ink,
          download,
          preview: (v) => temporary(v ? { gradient: gradientDataFromSettings(v) } : null),
          save: (v) => adjust({ gradient: gradientDataFromSettings(v) }, true),
          cancel: () => show(),
        })
      }
      if (b.hasAttribute('data-pat')) importPattern(selected.kind)
      if (b.hasAttribute('data-origin')) adjust({ phaseX: 0, phaseY: 0 }, true)
      if (b.hasAttribute('data-center')) adjust({ offsetX: 0, offsetY: 0 }, true)
    })
  refresh(true)
}
function gradientDataFromSettings({ name, stops, opacityStops, noise, smoothness, method }) {
  return { name, stops, opacityStops, noise, smoothness, method }
}

export function lightPanel({ doc, apply, paint }) {
  const op = { op: 'layerStyle', action: 'globalLight' }
  const { q, preview } = propertyPanel({
    doc,
    apply,
    paint,
    title: '全局光',
    body: `<div class="settings">${slider('角度', 'angle', doc.globalAngle ?? 120, -360, 360, '°')}${slider('高度', 'altitude', doc.globalAltitude ?? 30, 0, 90, '°')}<small>所有启用全局光的图层投影、内阴影和斜面将同步更新。</small></div>`,
    ops: () => (op.angle == null && op.altitude == null ? [] : [op]),
  })
  q('.settings').oninput = (e) => {
    const setting = readSetting(e.target)
    if (setting) {
      op[setting[0]] = setting[1]
      preview()
    }
  }
}
export function scalePanel({ doc, ids, apply, paint }) {
  let factor = 1
  const { q, preview } = propertyPanel({
    doc,
    apply,
    paint,
    title: '缩放效果',
    body: `<div class="settings">${slider('缩放', 'factor', 1, 1, 1000, '%', 1, 100)}<small>在选中的 ${ids.length} 个图层上按比例调整效果，图层内容尺寸不变。</small></div>`,
    ops: () => (factor === 1 ? [] : [{ op: 'layerStyle', action: 'scale', ids, factor }]),
  })
  q('.settings').oninput = (e) => {
    const setting = readSetting(e.target)
    if (setting) {
      factor = setting[1]
      preview()
    }
  }
}
