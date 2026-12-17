import { applyOperation, snapshot } from '../core/document.js'
import { icon } from './icons.js'

export function floating(title, body, apply, revert) {
  const box = document.createElement('dialog')
  box.className = 'liveEditor'
  box.innerHTML = `<div class="dialog-title">${title}<button data-dismiss aria-label="关闭">${icon('X')}</button></div>
    <div class="formbody">${body}<div class="warn" role="alert" hidden></div></div>
    <div class="actions"><button data-dismiss>取消</button><button data-commit class="primary">确定</button></div>`
  document.body.append(box)
  const q = (sel) => box.querySelector(sel)
  box.querySelectorAll('[data-dismiss]').forEach((b) => (b.onclick = () => box.close()))
  q('[data-commit]').onclick = () => {
    try {
      apply()
      box.close()
    } catch (e) {
      q('.warn').hidden = false
      q('.warn').textContent = e.message
      q('.warn').scrollIntoView({ block: 'nearest' })
    }
  }
  // A dragged editor may grow or become stranded beyond the new right
  // edge when Windows is snapped to a smaller monitor.
  function place(left, top) {
    const x = Math.max(0, Math.min(innerWidth - box.offsetWidth, left))
    const y = Math.max(0, Math.min(innerHeight - box.offsetHeight, top))
    box.style.inset = y + 'px auto auto ' + x + 'px'
  }
  function constrain() {
    if (!box.open || !box.style.inset) return
    const rect = box.getBoundingClientRect()
    if (rect.left < 0 || rect.top < 0 || rect.right > innerWidth || rect.bottom > innerHeight)
      place(rect.left, rect.top)
  }
  const observer = new ResizeObserver(constrain)
  observer.observe(box)
  window.addEventListener('resize', constrain)
  box.addEventListener(
    'close',
    () => {
      window.removeEventListener('resize', constrain)
      observer.disconnect()
      box.remove()
      revert()
    },
    { once: true },
  )
  box.showModal()
  const bar = q('.dialog-title')
  let offset
  bar.onpointerdown = (e) => {
    if (e.target.closest('button') || e.button !== 0) return
    const rect = box.getBoundingClientRect()
    offset = [e.clientX - rect.x, e.clientY - rect.y]
    bar.setPointerCapture(e.pointerId)
  }
  bar.onpointermove = (e) => {
    if (!offset || !bar.hasPointerCapture(e.pointerId)) return
    place(e.clientX - offset[0], e.clientY - offset[1])
  }
  bar.onlostpointercapture = () => {
    offset = null
  }
  bar.ondblclick = (e) => {
    if (!e.target.closest('button')) box.style.inset = ''
  }
  return { box, q }
}

export function livePreview(doc, q, paint, op) {
  let frame
  function draw() {
    if (!q('input')?.isConnected) return
    if (!q('[name=live]').checked) return paint()
    try {
      const temp = snapshot(doc)
      applyOperation(temp, op())
      paint(temp)
      q('.warn').hidden = true
    } catch (e) {
      q('.warn').hidden = false
      q('.warn').textContent = e.message
    }
  }
  function schedule() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(draw)
  }
  q('[name=live]').onchange = schedule
  return schedule
}
export const live = '<label><input type="checkbox" checked name="live">实时预览</label>'
export function filterEditor({ doc, id, label, key, paint, apply }) {
  const blur = key === 'blur'
  const op = () => ({ op: 'filter', id, filter: key, value: +q('#strength').value / (blur ? 1 : 100) })
  const { q } = floating(
    label,
    `<div class="row"><b>${blur ? '半径' : '强度'}</b><span class="grow"></span><output></output></div>
 <input type="range" id="strength" min="0" max="${blur ? 100 : 400}" value="${blur ? 5 : 115}">
 ${live}<div class="note">应用到当前像素图层，可在历史记录中撤销。</div>`,
    () => apply(op(), label),
    () => paint(),
  )
  const preview = livePreview(doc, q, paint, op)
  q('#strength').oninput = () => {
    q('output').textContent = q('#strength').value + (blur ? ' px' : '%')
    preview()
  }
  q('#strength').oninput()
}

// Focus may fall back to body when the last undo is consumed, when sampling
// finishes or when a panel replaces a control. Route keys only to the visible
// modal, and release the listener as soon as its editor closes.
export function panelKeys(box, handler) {
  const route = (e) => {
    if (!box.open) return
    if (box.contains(e.target)) return handler(e)
    if (e.target === document.body && Array.from(document.querySelectorAll('dialog[open]')).at(-1) === box)
      handler(e)
  }
  document.addEventListener('keydown', route)
  box.addEventListener('close', () => document.removeEventListener('keydown', route), { once: true })
}

// Some input methods send a keydown without isComposing during the
// composition. A pending candidate belongs to the input, not the dialog.
export function textConfirm(box, accept, afterComposition) {
  let composing = false
  box.addEventListener('compositionstart', () => { composing = true })
  box.addEventListener('compositionend', () => {
    composing = false
    afterComposition?.()
  })
  box.addEventListener('cancel', (e) => { if (composing) e.preventDefault() })
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
    if (composing || e.isComposing || e.keyCode === 229) return
    e.preventDefault()
    accept()
  })
  return () => composing
}

// A slider gesture is a single local undo step. This deliberately tracks
// only the panel's flat settings. Committing still creates one document edit.
export function panelChanges(box, state, draw) {
  let previousInput
  const past = [], future = []
  function change(next, active) {
    if (Object.keys(next).some((k) => next[k] !== state[k])) {
      if (!active || previousInput !== active) past.push({ ...state })
      if (past.length > 100) past.shift()
      future.length = 0
      Object.assign(state, next)
    }
    previousInput = active
    draw(active)
  }
  function restore(from, to) {
    if (!from.length) return
    previousInput = null
    const next = from.pop()
    const key = Object.keys(next).find((k) => next[k] !== state[k])
    to.push({ ...state })
    Object.assign(state, next)
    draw(null, key)
  }
  panelKeys(box, (e) => {
    if (e.isComposing || e.keyCode === 229) return
    const key = e.key.toLowerCase()
    if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
      e.preventDefault()
      e.stopPropagation()
      if (e.shiftKey || key === 'y') restore(future, past)
      else restore(past, future)
    } else if (key === 'enter' && !e.target.closest?.('button,select,textarea')) {
      e.preventDefault()
      box.querySelector('[data-commit]').click()
    }
  })
  box.addEventListener('change', () => (previousInput = null))
  box.addEventListener('focusout', () => (previousInput = null))
  return change
}
