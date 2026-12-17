import { panelKeys } from './adjust.js'
import { controlsFor, editedAdjustment, readSettings } from '../core/adjustment-edit.js'
import { toneSource } from '../core/auto-tone.js'
import { sampleHue } from '../core/hue-analysis.js'
import {
  hueNames,
  hueZones,
  hueLabels,
  rangeKeys,
  hueCenter,
  limit,
  settingsRange,
  rangeSettings,
  nearestRange,
  targetRange,
} from '../core/hue-range.js'
import { makeDominant } from './background-save.js'
import { matchRecipe } from '../core/hue-action.js'
import { hueAxis } from './hue-axis.js'
import { colorFiles, colorIO } from './color-files.js'
import { icon } from './icons.js'
import { options } from './ui.js'
import { propertyPanel, readSetting, slider, toggle } from './styles-panel.js'

const presets = {
  default: ['默认值', {}],
  soft: ['低饱和', { 'master.saturation': -32, 'master.lightness': 5 }],
  bold: ['鲜明', { 'master.saturation': 22 }],
  foliage: ['秋日叶色', { 'greens.hue': -46, 'yellows.hue': -23, 'yellows.saturation': 20 }],
  water: ['深蓝水面', { 'cyans.hue': 15, 'blues.saturation': 26, 'blues.lightness': -17 }],
  sepia: ['褐色调', { colorize: true, 'colorization.hue': 32, 'colorization.saturation': 26 }],
  cool: ['蓝晒', { colorize: true, 'colorization.hue': 213, 'colorization.saturation': 51 }],
  custom: ['自定', null],
}
const action = (attr, title, name, extra = '') =>
  `<button ${attr} title="${title}" aria-label="${title}">${icon(name, 15)}${extra}</button>`
const tools = { target: '在图像上拖动', pick: '设置色相范围', add: '添加到范围', subtract: '从范围减去' }
const hints = {
  target: '在图像上左右拖动调整饱和度，按住 ⌘ / Ctrl 调色相',
  pick: '单击取色，按住 ⇧ 取 5 × 5 平均色',
  add: '单击扩展当前颜色范围',
  subtract: '单击缩小当前颜色范围',
}
const body = `<div class="toneLine">
 <label for="huePreset">预设</label>
 <select id="huePreset">${options(Object.fromEntries(Object.entries(presets).map(([k, v]) => [k, v[0]])), 'default')}</select>
 ${colorFiles('ahu')}
 </div>
 <div class="hueFocus">
 <canvas data-wheel width=320 height=320 aria-label="色相环" title="拖动边界或旋转整个范围。数字 1–4 选边界，方向键微调"></canvas>
 <section>
 <div class="toneLine"><span>图像主色</span><span class="grow"></span><button disabled data-all title="按主色重新划分颜色范围">全部采用</button></div>
 <div class="hueSpots">正在取色…</div>
 <div class="toneLine">${Object.keys(tools)
   .map((k) =>
     action(
       'data-pick="' + k + '"',
       tools[k],
       k === 'target' ? 'Hand' : 'Pipette',
       k === 'add' ? '+' : k === 'subtract' ? '−' : '',
     ),
   )
   .join('')}</div>
 </section></div>
 <div class="toneLine"><select name=zone aria-label="颜色范围">${options({ master: '全图', ...hueNames }, 'master')}</select>
 ${toggle('着色', 'colorize', false)}
 ${action('data-undo', '撤销调整', 'Undo2')}${action('data-redo', '重做调整', 'Redo2')}${action('data-reset', '复位全部', 'RotateCcw')}</div>
 <div class="hueTabs"></div>
 <div class="settings"></div>
 <canvas data-hue-strip width=752 height=104 aria-label="原色和结果色带" title="上方为原色，下方为调整后颜色。拖动中间区域移动范围，⇧ 拖动只移动内边界"></canvas>
 <div class="hueNumbers">${hueLabels.map((name, i) => `<label>${name}<span><input name="${rangeKeys[i]}" aria-label="${name}" type=number min=0 max=359 step=1>°</span></label>`).join('')}</div>
 <div data-dynamic hidden>${toggle('录制动作时按主色排名匹配下一张图', 'match', false)}</div>
 <output class="hueTip" aria-live="polite"></output>`

export function huePanel({ doc, layer, kind, above, paint, apply, download, detect, recording }) {
  const mode = doc.mode,
    old = layer?.adjustment
  const base = layer ? { op: 'editAdjustment', kind, id: layer.id } : { op: 'adjustment', kind, above }
  const command = () => ({ ...base, settings: state.settings })
  const prototype = readSettings(editedAdjustment(null, { kind }, mode), mode)
  const full = () => ({ ...prototype, ...initial, ...state.settings })
  const initial = readSettings(old, mode) || {}
  const source = toneSource(doc, base)
  const config = controlsFor(kind, mode)
  const stack = [],
    after = []
  const start = () => ({
    settings: {},
    zone: 'master',
    preset: layer ? 'custom' : 'default',
    raw: layer?.adjustmentOrigin?.bodies?.hue2,
  })
  let state = start(),
    tool = 'target',
    drag,
    colors = []
  const active = () => (full().colorize ? 'colorization' : state.zone)
  const span = () => (hueZones.includes(active()) ? settingsRange(full(), state.zone) : null)
  const { box, q, preview } = propertyPanel({
    title: (layer ? '编辑' : '新建') + '色相 / 饱和度',
    body,
    doc,
    paint,
    apply: (steps, title) => {
      const auto = recording && !layer && q('[name=match]').checked && matchRecipe(colors, full())
      return apply(auto ? [{ ...base, auto }] : steps, title)
    },
    ops: () => [command()],
  })
  box.classList.add('huePanel')
  const notice = (message, error = false) => {
    q('.hueTip').textContent = message
    q('.hueTip').classList.toggle('invalid', error)
  }
  const makeSnapshot = () => ({ ...state, settings: { ...state.settings } })
  const buttons = () => {
    q('[data-undo]').disabled = !stack.length
    q('[data-redo]').disabled = !after.length
  }
  function begin() {
    if (stack.length === 80) stack.shift()
    stack.push(makeSnapshot())
    after.length = 0
    buttons()
  }
  function restore(from, to) {
    if (!from.length) return
    to.push(makeSnapshot())
    state = from.pop()
    redraw()
  }
  q('[data-undo]').onclick = () => restore(stack, after)
  q('[data-redo]').onclick = () => restore(after, stack)
  panelKeys(box, (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      e.stopPropagation()
      if (e.shiftKey) restore(after, stack)
      else restore(stack, after)
    }
  })
  const drawAxes = hueAxis(
    q,
    doc,
    (range) => {
      Object.assign(state.settings, rangeSettings(state.zone, range))
      revise()
    },
    begin,
  )
  function axes() {
    const range = span()
    q('.hueNumbers').hidden = !range
    if (range) range.forEach((x, i) => (q('.hueNumbers [name=' + rangeKeys[i] + ']').value = x))
    drawAxes(editedAdjustment(old, command(), mode), range)
    q('#huePreset').value = state.preset
    if (recording && !layer) {
      const dynamic = q('[data-dynamic]')
      dynamic.hidden = !matchRecipe(colors, full())
      if (dynamic.hidden) q('[name=match]').checked = false
    }
    for (const b of box.querySelectorAll('[data-zone]')) {
      const zone = b.dataset.zone
      b.setAttribute('aria-pressed', zone === active())
      const values = full()
      const on = ['hue', 'saturation', 'lightness'].some((k) => values[zone + '.' + k] !== 0)
      b.classList.toggle('modified', on)
      if (zone === 'master') continue
      const angle = hueCenter(settingsRange(values, zone))
      b.style.setProperty('--chip', 'hsl(' + angle + ' 75% 55%)')
      b.title = hueNames[zone] + ' · ' + angle + '°'
    }
  }
  function revise() {
    state.preset = 'custom'
    axes()
    preview()
  }
  function selectTool(k) {
    tool = k
    for (const b of box.querySelectorAll('[data-pick]')) {
      b.setAttribute('aria-pressed', tool === b.dataset.pick)
      b.disabled = active() === 'colorization' && b.dataset.pick !== 'pick'
    }
    notice(active() === 'colorization' ? '单击图像取样着色的色相' : hints[tool])
  }
  function redraw(show = true) {
    const values = full(),
      zone = active()
    q('[name=zone]').value = state.zone
    q('[name=zone]').disabled = values.colorize
    q('[name=colorize]').checked = values.colorize
    q('.settings').innerHTML = ['hue', 'saturation', 'lightness']
      .map((key) => {
        const f = config.groups[zone].fields[key],
          name = zone + '.' + key
        return slider(f.label, name, values[name], f.min, f.max, key === 'hue' ? '°' : '')
      })
      .join('')
    buttons()
    axes()
    selectTool(values.colorize ? 'pick' : tool)
    if (show) preview()
  }
  function choose(zone) {
    const was = full().colorize
    if (was) {
      begin()
      state.settings.colorize = false
      state.preset = 'custom'
    }
    state.zone = zone
    redraw(was)
  }
  q('.hueTabs').innerHTML = ['master', ...hueZones]
    .map((k) => `<button data-zone="${k}" aria-label="${hueNames[k] || '全图'}"><i></i></button>`)
    .join('')
  q('.hueTabs').onclick = (e) => {
    const b = e.target.closest('button')
    if (b) choose(b.dataset.zone)
  }
  q('[name=zone]').onchange = (e) => choose(e.target.value)
  q('[name=colorize]').onchange = (e) => {
    begin()
    state.settings.colorize = e.target.checked
    state.preset = 'custom'
    tool = 'target'
    redraw()
  }
  const view = q('.settings')
  let field = null
  view.oninput = (e) => {
    const pair = readSetting(e.target)
    if (!pair) return
    if (field !== e.target) {
      begin()
      field = e.target
    }
    state.settings[pair[0]] = pair[1]
    revise()
  }
  view.onchange = () => {
    field = null
  }
  view.addEventListener('focusout', (e) => {
    field = null
    if (e.target.type === 'number' && (!e.target.validity.valid || !e.target.value))
      e.target.value = full()[e.target.dataset.for]
  })
  q('.hueNumbers').onchange = (e) => {
    try {
      const angles = Array.from(box.querySelectorAll('.hueNumbers input'), (v) => v.valueAsNumber)
      const patch = rangeSettings(state.zone, angles)
      begin()
      Object.assign(state.settings, patch)
      revise()
      notice(hints[tool])
    } catch (error) {
      axes()
      notice(error.message, true)
    }
  }
  function reset(key) {
    if (!presets[key]?.[1]) return
    begin()
    state = { ...start(), settings: { ...prototype, ...presets[key][1] }, preset: key }
    tool = 'target'
    redraw()
  }
  q('[data-reset]').onclick = () => reset('default')
  q('#huePreset').onchange = (e) => reset(e.target.value)
  colorIO({
    box,
    q,
    mode,
    old,
    command,
    download,
    notify: notice,
    original: () => state.raw,
    importPreset(settings, raw) {
      begin()
      state = { ...start(), settings, preset: 'custom', raw }
      redraw()
    },
  })
  for (const b of box.querySelectorAll('[data-pick]')) b.onclick = () => selectTool(b.dataset.pick)
  function adopt(list) {
    if (!list.length) return
    begin()
    state.zone = list[0].zone
    state.settings.colorize = false
    for (const entry of list) Object.assign(state.settings, rangeSettings(entry.zone, entry.range))
    state.preset = 'custom'
    tool = 'target'
    redraw()
  }
  q('[data-all]').onclick = () => adopt(colors)
  q('.hueSpots').onclick = (e) => {
    const b = e.target.closest('[data-swatch]')
    if (b) adopt([colors[+b.dataset.swatch]])
  }
  box.addEventListener('pointerdown', (e) => {
    if (e.target !== box || e.button !== 0) return
    const r = document.getElementById('picture').getBoundingClientRect()
    const x = Math.floor(((e.clientX - r.left) * doc.width) / r.width)
    const y = Math.floor(((e.clientY - r.top) * doc.height) / r.height)
    if (x < 0 || y < 0 || x >= doc.width || y >= doc.height) return
    try {
      const s = sampleHue(source, x, y, e.shiftKey ? 2 : 0)
      if (s.hue == null) {
        notice('取样为中性色，请换一个位置')
        return
      }
      begin()
      if (full().colorize) state.settings['colorization.hue'] = s.hue
      else {
        if (state.zone === 'master' || tool === 'target') state.zone = nearestRange(full(), s.hue)
        if (tool === 'target') {
          const key = state.zone + '.' + (e.ctrlKey || e.metaKey ? 'hue' : 'saturation')
          drag = { id: e.pointerId, x: e.clientX, key, value: full()[key] }
          box.setPointerCapture(e.pointerId)
        } else Object.assign(state.settings, rangeSettings(state.zone, targetRange(span(), s.hue, tool)))
      }
      if (tool !== 'target') state.preset = 'custom'
      redraw()
      notice(s.color.toUpperCase() + '　' + s.hue + '°　' + hints[tool])
      e.preventDefault()
    } catch (e) {
      notice(e.message, true)
    }
  })
  box.addEventListener('pointermove', (e) => {
    if (drag && e.target === box && e.pointerId === drag.id && box.hasPointerCapture(e.pointerId)) {
      const el = q('input[name="' + drag.key + '"]')
      el.value = limit(Math.round(drag.value + (e.clientX - drag.x) / 2), +el.min, +el.max)
      const [name, v] = readSetting(el)
      state.settings[name] = v
      revise()
    }
  })
  box.addEventListener('lostpointercapture', (e) => {
    if (e.target === box) drag = null
  })
  redraw()
  const ctrl = new AbortController()
  box.addEventListener('close', () => ctrl.abort(), { once: true })
  makeDominant(source, ctrl.signal)
    .then(({ data }) => {
      if (!box.open) return
      colors = data.colors
      q('.hueSpots').innerHTML =
        colors
          .map(
            (v, i) =>
              `<button data-swatch="${i}" title="${v.color.toUpperCase()} · ${v.hue}° · ${v.percent.toFixed(1)}%" aria-label="主色 ${v.hue}°" style="--chip:${v.color}"><i></i>${v.hue}°</button>`,
          )
          .join('') || '当前区域没有明显主色'
      q('[data-all]').disabled = !colors.length
      if (detect && !stack.length && !after.length && state.zone === 'master' && tool === 'target')
        adopt(colors)
    })
    .catch((error) => {
      if (box.open) {
        q('.hueSpots').textContent = '未能完成取色'
        notice(error.message, true)
      }
    })
}
