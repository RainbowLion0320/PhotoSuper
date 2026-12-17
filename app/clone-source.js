import { cloneMatrix, retouchCanvas } from '../core/retouch-source.js'
import { locate } from '../core/document.js'
import { surface, check, number } from '../core/surface.js'
import { btn, options, escape, field, toast } from './ui.js'
import { icon } from './icons.js'
import { floating } from './adjust.js'
import { slider, toggle, readSetting } from './styles-panel.js'

const fresh = () => ({
  scaleX: 1,
  scaleY: 1,
  angle: 0,
  flipX: false,
  flipY: false,
  overlay: true,
  clipped: true,
  opacity: 0.55,
  aligned: true,
  difference: false,
})
export function cloneSources({ tab, active, viewport, paper, tool, context }) {
  let index = 0,
    slots = Array.from({ length: 5 }, fresh),
    cache
  const marker = document.createElement('div'),
    overlay = document.createElement('canvas')
  marker.id = 'cloneOrigin'
  marker.innerHTML = icon('Crosshair', 21)
  overlay.id = 'clonePreview'
  overlay.hidden = marker.hidden = true
  viewport.append(overlay, marker)
  const hide = () => {
    overlay.hidden = marker.hidden = true
  }
  viewport.addEventListener('pointerleave', hide)
  function forget(t) {
    slots = slots.map((s) => (s.tab === t ? fresh() : s))
    cache = null
  }
  function source(s, x, y) {
    if (!s.anchor || !s.aligned) return [s.x, s.y]
    const [a, b, c, d, u, v] = cloneMatrix({ ...s, source: [s.x, s.y], points: [s.anchor] })
    return [a * x + c * y + u, b * x + d * y + v]
  }
  function sampled(s, opts) {
    const t = s.tab
    const ref = locate(t.doc, s.id).l
    if (
      cache &&
      cache.doc === t.doc &&
      cache.id === s.id &&
      cache.mode === opts.sample &&
      cache.ignore === opts.ignoreAdjustments
    )
      return cache.layer
    const layer = retouchCanvas(t.doc, ref, opts)
    check(layer.canvas, '取样图层为空，请改为当前和下方图层取样')
    cache = { doc: t.doc, id: s.id, mode: opts.sample, ignore: opts.ignoreAdjustments, layer }
    return layer
  }
  function pick(x, y) {
    const current = slots[index]
    Object.assign(current, { tab: tab(), x, y, id: active().id, anchor: null })
    cache = null
    toast('仿制源 ' + (index + 1) + ' · ' + active().name + '  (' + x + ', ' + y + ')')
    context()
  }
  function bar() {
    const s = slots[index]
    return (
      `<select id="cloneSlot" title="按住 Option 或 Alt 点选仿制源" aria-label="仿制源">${options(Object.fromEntries(slots.map((v, i) => [i, i + 1 + ' · ' + (v.tab ? (v.tab === tab() ? v.x + ', ' + v.y : v.tab.name) : '未取样')])), String(index))}</select>` +
      btn('brush:source', 'Stamp', '仿制源面板', '仿制源…') +
      toggle('对齐', 'cloneAligned', s.aligned)
    )
  }
  function bind(root) {
    root.querySelector('#cloneSlot').onchange = (e) => {
      index = +e.target.value
      context()
    }
    root.querySelector('[name=cloneAligned]').onchange = (e) => {
      slots[index].aligned = e.target.checked
      slots[index].anchor = null
    }
  }
  function details() {
    let n = index
    const rows = slots.map((row) => ({ ...row }))
    const { box, q } = floating(
      '仿制源',
      '<div class="cloneSlots"></div><section id="cloneProps"></section>',
      () => {
        slots = rows
        index = n
        context()
      },
      () => {},
    )
    box.classList.add('propertyPanel', 'clonePanel')
    function render() {
      const s = rows[n],
        title = s.tab ? s.tab.name + ' · ' + s.x + ', ' + s.y : '未取样 · 按住 Option 或 Alt 单击画面'
      q('.cloneSlots').innerHTML = rows
        .map(
          (v, i) =>
            `<button data-slot="${i}" aria-pressed="${n === i}" title="${escape(v.tab?.name || '未取样')}">${icon('Stamp', 15)}${i + 1}${v.tab ? ' •' : ''}</button>`,
        )
        .join('')
      q('#cloneProps').innerHTML = `<div class="cloneTitle">${escape(title)}</div>
   ${s.tab ? '<div class="clonePair">' + field('源 X', 'x', s.x, 'number', 'min="-100000" max="100000"') + field('源 Y', 'y', s.y, 'number', 'min="-100000" max="100000"') + '</div>' : ''}
   ${slider('宽度', 'scaleX', s.scaleX, 1, 1000, '%', 1, 100)}
   ${slider('高度', 'scaleY', s.scaleY, 1, 1000, '%', 1, 100)}
   ${slider('角度', 'angle', s.angle, -180, 180, '°')}
   <div class="inkChecks">${toggle('水平翻转', 'flipX', s.flipX) + toggle('垂直翻转', 'flipY', s.flipY) + toggle('对齐', 'aligned', s.aligned)}</div>
   <div class="inkChecks">${toggle('显示叠加', 'overlay', s.overlay) + toggle('剪贴', 'clipped', s.clipped) + toggle('差值', 'difference', s.difference)}</div>
   ${slider('不透明度', 'opacity', s.opacity, 0, 100, '%', 1, 100)}
   <div class="row"><button data-resetclone>重设变换</button><button data-forgetclone>清除此来源</button></div>
   <p class="note">取样在同一文档内跟随来源图层。可从其他打开的文档取样，关闭来源文档后释放。</p>`
    }
    render()
    q('.cloneSlots').onclick = (e) => {
      const b = e.target.closest('button')
      if (b) {
        n = +b.dataset.slot
        render()
      }
    }
    q('#cloneProps').oninput = (e) => {
      const val = readSetting(e.target)
      if (!val) return
      const [k, v] = val
      if (k === 'x' || k === 'y') {
        if (!e.target.value || !e.target.validity.valid) return
        rows[n][k] = number(+v)
      } else rows[n][k] = v
      if (!['opacity', 'overlay', 'clipped', 'difference'].includes(k)) rows[n].anchor = null
    }
    q('#cloneProps').onclick = (e) => {
      const s = rows[n]
      if (e.target.hasAttribute('data-resetclone')) rows[n] = { ...s, ...fresh(), anchor: null }
      else if (e.target.hasAttribute('data-forgetclone')) rows[n] = fresh()
      else return
      render()
    }
  }
  function operation(a, opts) {
    const s = slots[index]
    check(s.tab, '请先按住 Option 或 Alt 单击画面选择仿制源')
    const [x, y] = a.points[0],
      pos = source(s, x, y)
    const { scaleX, scaleY, angle, flipX, flipY } = s
    const ref = { scaleX, scaleY, angle, flipX, flipY, source: pos }
    // Capture a separate source when using a different layer or document.
    // Freeze it for the gesture. Same-target strokes read their own pre-edit state.
    if (s.tab !== tab() || s.id !== active().id) {
      const { canvas, left = 0, top = 0 } = sampled(s, opts)
      ref.sourceCanvas = canvas
      ref.source = [pos[0] - left, pos[1] - top]
    }
    a.cloneAnchor = { s, x, y }
    return ref
  }
  function complete(a) {
    if (a.cloneAnchor) {
      const { s, x, y } = a.cloneAnchor
      if (!s.anchor && s.aligned) s.anchor = [x, y]
    }
    hide()
  }
  function cursor(e, size, opts) {
    const s = slots[index]
    if (!s.tab || e.altKey || !['clone', 'heal'].includes(tool())) return hide()
    const t = tab(),
      z = t.zoom,
      r = paper.getBoundingClientRect(),
      base = viewport.getBoundingClientRect()
    const x = (e.clientX - r.left) / z,
      y = (e.clientY - r.top) / z
    const [u, v] = source(s, x, y)
    marker.hidden = s.tab !== t
    Object.assign(marker.style, {
      left: r.left - base.left + u * z + 'px',
      top: r.top - base.top + v * z + 'px',
    })
    overlay.hidden = !s.overlay || s.opacity <= 0 || e.buttons !== 0
    if (overlay.hidden) return
    let src
    try {
      src = sampled(s, opts)
    } catch {
      return hide()
    }
    const diameter = Math.max(2, size * z)
    const display = s.clipped ? diameter : Math.min(1200, Math.max(430, diameter * 2.5))
    const n = Math.min(1024, Math.ceil(display))
    if (overlay.width !== n) overlay.width = overlay.height = n
    Object.assign(overlay.style, {
      left: e.clientX - base.left + 'px',
      top: e.clientY - base.top + 'px',
      width: display + 'px',
      height: display + 'px',
      borderRadius: s.clipped ? '50%' : '0',
      opacity: s.opacity,
      mixBlendMode: s.difference ? 'difference' : 'normal',
    })
    const ctx = overlay.getContext('2d')
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, n, n)
    ctx.translate(n / 2, n / 2)
    ctx.rotate((s.angle * Math.PI) / 180)
    ctx.scale(
      ((s.scaleX * z * n) / display) * (s.flipX ? -1 : 1),
      ((s.scaleY * z * n) / display) * (s.flipY ? -1 : 1),
    )
    ctx.drawImage(src.canvas, (src.left || 0) - u, (src.top || 0) - v)
  }
  return { bar, bind, details, pick, operation, complete, cursor, hide, forget }
}
