import { isParagraph } from '../core/type-fit.js'
import { typeOverset } from '../core/type-layout.js'
import { typeOptions } from '../core/text-style.js'
import { check } from '../core/surface.js'
import { options } from './ui.js'

export const fitChoices = {
  '': '手动调整',
  height: '自动框高',
  shrink: '缩小字号',
  error: '禁止溢出',
}
const handles = {
  nw: '左上角',
  n: '上边',
  ne: '右上角',
  e: '右边',
  se: '右下角',
  s: '下边',
  sw: '左下角',
  w: '左边',
}
const dim = (v) => +v.toFixed(4)
const label = (v) => +v.toFixed(2)
const limit = (v) => Math.min(16384, Math.max(1, v))
const px = (n) => n + 'px'

export function textContains(t, x, y) {
  if (!isParagraph(t)) return false
  const [a, b, c, d, tx, ty] = t.transform
  const det = a * d - b * c
  if (Math.abs(det) < 1e-8) return false
  const u = ((x - tx) * d - (y - ty) * c) / det,
    v = ((y - ty) * a - (x - tx) * b) / det
  const [l, top, r, bottom] = t.boxBounds
  return l <= u && u < r && top <= v && v < bottom
}

export function frameWarning(t, doc) {
  if (!isParagraph(t)) return ''
  const [l, top, r, bottom] = t.boxBounds
  const [a, b, c, d, tx, ty] = t.transform
  for (const x of [l, r])
    for (const y of [top, bottom]) {
      const u = a * x + c * y + tx,
        v = b * x + d * y + ty
      if (u < -0.001 || u > doc.width + 0.001 || v < -0.001 || v > doc.height + 0.001)
        return '文字框超出画布，导出时只显示画布内的部分。可移动文字框或缩小字号。'
    }
  return ''
}

function measure(r, key, dx, dy, center) {
  if (key === 'move') return { ...r, x: r.x + dx, y: r.y + dy }
  const left = key.includes('w'),
    top = key.includes('n')
  const sx = left ? -1 : key.includes('e') ? 1 : 0,
    sy = top ? -1 : key.includes('s') ? 1 : 0
  const width = limit(r.width + sx * dx * (center ? 2 : 1))
  const height = limit(r.height + sy * dy * (center ? 2 : 1))
  return {
    x: r.x + (r.width - width) * (center ? 0.5 : left ? 1 : 0),
    y: r.y + (r.height - height) * (center ? 0.5 : top ? 1 : 0),
    width,
    height,
  }
}

// The rectangle and its handles belong to this edit, not the document.
// Frame coordinates include the local offset of an imported text box.
export function frameControls(box, layer, rect, schedule) {
  const b = layer?.text?.boxBounds
  if (!rect && !b) return
  const src = b
    ? {
        x: layer.text.transform[4] + b[0],
        y: layer.text.transform[5] + b[1],
        width: b[2] - b[0],
        height: b[3] - b[1],
      }
    : { ...rect }
  box.classList.add('paragraphText')
  const controls = document.createElement('div')
  controls.className = 'frameBar'
  const numeric = (key, title, n) =>
    '<label>' +
    title +
    '<input type="number" aria-label="文字框' +
    title +
    '" data-dim="' +
    key +
    '" required min="1" max="16384" step="any" value="' +
    dim(n) +
    '"></label>'
  controls.innerHTML =
    numeric('width', '宽', src.width) +
    numeric('height', '高', src.height) +
    '<select data-fit aria-label="文字框适配">' +
    options(fitChoices, '') +
    '</select><output aria-live="polite"></output>'
  box.querySelector('.inlineBar').append(controls)
  const w = controls.querySelector('[data-dim=width]'),
    h = controls.querySelector('[data-dim=height]'),
    choice = controls.querySelector('[data-fit]'),
    info = controls.querySelector('output')
  const frame = document.createElement('div')
  frame.className = 'typeFrame'
  frame.setAttribute('role', 'group')
  frame.setAttribute('aria-label', '段落文字框')
  box.prepend(frame)
  let r = { ...src },
    shown = { ...src },
    scale = 1,
    drag
  function sync() {
    w.value = dim(r.width)
    h.value = dim(r.height)
    h.disabled = choice.value === 'height'
  }
  function update(e) {
    if (w.validity.valid) r.width = w.valueAsNumber
    if (!h.disabled && h.validity.valid) r.height = h.valueAsNumber
    h.disabled = choice.value === 'height'
    if (e.target === choice && !h.disabled) h.value = dim(r.height)
    shown = { ...r }
  }
  controls.oninput = update
  function commitResize(next, key) {
    if (choice.value === 'height' && /[ns]/.test(key)) choice.value = ''
    r = next
    shown = { ...r }
    sync()
    schedule()
  }
  for (const [key, desc] of Object.entries({ ...handles, move: '移动文字框' })) {
    const grip = document.createElement('button')
    grip.dataset.grip = key
    grip.setAttribute('aria-label', desc)
    grip.title = desc + ' · 方向键微调，Shift 每次 10 px' + (key === 'move' ? '' : '，Alt 从中心调整')
    if (key === 'move') grip.textContent = '移动'
    else {
      grip.style.cursor = key + '-resize'
      grip.style.top = key.includes('n') ? '0' : key.includes('s') ? '100%' : '50%'
      grip.style.left = key.includes('w') ? '0' : key.includes('e') ? '100%' : '50%'
    }
    frame.append(grip)
    grip.onpointerdown = (e) => {
      if (drag || e.button !== 0) return
      e.preventDefault()
      grip.setPointerCapture(e.pointerId)
      drag = {
        pid: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        original: { ...r },
        start: { ...shown },
        mode: choice.value,
        scale,
      }
    }
    grip.onpointermove = (e) => {
      if (drag?.pid !== e.pointerId) return
      const dx = Math.round((e.clientX - drag.x) / drag.scale),
        dy = Math.round((e.clientY - drag.y) / drag.scale)
      if (!drag.moved && !dx && !dy) return
      drag.moved = true
      commitResize(measure(drag.start, key, dx, dy, e.altKey), key)
    }
    grip.onpointerup = (e) => {
      if (drag?.pid !== e.pointerId) return
      drag = null
      grip.releasePointerCapture(e.pointerId)
      box.querySelector('textarea').focus({ preventScroll: true })
    }
    grip.onpointercancel = grip.onlostpointercapture = (e) => {
      if (drag?.pid !== e.pointerId) return
      choice.value = drag.mode
      r = drag.original
      shown = { ...r }
      drag = null
      sync()
      schedule()
    }
    grip.onkeydown = (e) => {
      const n = e.shiftKey ? 10 : 1
      const dx = e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0
      const dy = e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0
      if (!dx && !dy) return
      e.preventDefault()
      commitResize(measure(shown, key, dx, dy, e.altKey), key)
    }
  }
  function geometry(page, zoom) {
    scale = zoom
    const left = page.left + shown.x * zoom,
      top = page.top + shown.y * zoom,
      width = shown.width * zoom,
      height = shown.height * zoom
    Object.assign(frame.style, { left: px(left), top: px(top), width: px(width), height: px(height) })
    frame.classList.toggle('tiny', width < 34 || height < 34)
    return { left, top, width, height }
  }
  function values() {
    check(w.validity.valid && (h.disabled || h.validity.valid), '文字框宽、高应在 1 到 16384 px 之间')
    const out = {}
    if (!b) out.shape = 'box'
    if (!b || dim(src.width) !== dim(r.width)) out.boxWidth = r.width
    if (!b || dim(src.height) !== dim(r.height)) out.boxHeight = r.height
    if (r.x !== src.x) out.x = r.x - (b?.[0] ?? 0)
    if (r.y !== src.y) out.y = r.y - (b?.[1] ?? 0)
    if (choice.value) out.fitBox = choice.value
    return out
  }
  function preview(l) {
    const t = l?.text
    const overflow = !!l && typeOverset(l)
    frame.classList.toggle('overset', !!overflow)
    info.classList.toggle('overset', !!overflow)
    shown = { ...r }
    if (t?.boxBounds) shown.height = t.boxBounds[3] - t.boxBounds[1]
    if (h.disabled) h.value = dim(shown.height)
    info.value = overflow
      ? '文字溢出'
      : choice.value === 'shrink' && t
        ? label(typeOptions(t).size) + ' px'
        : label(shown.width) + ' × ' + label(shown.height)
    info.title = overflow ? '增大文字框，或使用自动框高、缩小字号' : info.value
  }
  sync()
  preview(layer)
  return { geometry, values, preview }
}
