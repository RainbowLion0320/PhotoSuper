import { contourFunction, contourPresets, validateContour } from '../core/style-contour.js'
import { floating } from './adjust.js'
import { options, escape } from './ui.js'

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(v)))
export function drawContour(canvas, c, active = -1) {
  const ctx = canvas.getContext('2d'),
    n = canvas.width
  const pad = active < 0 ? 0 : 14,
    w = n - 2 * pad
  ctx.clearRect(0, 0, n, n)
  ctx.save()
  ctx.translate(pad, pad)
  ctx.lineWidth = 1
  ctx.strokeStyle = '#404449'
  for (let i = 0; i <= 8; i++) {
    const x = Math.round((i * w) / 8) + 0.5
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, w)
    ctx.moveTo(0, x)
    ctx.lineTo(w, x)
    ctx.stroke()
  }
  const map = contourFunction(c)
  ctx.beginPath()
  for (let x = 0; x <= w; x++) {
    const y = (1 - map(x / w)) * w
    if (x) ctx.lineTo(x, y)
    else ctx.moveTo(x, y)
  }
  ctx.strokeStyle = '#bbf7d9'
  ctx.lineWidth = active < 0 ? 3 : 3.5
  ctx.stroke()
  ctx.lineTo(w, w)
  ctx.lineTo(0, w)
  ctx.fillStyle = '#84f3c127'
  ctx.fill()
  if (active >= 0)
    c.curve.forEach(({ x, y, curved }, i) => {
      const u = (x * w) / 255,
        v = (1 - y / 255) * w
      ctx.beginPath()
      if (curved === false) ctx.rect(u - 7, v - 7, 14, 14)
      else ctx.arc(u, v, 8, 0, Math.PI * 2)
      ctx.fillStyle = i === active ? '#ffd197' : '#171b1c'
      ctx.strokeStyle = i === active ? '#ffd197' : '#adf4d4'
      ctx.fill()
      ctx.stroke()
    })
  ctx.restore()
}
export function editContour({ title, current, preview, commit, cancel }) {
  let c = structuredClone(current?.curve?.length >= 2 ? current : contourPresets['直线'])
  let active = Math.floor((c.curve.length - 1) / 2)
  const presets = Object.fromEntries(Object.keys(contourPresets).map((k) => [k, k]))
  const { box, q } = floating(
    title,
    `<div class="fxCurveTop"><select name="preset" aria-label="等高线预设">${options({ '': '自定', ...presets }, c.name)}</select><input name="curveName" aria-label="名称" maxlength="255" value="${escape(c.name || '自定')}"></div>
 <canvas width="512" height="512" data-contour-graph tabindex="0" aria-label="等高线控制点"></canvas>
 <div class="fxCoordinates"><label>输入<input type="number" min="0" max="255" name="x"></label><label>输出<input type="number" min="0" max="255" name="y"></label>
 <label><input type="checkbox" name="corner">角点</label><button data-erase>删除</button></div>
 <small>单击添加，拖动调整，双击切换角点。方向键微调，Tab 切换到数值输入。</small>`,
    () => {
      const name = q('[name=curveName]').value.trim() || '自定'
      commit(validateContour({ ...c, name }))
    },
    cancel,
  )
  box.classList.add('fxCurve')
  const canvas = q('canvas')
  const x = q('[name=x]'),
    y = q('[name=y]'),
    corner = q('[name=corner]'),
    drop = q('[data-erase]')
  function refresh(change = false) {
    const p = c.curve[active]
    x.value = p.x
    y.value = p.y
    drop.disabled = x.disabled = !active || active === c.curve.length - 1
    corner.checked = p.curved === false
    if (change) {
      // Samples are cached by immutable point list, so an interactive
      // edit publishes a new list as well as new numeric coordinates.
      c = { ...c, curve: c.curve.map((p) => ({ ...p })) }
      if (q('[name=preset]').value) q('[name=curveName]').value = '自定'
      q('[name=preset]').value = ''
    }
    drawContour(canvas, c, active)
    preview(c)
  }
  const position = (e) => {
    const b = canvas.getBoundingClientRect()
    return {
      x: ((((e.clientX - b.left) * 512) / b.width - 14) * 255) / 484,
      y: 255 - ((((e.clientY - b.top) * 512) / b.height - 14) * 255) / 484,
    }
  }
  function move(u, v) {
    const p = c.curve[active]
    const a = c.curve[active - 1],
      b = c.curve[active + 1]
    if (a && b && b.x - a.x >= 2) p.x = clamp(u, Math.floor(a.x) + 1, Math.ceil(b.x) - 1)
    p.y = clamp(v, 0, 255)
    refresh(true)
  }
  function remove() {
    if (drop.disabled) return
    c.curve.splice(active, 1)
    active--
    refresh(true)
  }
  function turn() {
    c.curve[active].curved = c.curve[active].curved === false
    refresh(true)
  }
  q('[name=preset]').onchange = (e) => {
    if (!e.target.value) return
    c = structuredClone(contourPresets[e.target.value])
    q('[name=curveName]').value = c.name
    active = Math.floor((c.curve.length - 1) / 2)
    refresh()
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return
    const { x, y } = position(e)
    let i = c.curve.findIndex((p) => Math.hypot(p.x - x, p.y - y) < 9)
    if (i < 0) i = c.curve.findIndex((p) => Math.abs(p.x - Math.round(x)) < 1)
    if (i < 0) {
      if (c.curve.length >= 256) return
      const u = clamp(x, 1, 254)
      i = c.curve.findIndex((p) => p.x >= u)
      if (i < 1) return
      if (c.curve[i].x !== u) c.curve.splice(i, 0, { x: u, y: clamp(y, 0, 255), curved: true })
      active = i
      refresh(true)
    } else {
      active = i
      refresh()
    }
    canvas.setPointerCapture(e.pointerId)
  }
  canvas.onpointermove = (e) => {
    if (!canvas.hasPointerCapture(e.pointerId)) return
    const p = position(e)
    move(p.x, p.y)
  }
  canvas.ondblclick = turn
  canvas.onkeydown = (e) => {
    const step = e.shiftKey ? 10 : 1,
      p = c.curve[active]
    if (e.key === 'Delete' || e.key === 'Backspace') remove()
    else if (e.key === 'Home' || e.key === 'End') {
      active = e.key === 'Home' ? 0 : c.curve.length - 1
      refresh()
    } else if (e.key === 'ArrowLeft') move(p.x - step, p.y)
    else if (e.key === 'ArrowRight') move(p.x + step, p.y)
    else if (e.key === 'ArrowUp') move(p.x, p.y + step)
    else if (e.key === 'ArrowDown') move(p.x, p.y - step)
    else if (e.key === ' ') turn()
    else return
    e.preventDefault()
  }
  drop.onclick = remove
  corner.onchange = turn
  x.onchange = y.onchange = () => move(+x.value, +y.value)
  refresh()
}
