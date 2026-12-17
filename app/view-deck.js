import { $, escape, toast, warn, popup } from './ui.js'
import { drawDifference } from './view-difference.js'
import { icon } from './icons.js'
import { renderDocument } from '../core/document.js'
import { displayCanvas } from '../core/color-view.js'
import { lightScreen } from './light-view.js'
import {
  arrangement,
  viewState,
  fitView,
  zoomView,
  matchView,
  visiblePose,
  nextDocument,
  viewPortion,
  scrollToPoint,
} from './view-layout.js'

const btn = (action, ico, text) =>
  `<button type="button" data-pane-action="${action}" title="${text}" aria-label="${text}">${icon(ico, 14)}</button>`
const option = (id, text, current) =>
  `<option value="${id}" ${current ? 'selected' : ''}>${escape(text)}</option>`
const pct = (zoom) => Number((zoom * 100).toFixed(1)) + '%'
const tracks = (values) => values.map((f) => 'minmax(0,' + f + 'fr)').join(' ')
const docOf = (v) => v.reference?.doc || v.tab.doc
const cell = (tab, pose = viewState(tab)) => ({ tab, pose, comparison: 'normal', boundary: 0.5 })
const render = (d, p) => lightScreen(p, d) ?? displayCanvas(d, renderDocument(d), p.proof)
const clamp = (v, min, max) => Math.min(max, Math.max(v, min))

function renderThumbnail(canvas, src, view, d, rect, pixelRatio) {
  const { width, height } = rect
  const { x, y, w, h } = visiblePose(view, d, width, height)
  const ratio = Math.min(pixelRatio || 1, Math.sqrt(8e6 / Math.max(1, width * height)), 3)
  const a = Math.max(1, Math.round(width * ratio)),
    b = Math.max(1, Math.round(height * ratio))
  if (canvas.width !== a) canvas.width = a
  if (canvas.height !== b) canvas.height = b
  // Repeated readbacks may otherwise switch Chromium's resampling path
  // after the first frames, producing false differences in a still image.
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.resetTransform()
  ctx.clearRect(0, 0, a, b)
  ctx.setTransform(a / width, 0, 0, b / height, 0, 0)
  ctx.imageSmoothingEnabled = view.zoom < 3
  if (view.zoom < 1) ctx.imageSmoothingQuality = 'high'
  // The transparent checker is scoped to the actual image bounds, including
  // when most of a magnified image is offscreen.
  const paper = canvas.previousElementSibling
  Object.assign(paper.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' })
  if (src) ctx.drawImage(src, x, y, w, h)
  return { ctx, x, y, w, h }
}
function drawCompare(v, src, rect, current, t) {
  const { ctx, x, y, w, h } = renderThumbnail(
    v.canvas,
    v.comparison === 'difference' ? null : src,
    v.pose,
    docOf(v),
    rect,
    window.devicePixelRatio,
  )
  const navigator = v.comparison === 'navigator'
  v.box.hidden = !navigator
  v.canvas.classList.toggle('navigate', navigator)
  if (navigator) {
    const { x, y, w, h } = viewPortion(t, $('#viewport').getBoundingClientRect(), v.pose, docOf(v), rect)
    Object.assign(v.box.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' })
  }
  const comparing = v.comparison !== 'normal' && !navigator
  const wipe = v.comparison === 'wipe'
  v.divider.hidden = !wipe
  if (!comparing) return
  ctx.save()
  if (wipe) {
    const at = rect.width * v.boundary
    v.divider.style.left = at + 'px'
    ctx.beginPath()
    ctx.rect(at, 0, rect.width - at, rect.height)
    ctx.clip()
    ctx.clearRect(0, 0, rect.width, rect.height)
    ctx.drawImage(current, x, y, w, h)
  } else {
    const { count, peak } = drawDifference(ctx, src, current, rect, x, y, w, h)
    v.message.textContent = count
      ? `当前范围 · ${count.toLocaleString('zh-CN')} 个差异像素 · 峰值 ${peak}/255`
      : '当前范围 · 无可见差异'
    v.message.classList.add('delta')
  }
  ctx.restore()
}

export function viewDeck({ tab, tabs, activate, place, center, changed, canSwitch, channel, layer }) {
  const deck = $('#viewDeck'),
    workspace = $('#workspace'),
    picture = $('#picture'),
    bar = $('#viewControls')
  let views = [],
    active = 0,
    direction = 'tile',
    link = 'none',
    sx = 0.5,
    sy = 0.5,
    updating = false
  let preview,
    frame = 0,
    gesture
  const broken = new WeakSet()
  const current = () => views[active]
  const at = (e) => views[Number(e.target.closest('.docView')?.dataset.index)]
  const ensure = () => {
    if (!canSwitch()) throw Error('请先完成当前画布操作')
  }
  const capture = () => {
    if (current()) current().pose = viewState(current().tab)
  }
  function later() {
    if (!views.length || frame) return
    const schedule = document.hidden ? (fn) => setTimeout(fn, 20) : (fn) => requestAnimationFrame(fn)
    frame = schedule(() => {
      frame = 0
      try {
        draw()
      } catch (e) {
        warn(e)
      }
    })
  }
  function label(v) {
    if (!v.head) return
    const state = v === current() ? tab() : v.pose
    v.head.querySelector('.vZoom').textContent = pct(state.zoom)
    v.head.classList.toggle('edited', changed(v.tab) && !v.reference)
    v.head.classList.toggle('readOnly', !!v.reference)
    const text = v.reference ? '固定参考 · ' + v.reference.step : '当前内容'
    const item = v.head.querySelector('[data-pane-action=pin]')
    item.title = v.reference ? '返回实时视图' : '将此刻固定为参考'
    item.setAttribute('aria-label', item.title)
    item.setAttribute('aria-pressed', String(!!v.reference))
    const picker = v.head.querySelector('[data-pane-action=document]')
    const names = tabs
      .map((t, i) =>
        option(i, t.name + (v.reference && t === v.tab ? ' · ' + v.reference.step : ''), v.tab === t),
      )
      .join('')
    if (picker.dataset.items !== names) {
      picker.innerHTML = names
      picker.dataset.items = names
    }
    if (Number(picker.value) !== tabs.indexOf(v.tab)) picker.value = String(tabs.indexOf(v.tab))
    picker.title = v.tab.name + ' · ' + text
    const compare = v.head.querySelector('[data-pane-action=compare]')
    compare.hidden = v === current()
    const d = docOf(v)
    compare.disabled = d.width !== tab().doc.width || d.height !== tab().doc.height
    if (compare.disabled) v.comparison = 'normal'
    if (v.comparison === 'navigator') v.pose.fitting = true
    compare.value = v.comparison
    compare.title = compare.disabled
      ? '需要与活动文档尺寸相同'
      : '左侧为此视图，右侧为编辑视图。差值按屏幕颜色比较'
  }
  function draw() {
    if (!views.length || updating || !tab()) return
    const t = tab()
    for (const v of views) {
      label(v)
      if (v === current()) continue
      const rect = v.stage.getBoundingClientRect()
      if (!rect.width || !rect.height) continue
      const d = docOf(v)
      if (v.pose.fitting) {
        fitView(v.pose, d, rect.width, rect.height)
        v.head.querySelector('.vZoom').textContent = pct(v.pose.zoom)
      }
      try {
        const sharing = v.tab === t && !v.reference
        const same = sharing && v.pose.proof === t.proof && v.pose.lightView === t.lightView && !channel()
        // Read the editing surface during a drag so a close-up and an overview
        // update together. A different proof remains independent of that view.
        const frozen = v.comparison === 'normal' && !sharing
        const frameKey = frozen
          ? [
              d,
              v.pose.proof,
              v.pose.lightView,
              v.pose.zoom,
              v.pose.dx,
              v.pose.dy,
              rect.width,
              rect.height,
              devicePixelRatio,
            ]
          : null
        if (frameKey && v.still && frameKey.every((key, i) => key === v.still[i])) continue
        v.still = null
        let src
        if (same) src = picture
        else {
          const doc = sharing && preview ? preview : d
          if (
            v.cache?.doc !== doc ||
            v.cache.proof !== v.pose.proof ||
            v.cache.lightView !== v.pose.lightView
          ) {
            src = render(doc, v.pose)
            v.cache =
              doc.width * doc.height <= 10e6
                ? { doc, proof: v.pose.proof, lightView: v.pose.lightView, src }
                : null
          } else src = v.cache.src
        }
        drawCompare(v, src, rect, picture, t)
        v.still = frameKey
        v.message.hidden = v.comparison !== 'difference'
      } catch (err) {
        v.message.classList.remove('delta')
        v.message.textContent = '无法显示 · ' + err.message
        v.message.hidden = false
        if (!broken.has(v)) {
          warn(err)
          broken.add(v)
        }
      }
    }
  }
  function sync(source, mode = link) {
    if (!source || mode === 'none') return
    const state = source === current() ? tab() : source.pose
    for (const v of views)
      if (v !== source && v.comparison !== 'navigator') {
        matchView(state, docOf(source), v === current() ? tab() : v.pose, docOf(v), mode)
      }
    if (source !== current()) {
      updating = true
      try {
        place()
      } finally {
        updating = false
      }
    }
  }
  function setLink(mode) {
    if (!views.length) return
    link = mode
    const el = bar.querySelector('[data-pane-action=link]')
    el.value = mode
    el.classList.toggle('linked', mode !== 'none')
    sync(current(), mode)
    later()
  }
  function layout() {
    const { columns, rows, cells } = arrangement(views.length, direction, sx, sy)
    deck.style.gridTemplateColumns = tracks(columns)
    deck.style.gridTemplateRows = tracks(rows)
    for (const [i, v] of views.entries()) {
      const { col, row, w, h } = cells[i]
      v.root.style.gridColumn = `${col + 1}/span ${w}`
      v.root.style.gridRow = `${row + 1}/span ${h}`
    }
    for (const key of ['x', 'y']) {
      const el = deck.querySelector('[data-resize="' + key + '"]')
      const values = key === 'x' ? columns : rows
      el.hidden = values.length !== 2
      if (!el.hidden) {
        el.style[key === 'x' ? 'left' : 'top'] =
          'calc(' + values[0] * 100 + '% + ' + (2 - values[0] * 4) + 'px)'
        el.setAttribute('aria-valuenow', String(Math.round(100 * values[0])))
      }
      if (key === 'y') el.style.left = views.length === 3 && columns.length === 2 ? sx * 100 + '%' : '0'
    }
    later()
  }
  function attach() {
    for (const v of views) {
      v.root.classList.toggle('active', v === current())
      v.root.dataset.pinned = v.reference ? 'yes' : 'no'
      if (v === current()) {
        v.comparison = 'normal'
        v.cache = v.still = null
        if (workspace.parentElement !== v.stage) v.stage.append(workspace)
        v.canvas.width = v.canvas.height = 1
      }
    }
  }
  function build() {
    if (views.length <= 1) return single()
    updating = true
    try {
      deck.replaceChildren()
      deck.classList.add('multi')
      bar.hidden = false
      bar.innerHTML = `<select data-pane-action="link" aria-label="视图联动" title="视图联动">${option('none', '独立视图', link === 'none')}${option('all', '联动全部', link === 'all')}${option('zoom', '联动缩放', link === 'zoom')}${option('position', '联动位置', link === 'position')}</select>${btn('fitAll', 'Maximize', '全部适合窗口')}${btn('single', 'PanelLeft', '全部合并到标签页')}`
      bar.querySelector('select').classList.toggle('linked', link !== 'none')
      for (const [i, v] of views.entries()) {
        const el = document.createElement('section')
        el.className = 'docView'
        el.dataset.index = i
        el.setAttribute('aria-label', '视图 ' + (i + 1))
        el.innerHTML = `<div class="viewHead">
    <button type="button" class="viewNumber" data-pane-action="focus" title="切换编辑视图">${i + 1}</button>
    <select data-pane-action="document" aria-label="视图 ${i + 1} 的文档"></select>
    <button type="button" class="vZoom" data-pane-action="actual" title="实际像素"></button>
    <select data-pane-action="compare" aria-label="视图 ${i + 1} 的比较方式"><option value="normal">并排</option><option value="navigator">导航</option><option value="wipe">划分</option><option value="difference">差值</option></select>
    ${btn('pin', 'LockKeyhole', '固定参考')}${btn('remove', 'X', '移除此视图，保留文档')}</div>
    <div class="viewStage"><div class="viewPaper"></div><canvas class="viewCopy" aria-label="视图 ${i + 1} 的图像"></canvas>
    <div class="viewPortion" hidden></div>
    <div class="viewWipe" role="slider" aria-label="比较分界线" tabindex="0" hidden></div>
    <span class="viewNotice" hidden></span></div>`
        deck.append(el)
        Object.assign(v, {
          still: null,
          root: el,
          head: el.firstElementChild,
          stage: el.lastElementChild,
          canvas: el.querySelector('.viewCopy'),
          box: el.querySelector('.viewPortion'),
          divider: el.querySelector('.viewWipe'),
          message: el.querySelector('.viewNotice'),
        })
      }
      for (const key of ['x', 'y']) {
        const el = document.createElement('div')
        el.dataset.resize = key
        el.className = 'viewResize'
        el.setAttribute('role', 'separator')
        el.setAttribute('aria-orientation', key === 'x' ? 'vertical' : 'horizontal')
        el.setAttribute('aria-label', key === 'x' ? '调整两栏宽度' : '调整两行高度')
        el.tabIndex = 0
        deck.append(el)
      }
      attach()
      layout()
      for (const v of views) label(v)
    } finally {
      updating = false
    }
    if (tab().fitting) center(tab())
    place()
  }
  function single() {
    if (!views.length && !deck.classList.contains('multi')) return
    views = []
    preview = gesture = null
    active = 0
    link = 'none'
    bar.hidden = true
    bar.replaceChildren()
    deck.classList.remove('multi')
    deck.style.removeProperty('grid-template-columns')
    deck.style.removeProperty('grid-template-rows')
    deck.replaceChildren(workspace)
    if (tab()) {
      if (tab().fitting) center(tab())
      place()
    }
  }

  function changeTab(t, focus, replace) {
    preview = null
    if (!views.length) return
    capture()
    const found = replace
      ? null
      : (focus ?? (t === current().tab ? current() : views.find((v) => v.tab === t && !v.reference)))
    if (found) {
      active = views.indexOf(found)
      Object.assign(t, found.pose)
    } else {
      const v = current()
      v.tab = t
      v.pose = viewState(t)
      v.cache = null
    }
    attach()
  }
  function focus(v) {
    ensure()
    if (v.reference) {
      toast('这是固定参考。点锁图标可返回实时视图。')
      return
    }
    if (v !== current()) activate(v.tab, v)
  }
  function remove(v) {
    ensure()
    const old = current(),
      wasActive = old === v
    capture()
    const next = views.filter((row) => row !== v)
    const other = next.find((row) => !row.reference)
    if (!other) return single()
    if (wasActive) focus(other)
    const selected = current()
    views = next
    active = views.indexOf(selected)
    build()
  }
  function closing(t) {
    if (!views.length) return
    // A closed document must never be retained by a frozen view.
    const left = views.filter((v) => v.tab !== t)
    const target = left.find((v) => v === current()) || left.find((v) => !v.reference)
    if (!target) {
      single()
      return
    }
    if (t === tab()) activate(target.tab, target)
    active = left.indexOf(target)
    views = left
    build()
    return target.tab
  }
  function arrange(n, kind = 'tile') {
    ensure()
    capture()
    const t = tab()
    const keep = current() || cell(t)
    const ordered = [keep, ...views.filter((v) => v !== keep)].slice(0, n)
    for (const other of [...tabs].reverse()) {
      if (ordered.length >= n) break
      if (!ordered.some((v) => v.tab === other))
        ordered.push(cell(other, { ...viewState(other), fitting: true }))
    }
    while (ordered.length < n) ordered.push(cell(t, { ...viewState(t), fitting: true }))
    direction = kind
    sx = sy = 0.5
    active = 0
    views = ordered
    build()
  }
  function add(reference) {
    ensure()
    capture()
    if (views.length >= 6) throw Error('已有六个视图，请先移除一个')
    if (!views.length) {
      active = 0
      views = [cell(tab())]
    }
    const v = cell(tab(), { ...viewState(tab()), fitting: true })
    v.reference = reference
    views.push(v)
    direction = 'tile'
    build()
    return v
  }
  function saved() {
    ensure()
    const t = tab(),
      state = t.saved
    if (!state?.doc) throw Error('当前文档尚未保存，请使用固定参考')
    const before = cell(t)
    before.reference = { doc: state.doc, step: '已保存' }
    views = [cell(t), before]
    active = 0
    sx = sy = 0.5
    direction = 'tile'
    link = 'all'
    build()
  }
  function detail() {
    ensure()
    const t = tab(),
      l = layer()
    const target = cell(t)
    target.comparison = 'navigator'
    views = [cell(t), target]
    active = 0
    sx = 0.65
    sy = 0.5
    direction = 'tile'
    link = 'none'
    build()
    const selected = l?.canvas
    const d = t.doc
    const x = selected ? l.left + selected.width / 2 : d.width / 2
    const y = selected ? l.top + selected.height / 2 : d.height / 2
    t.zoom = Math.min(32, Math.max(t.zoom * 2, 1))
    t.fitting = false
    t.dx = (d.width / 2 - clamp(x, 0, d.width)) * t.zoom
    t.dy = (d.height / 2 - clamp(y, 0, d.height)) * t.zoom
    place()
  }
  function navigate(v, e, scale) {
    const r = v.stage.getBoundingClientRect()
    const t = tab()
    if (scale) zoomView(t, t.zoom * scale)
    scrollToPoint(t, v.pose, docOf(v), r, e.clientX - r.left, e.clientY - r.top)
    place()
  }
  function moveCamera(v, update, once = false) {
    const p = v === current() ? tab() : v.pose
    update(p)
    if (v === current()) place()
    if (once || v !== current()) sync(v, once ? 'all' : link)
    later()
  }
  function fit(v) {
    moveCamera(v, (p) => {
      if (v === current()) center(p)
      else p.fitting = true
    })
  }
  function pin(v) {
    ensure()
    if (v === current()) add({ doc: v.tab.doc, step: v.tab.states[v.tab.index].step })
    else {
      v.reference = v.reference ? undefined : { doc: v.tab.doc, step: v.tab.states[v.tab.index].step }
      v.cache = null
      if (!v.reference) v.comparison = 'normal'
      attach()
      later()
    }
  }
  function command(name) {
    ensure()
    if (name === 'menu') return popup('排列', $('#arrange'))
    if (name === 'single') return single()
    if (name === 'window') return add()
    if (name === 'saved') return saved()
    if (name === 'detail') return detail()
    if (name === 'pin') return add({ doc: tab().doc, step: tab().states[tab().index].step })
    if (name === 'tile') return arrange(clamp(tabs.length, 2, 6))
    if (name === 'columns' || name === 'rows') return arrange(2, name)
    if (name === 'three' || name === 'four' || name === 'six')
      return arrange({ three: 3, four: 4, six: 6 }[name])
    if (name === 'next' || name === 'previous')
      return activate(nextDocument(tabs, tab(), name === 'next' ? 1 : -1))
    if (!views.length) arrange(2)
    if (name === 'fitAll') {
      setLink('none')
      for (const v of views) fit(v)
    } else if (name === 'link') setLink(link === 'none' ? 'all' : 'none')
    else if (['zoom', 'position', 'all'].includes(name)) {
      sync(current(), name)
      later()
    }
  }
  function run(fn) {
    return (e) => {
      try {
        fn(e)
      } catch (err) {
        warn(err)
        later()
      }
    }
  }
  function select(e) {
    const what = e.target.dataset.paneAction
    if (!what) return
    const v = at(e),
      value = e.target.value
    if (what === 'link') setLink(value)
    if (what === 'document') {
      ensure()
      const other = tabs[Number(value)]
      if (!other) return
      if (v === current()) {
        if (v.tab !== other) activate(other, undefined, true)
      } else {
        Object.assign(v, cell(other, { ...viewState(other), fitting: true }), {
          reference: undefined,
          cache: null,
        })
        attach()
        sync(current())
        later()
      }
    }
    if (what === 'compare') {
      v.comparison = value
      if (value === 'navigator') v.pose.fitting = true
      else if (value !== 'normal') {
        if (
          v.tab === tab() &&
          !v.reference &&
          v.pose.proof === tab().proof &&
          v.pose.lightView === tab().lightView &&
          !channel()
        ) {
          const saved = tab().saved?.doc
          const valid = saved && saved.width === tab().doc.width && saved.height === tab().doc.height
          v.reference = valid ? { doc: saved, step: '已保存' } : { doc: tab().doc, step: '比较起点' }
          attach()
        }
        matchView(tab(), tab().doc, v.pose, docOf(v))
      }
      later()
    }
    e.target.blur()
  }
  function button(e) {
    const action = e.target.closest('button[data-pane-action]')?.dataset.paneAction
    if (!action) return
    const v = at(e)
    if (action === 'remove') remove(v)
    else if (action === 'pin') pin(v)
    else if (action === 'actual')
      moveCamera(v.comparison === 'navigator' ? current() : v, (p) => zoomView(p, 1))
    else if (action === 'focus') focus(v)
    else command(action)
  }
  for (const parent of [bar, deck]) {
    parent.addEventListener('change', run(select))
    parent.addEventListener('click', run(button))
  }
  function setSplit(key, p) {
    if (key === 'x') sx = clamp(p, 0.22, 0.78)
    else sy = clamp(p, 0.22, 0.78)
    layout()
  }
  function setBoundary(v, p) {
    v.boundary = clamp(p, 0.02, 0.98)
    v.divider.setAttribute('aria-valuenow', String(Math.round(v.boundary * 100)))
    later()
  }
  deck.addEventListener(
    'keydown',
    run((e) => {
      if (!e.target.matches('.viewResize,.viewWipe') || !e.key.startsWith('Arrow')) return
      e.stopPropagation()
      e.preventDefault()
      const amount = (e.shiftKey ? 0.1 : 0.02) * (['ArrowUp', 'ArrowLeft'].includes(e.key) ? -1 : 1)
      const key = e.target.dataset.resize
      if (key) setSplit(key, (key === 'x' ? sx : sy) + amount)
      else setBoundary(at(e), at(e).boundary + amount)
    }),
  )
  deck.addEventListener(
    'dblclick',
    run((e) => {
      const key = e.target.dataset.resize
      if (key) return setSplit(key, 0.5)
      if (e.target.matches('.viewWipe')) return setBoundary(at(e), 0.5)
      if (e.target.closest('.viewHead') && !e.target.closest('select,button')) fit(at(e))
    }),
  )
  deck.addEventListener(
    'wheel',
    run((e) => {
      if (!e.target.matches('.viewCopy,.viewWipe')) return
      e.preventDefault()
      const v = at(e)
      if (v.comparison === 'navigator')
        return navigate(v, e, Math.exp(-clamp(e.deltaY, -150, 150) * (e.ctrlKey ? 0.012 : 0.002)))
      const r = v.stage.getBoundingClientRect()
      moveCamera(
        v,
        (p) =>
          zoomView(
            p,
            p.zoom * Math.exp(-clamp(e.deltaY, -150, 150) * (e.ctrlKey ? 0.012 : 0.002)),
            e.clientX - r.left - r.width / 2,
            e.clientY - r.top - r.height / 2,
          ),
        e.shiftKey,
      )
    }),
    { passive: false },
  )
  deck.addEventListener(
    'pointerdown',
    run((e) => {
      if (gesture || e.button > 1 || !e.target.matches('.viewCopy,.viewWipe,.viewResize')) return
      e.preventDefault()
      const v = at(e)
      const resize = e.target.dataset.resize
      gesture = {
        id: e.pointerId,
        resize,
        wipe: e.target.matches('.viewWipe'),
        v,
        panning: e.button === 1,
        x: e.clientX,
        y: e.clientY,
        dx: v?.pose.dx,
        dy: v?.pose.dy,
      }
      e.target.setPointerCapture(e.pointerId)
      if (v?.comparison === 'navigator') navigate(v, e)
    }),
  )
  deck.addEventListener(
    'pointermove',
    run((e) => {
      const g = gesture
      if (!g || g.id !== e.pointerId) return
      const { v, resize, wipe } = g
      if (resize) {
        const r = deck.getBoundingClientRect()
        setSplit(resize, resize === 'x' ? (e.clientX - r.left) / r.width : (e.clientY - r.top) / r.height)
        return
      }
      if (v.comparison === 'navigator') return navigate(v, e)
      if (wipe) {
        const r = v.stage.getBoundingClientRect()
        setBoundary(v, (e.clientX - r.left) / r.width)
        return
      }
      const dx = e.clientX - g.x,
        dy = e.clientY - g.y
      if (!g.panning && Math.hypot(dx, dy) < 3) return
      g.panning = true
      moveCamera(
        v,
        (p) => {
          p.dx = g.dx + dx
          p.dy = g.dy + dy
          p.fitting = false
        },
        e.shiftKey,
      )
    }),
  )
  function release(e) {
    const g = gesture
    if (!g || g.id !== e.pointerId) return
    gesture = null
    if (
      e.type === 'pointerup' &&
      !g.resize &&
      !g.wipe &&
      !g.panning &&
      views.includes(g.v) &&
      g.v.comparison !== 'navigator'
    )
      focus(g.v)
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
    deck.addEventListener(event, run(release))
  const observer = new ResizeObserver(later)
  observer.observe(deck)
  return {
    command,
    closing,
    changeTab,
    painted(d) {
      preview = views.length ? d : undefined
      later()
    },
    positioned(once = false) {
      if (!views.length || updating) return
      sync(current(), once ? 'all' : link)
      later()
    },
    keyboard(e) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !(e.key === 'Tab' || e.code === 'Backquote')) return false
      command(e.shiftKey ? 'previous' : 'next')
      return true
    },
  }
}
