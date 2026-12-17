import { drawColorWheel, drawCurve, controls, tools } from './raw-controls.js'
import { clamp01 } from '../core/raw-mask.js'

export function bindRawControls(root, s, api) {
  const $ = (selector) => root.querySelector(selector)
  const panel = $('#rawControls')
  const o = () => api.entry().o
  const m = () => o().masks[s.mask]
  function set(path, value, done = true) {
    const [first, ...rest] = path.split('.')
    let obj = first === 'ui' ? s : first === 'mask' ? m() : o()
    const parts = first === 'ui' || first === 'mask' ? rest : [first, ...rest]
    const key = parts.pop()
    for (const name of parts) obj = obj[name] ??= {}
    obj[key] = value
    if (path.startsWith('mask.range.')) {
      const p = m().range
      if (p[1] < p[0]) {
        p[key === '0' ? 1 : 0] = value
        reflect('mask.range.' + (key === '0' ? 1 : 0), value)
      }
    }
    if (path === 'whiteBalance') {
      delete obj.kelvin
      delete obj.multipliers
      obj.tint = obj.temperature = 0
    }
    if (path === 'ui.ratio') api.view.constrain()
    else if (first === 'ui' && !['overlay', 'fine'].includes(key)) api.view.guides()
    else api.change(path, done)
    if (path.startsWith('grade.')) drawColorWheel($('#rawWheel'), o().grade[s.zone])
  }
  function reflect(key, value) {
    panel.querySelectorAll('[data-param="' + key + '"] input').forEach((el) => (el.value = String(value)))
  }
  function draw() {
    drawCurve($('#rawCurve'), o().curves[s.channel], s.channel)
    drawColorWheel($('#rawWheel'), o().grade[s.zone])
  }
  function curve(el) {
    if (!el) return
    let index = -1
    const points = () =>
      o().curves[s.channel] ?? [
        [0, 0],
        [255, 255],
      ]
    function point(e) {
      const r = el.getBoundingClientRect()
      return [
        Math.round(255 * clamp01((e.clientX - r.left) / r.width)),
        Math.round(255 * clamp01((r.bottom - e.clientY) / r.height)),
      ]
    }
    function closest([x, y]) {
      return points().findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 9)
    }
    el.oncontextmenu = (e) => {
      e.preventDefault()
      const list = points(),
        i = closest(point(e))
      if (i < 0 || list.length <= 2) return
      list.splice(i, 1)
      o().curves[s.channel] = list
      draw()
      api.change('curve', true)
    }
    el.onpointerdown = (e) => {
      if (e.button) return
      const p = point(e),
        list = points()
      index = closest(p)
      if (index < 0) {
        index = list.findIndex((q) => q[0] === p[0])
        if (index < 0) {
          if (list.length >= 64) return api.message('单通道曲线最多 64 个控制点')
          list.push(p)
          list.sort((a, b) => a[0] - b[0])
          index = list.indexOf(p)
        }
      }
      o().curves[s.channel] = list
      el.setPointerCapture(e.pointerId)
      draw()
      api.change('curve', false)
    }
    el.onpointermove = (e) => {
      if (index < 0) return
      const list = points(),
        [x, y] = point(e)
      const min = index === 0 ? 0 : list[index - 1][0] + 1
      const max = index === list.length - 1 ? 255 : list[index + 1][0] - 1
      if (min <= max) list[index] = [Math.min(max, Math.max(min, x)), y]
      draw()
      api.change('curve', false)
    }
    el.onpointerup = el.onpointercancel = () => {
      index = -1
      api.change('curve', true)
    }
  }
  function wheel(el) {
    if (!el) return
    const update = (e, end = false) => {
      const r = el.getBoundingClientRect(),
        x = (e.clientX - r.left) / r.width - 0.5,
        y = 0.5 - (e.clientY - r.top) / r.height
      const hue = Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360)
      const saturation = Math.round(100 * clamp01(Math.hypot(x, y) * 2))
      o().grade[s.zone] = { ...o().grade[s.zone], hue, saturation }
      reflect('grade.' + s.zone + '.hue', hue)
      reflect('grade.' + s.zone + '.saturation', saturation)
      draw()
      api.change('wheel', end)
    }
    el.onpointerdown = (e) => {
      el.setPointerCapture(e.pointerId)
      update(e)
    }
    el.onpointermove = (e) => {
      if (el.hasPointerCapture(e.pointerId)) update(e)
    }
    el.onpointerup = (e) => update(e, true)
  }
  function rebuild(scroll = false) {
    const { scrollTop } = panel
    if (s.mask >= o().masks.length) s.mask = o().masks.length - 1
    if (s.mask < 0 && o().masks.length) s.mask = 0
    $('#rawTitle').textContent = tools[s.mode][1]
    panel.innerHTML = controls(o(), s, api.entry())
    for (const details of panel.querySelectorAll('details'))
      details.ontoggle = () => {
        if (details.isConnected)
          details.open ? s.sections.add(details.dataset.section) : s.sections.delete(details.dataset.section)
      }
    curve($('#rawCurve'))
    wheel($('#rawWheel'))
    draw()
    panel.scrollTop = scroll ? 0 : scrollTop
    $('#rawProfile').value = o().profile
    $('#rawDepth').value = o().depth
    $('#rawMax').value = o().maxSize || ''
    $('#rawResolution').value = o().resolution
    if ($('#rawEmbed')) $('#rawEmbed').checked = o().embedOriginal
    api.refresh()
  }
  root.addEventListener('input', (e) => {
    const el = e.target,
      row = el.closest('[data-param]')
    if (!row || el.type !== 'range') return
    reflect(row.dataset.param, el.value)
    set(row.dataset.param, Number(el.value), false)
  })
  root.addEventListener('change', (e) => {
    const el = e.target,
      key = el.dataset.choice,
      toggle = el.dataset.switch,
      row = el.closest('[data-param]')
    if (row) {
      const value = +el.value
      if (!el.value || value < +el.min || value > +el.max || !Number.isFinite(value)) {
        api.message('请输入 ' + el.min + ' 到 ' + el.max + ' 的数值')
        return rebuild()
      }
      reflect(row.dataset.param, value)
      set(row.dataset.param, value)
    } else if (key) {
      if (key === 'whiteBalance' && el.value === 'custom') return
      set(key, key === 'depth' ? Number(el.value) : el.value)
      if (key.startsWith('ui.') || key === 'whiteBalance') rebuild()
    } else if (toggle) {
      set(toggle, el.checked)
      api.refresh()
    } else if (el.id === 'rawMaskList') {
      s.mask = Number(el.value)
      s.overlay = true
      rebuild()
      api.preview()
    } else if (el.id === 'rawMaskColor') set('mask.color', el.value)
    else if (el.id === 'rawKelvin' || el.id === 'rawMax' || el.id === 'rawResolution') {
      const k = { rawKelvin: 'kelvin', rawMax: 'maxSize', rawResolution: 'resolution' }[el.id]
      if (!el.value && k !== 'resolution') {
        delete o()[k]
        api.change(k, true)
      } else if (
        !el.value ||
        +el.value < +el.min ||
        +el.value > +el.max ||
        (k === 'maxSize' && !Number.isInteger(+el.value))
      ) {
        api.message('请输入 ' + el.min + ' 到 ' + el.max + ' 的' + (k === 'maxSize' ? '整数' : '数值'))
        rebuild()
      } else set(k, +el.value)
    } else if (el.dataset.select != null) {
      api.entries[+el.dataset.select].selected = el.checked
      api.refresh()
    }
  })
  panel.ondblclick = (e) => {
    const row = e.target.closest('[data-param]')
    if (!row) return
    const value = Number(row.querySelector('input').dataset.reset)
    reflect(row.dataset.param, value)
    set(row.dataset.param, value)
  }
  return rebuild
}
