import { icon } from './icons.js'
import { chartColors, plotHistogram } from '../core/histogram-plot.js'
import { mapFromPoints, smoothMap } from '../core/curve-edit.js'

const tool = (type, title, ico) =>
  `<button data-kind="${type}" title="${title}" aria-label="${title}">${icon(ico, 15)}</button>`
export const curveBody = `<div class="toneLine curveTool">
  ${tool('points', '用控制点编辑曲线', 'Crosshair')}${tool('pencil', '铅笔绘制曲线', 'Pencil')}
  <button data-smooth hidden>平滑</button><button data-remove aria-label="删除控制点" title="删除选中点">${icon('Trash2', 14)}</button>
  <span class="grow"></span><label><input type="checkbox" name="overlay" checked>叠加</label>
  <button data-grid title="切换网格密度" aria-label="切换网格密度">${icon('Grid2x2', 14)}</button></div>
  <div class="tonePlot"><div class="toneRamp"></div><canvas id="curve" width="640" height="640" tabindex="0" aria-label="曲线图，方向键微调，删除键删除控制点"></canvas><div class="toneRamp"></div></div>
  <div class="toneLine toneXY"><label>输入 <input type="number" min=0 max=255 name="curveX"></label>
  <label>输出 <input type="number" min=0 max=255 name="curveY"></label><output></output></div>`

const limit = (n, lo = 0, hi = 255) => Math.min(hi, Math.max(lo, Math.round(n)))
function polyline(g, values, color, width) {
  g.lineWidth = width
  g.strokeStyle = color
  g.beginPath()
  for (let i = 0; i < values.length; i++) g.lineTo(i, 255 - values[i])
  g.stroke()
}
function line(g, x, y, endX, endY) {
  g.beginPath()
  g.moveTo(x, y)
  g.lineTo(endX, endY)
  g.stroke()
}
const lut = (p, pencil) => (pencil ? p : mapFromPoints(p))
function freehand(row, from, to) {
  const [left, right] = from[0] <= to[0] ? [from, to] : [to, from]
  const delta = right[0] - left[0]
  if (!delta) row[to[0]] = to[1]
  else
    for (let i = left[0]; i <= right[0]; i++)
      row[i] = limit(left[1] + ((right[1] - left[1]) * (i - left[0])) / delta)
}
export function curveGraph(h) {
  const { q } = h
  const c = q('#curve'),
    g = c.getContext('2d'),
    xi = q('[name=curveX]'),
    yi = q('[name=curveY]')
  const pad = 7,
    size = 255 + 2 * pad
  const scale = c.width / size
  const pos = (e) => {
    const r = c.getBoundingClientRect()
    return [
      limit(((e.clientX - r.x) * size) / r.width - pad),
      255 - limit(((e.clientY - r.y) * size) / r.height - pad),
    ]
  }
  let selected = 0,
    dense = false,
    held = false,
    last,
    anchor,
    track,
    hover
  function active() {
    const row = h.row()
    if (h.pencil()) return [selected, row[selected]]
    return row[selected] || row[0]
  }
  function draw() {
    const key = h.key(),
      pencil = h.pencil(),
      row = h.row()
    const table = lut(row, pencil)
    const info = h.data()
    if (selected >= row.length) selected = 0
    const [x, y] = active()
    if (document.activeElement !== xi) xi.value = x
    if (document.activeElement !== yi) yi.value = y
    q('[data-smooth]').hidden = !pencil
    q('[data-remove]').hidden = pencil
    q('[data-remove]').disabled = row.length < 3
    for (const k of ['points', 'pencil'])
      q('[data-kind=' + k + ']').setAttribute('aria-pressed', pencil === (k === 'pencil'))
    const color = chartColors[key] || '#8ce9c9'
    g.setTransform(scale, 0, 0, scale, pad * scale, pad * scale)
    g.clearRect(-pad, -pad, size, size)
    if (info?.table[key]) plotHistogram(g, 255, 255, [info.table[key]], { base: '#777f88', opacity: 0.32 })
    g.strokeStyle = '#ffffff26'
    g.lineWidth = 0.68
    const divisions = dense ? 10 : 4
    for (let i = 0; i <= divisions; i++) {
      const n = (i * 255) / divisions
      line(g, 0, n, 255, n)
      line(g, n, 0, n, 255)
    }
    g.strokeStyle = '#ffffff50'
    line(g, 0, 255, 255, 0)
    if (q('[name=overlay]').checked) {
      g.globalAlpha = 0.68
      for (const other of h.keys) {
        if (other === key) continue
        const values = lut(h.row(other), pencil)
        if (values.some((v, i) => v !== i)) polyline(g, values, chartColors[other] || '#dedee8', 1)
      }
      g.globalAlpha = 1
    }
    g.strokeStyle = color
    g.globalAlpha = 0.57
    g.setLineDash([3, 3])
    g.lineWidth = 0.7
    line(g, x, 255, x, 255 - y)
    line(g, 0, 255 - y, x, 255 - y)
    g.globalAlpha = 1
    g.setLineDash([])
    polyline(g, table, color, 1.45)
    const point = (a, b, on) => {
      g.beginPath()
      g.arc(a, 255 - b, on ? 4 : 3.25, 0, Math.PI * 2)
      g.fillStyle = on ? '#fff' : '#1b1e24'
      g.fill()
      g.strokeStyle = on ? '#161719' : color
      g.lineWidth = 1.4
      g.stroke()
    }
    if (pencil) point(x, y, true)
    else row.forEach(([a, b], i) => point(a, b, i === selected))
    if (hover != null) {
      g.lineWidth = 1
      g.strokeStyle = '#eee'
      g.beginPath()
      g.arc(hover, 255 - table[hover], 4, 0, Math.PI * 2)
      g.stroke()
    }
    output()
  }
  function output() {
    const [x, y] = active()
    q('.toneXY output').textContent =
      hover == null
        ? h.pencil()
          ? '铅笔 · 256 级'
          : selected + 1 + ' / ' + h.row().length + ' 点'
        : hover + ' → ' + lut(h.row(), h.pencil())[hover]
    c.setAttribute('aria-valuetext', '输入 ' + x + '，输出 ' + y)
  }
  function setPoint(x, y) {
    const row = h.row()
    if (h.pencil()) {
      selected = limit(x)
      row[selected] = limit(y)
    } else {
      const min = (row[selected - 1]?.[0] ?? -1) + 1,
        max = (row[selected + 1]?.[0] ?? 256) - 1
      row[selected] = [limit(x, min, max), limit(y)]
    }
    h.put(row)
  }
  function add(x, y) {
    const row = h.row()
    const same = row.findIndex((p) => p[0] === x)
    if (same !== -1) {
      selected = same
      setPoint(x, y)
      return true
    }
    if (row.length >= 19) {
      h.note('最多 19 个控制点。可删除一个点，或切换到铅笔。')
      return false
    }
    row.push([x, y])
    row.sort((a, b) => a[0] - b[0])
    selected = row.findIndex((p) => p[0] === x)
    h.put(row)
    return true
  }
  function remove() {
    const row = h.row()
    if (h.pencil() || row.length <= 2) return
    h.remember()
    row.splice(selected, 1)
    selected = Math.min(selected, row.length - 1)
    h.put(row)
  }
  function near([x, y]) {
    let best = 9,
      index = -1
    h.row().forEach(([i, j], k) => {
      const d = Math.hypot(x - i, y - j)
      if (d < best) {
        best = d
        index = k
      }
    })
    return index
  }
  function stroke(p, straight = false) {
    const row = h.row()
    freehand(row, straight && anchor ? anchor : last || p, p)
    selected = p[0]
    last = p
    h.put(row)
  }
  c.onpointerdown = (e) => {
    if (e.button !== 0) return
    c.focus({ preventScroll: true })
    hover = null
    h.remember()
    const p = pos(e)
    if (h.pencil()) {
      last = null
      stroke(p, e.shiftKey)
    } else {
      const i = near(p)
      if (i < 0) {
        if (!add(...p)) return
      } else {
        selected = i
        draw()
      }
      if (e.altKey || e.metaKey || e.ctrlKey) {
        remove()
        return
      }
    }
    held = true
    c.setPointerCapture(e.pointerId)
  }
  c.onpointermove = (e) => {
    const p = pos(e)
    if (!held) {
      hover = p[0]
      draw()
      return
    }
    if (h.pencil()) {
      const events = e.getCoalescedEvents?.() || []
      if (!events.length) return stroke(p)
      const row = h.row()
      for (const event of events) {
        const now = pos(event)
        freehand(row, last, now)
        selected = now[0]
        last = now
      }
      h.put(row)
    } else setPoint(...p)
  }
  c.onlostpointercapture = () => {
    held = false
    anchor = last
    last = null
  }
  c.onpointerleave = () => {
    hover = null
    draw()
  }
  c.ondblclick = (e) => {
    if (!h.pencil() && near(pos(e)) >= 0) remove()
  }
  c.onkeydown = (e) => {
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      remove()
      return
    }
    const [dx, dy] =
      { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowDown: [0, -1], ArrowUp: [0, 1] }[e.key] || []
    if (dx == null) return
    e.preventDefault()
    hover = null
    const [x, y] = active(),
      step = e.shiftKey ? 10 : 1
    if (h.pencil() && dx) {
      selected = limit(x + dx * step)
      draw()
      return
    }
    h.remember()
    setPoint(x + dx * step, y + dy * step)
  }
  for (const el of [xi, yi]) {
    el.onfocus = () => h.remember()
    el.oninput = () => {
      if (el.value === '' || !el.validity.valid) return
      if (el === xi && h.pencil()) {
        selected = +xi.value
        draw()
        return
      }
      setPoint(+xi.value, +yi.value)
    }
    el.onblur = () => {
      const [x, y] = active()
      xi.value = x
      yi.value = y
    }
    el.onkeydown = (e) => {
      if (e.key === 'Enter') el.blur()
    }
  }
  q('[data-remove]').onclick = remove
  q('[data-smooth]').onclick = () => {
    h.remember()
    h.put(smoothMap(h.row(), 4))
  }
  q('[data-grid]').onclick = () => {
    dense = !dense
    draw()
  }
  q('[name=overlay]').onchange = draw
  function reset() {
    selected = 0
    last = anchor = hover = track = null
    held = false
  }
  function sample(x, screenY) {
    const y = lut(h.row(), h.pencil())[x]
    hover = x
    track = { y, screenY }
    if (h.pencil()) {
      selected = x
      draw()
    } else if (!add(x, y)) track = null
  }
  function pull(y) {
    if (track) setPoint(active()[0], track.y + track.screenY - y)
  }
  return { draw, reset, sample, pull }
}
