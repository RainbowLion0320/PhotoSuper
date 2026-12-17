import { linkedCanvas } from './linked-canvas.js'
import { escape } from './ui.js'
import { displayCanvas } from '../core/color-view.js'

export const pairEditor = `<div class="photoPairs" hidden>
  <div class="photoPair">
    <select data-pair="a" aria-label="左图"></select><select data-pair="b" aria-label="右图"></select>
    <div><canvas data-points="a" tabindex="0" aria-label="在左图标记对应点"></canvas></div>
    <div><canvas data-points="b" tabindex="0" aria-label="在右图标记对应点"></canvas></div>
  </div>
  <div class="pairStatus"><span></span><button type="button" data-undo-point>撤销点</button><button type="button" data-clear-pair>清空本对</button></div>
  <div class="note" data-pair-note>在左右两图依次点击同一处。拖动可微调，按住空格平移，按住 Alt 点击删除。</div>
</div>`
const key = (a, b) => Math.min(a, b) + '/' + Math.max(a, b)
const swap = (p) => [p[2], p[3], p[0], p[1]]
const snap = (value, max) => Math.max(0, Math.min(max, Math.round(value * 100) / 100))
const valid = (x, y, frame) => x >= 0 && y >= 0 && x <= frame.width && y <= frame.height

export function pointEditor(root, doc, change) {
  const $ = (s) => root.querySelector(s)
  const panes = ['a', 'b'].map((tag, i) => ({
    i,
    menu: $('[data-pair=' + tag + ']'),
    canvas: $('[data-points=' + tag + ']'),
  }))
  const pairs = new Map()
  const status = $('.pairStatus span'),
    undo = $('[data-undo-point]'),
    clear = $('[data-clear-pair]')
  let picked = [],
    pair,
    waiting,
    drag,
    alignment,
    detected = []
  const redraw = () => panes.forEach((v) => v.view?.draw())
  function sync() {
    const n = pair?.points.length || 0
    status.textContent = waiting
      ? '请在' + (waiting.side ? '左' : '右') + '图选择同一点'
      : n
        ? '手动设定 ' + n + ' 对'
        : detected.length
          ? '自动匹配示例 · ' + detected.length + ' 对'
          : '添加第一对点'
    undo.disabled = !waiting && !n
    clear.disabled = !n && !waiting
    redraw()
  }
  function outline(ctx, x, y, name, zoom, color) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(1 / zoom, 1 / zoom)
    ctx.beginPath()
    ctx.arc(0, 0, 7, 0, Math.PI * 2)
    ctx.moveTo(-10, 0)
    ctx.lineTo(10, 0)
    ctx.moveTo(0, -10)
    ctx.lineTo(0, 10)
    ctx.strokeStyle = '#000b'
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.strokeStyle = color
    ctx.lineWidth = 1.4
    ctx.stroke()
    ctx.font = 'bold 12px system-ui'
    ctx.fillStyle = color
    ctx.strokeStyle = '#000c'
    ctx.lineWidth = 3
    ctx.strokeText(name, 8, -7)
    ctx.fillText(name, 8, -7)
    ctx.restore()
  }
  function open() {
    for (const pane of panes) {
      pane.view?.close()
      pane.view = null
    }
    waiting = drag = pair = undefined
    detected = []
    if (picked.length < 2 || root.hidden) return
    const [id, reference] = panes.map((p) => +p.menu.value)
    const tag = key(id, reference)
    pair = pairs.get(tag) || { id, reference, points: [] }
    if (pair.id !== id) pair = { id, reference, points: pair.points.map(swap) }
    pairs.set(tag, pair)
    function detect() {
      const edge = alignment?.pairs.find((p) => key(p.a, p.b) === tag && p.method !== 'control')
      detected = edge ? (edge.a === id ? edge.samples : edge.samples.map(swap)) : []
    }
    detect()
    for (const pane of panes) {
      const index = pane.i,
        offset = 2 * index
      const l = picked.find((l) => l.id === +pane.menu.value)
      const frame = displayCanvas(doc, l.canvas)
      pane.view = linkedCanvas([pane.canvas], frame, {
        draw(ctx, _, { zoom }) {
          ctx.drawImage(frame, 0, 0)
          const manual = !!pair.points.length
          const points = manual ? pair.points : waiting ? [] : detected
          for (const [i, p] of points.entries())
            outline(ctx, p[offset], p[offset + 1], String(i + 1), zoom, manual ? '#fdda88' : '#66fff0')
          if (waiting?.side === index) outline(ctx, waiting.x, waiting.y, '+', zoom, '#c1e2ff')
        },
        start(_, e, x, y) {
          if (!valid(x, y, frame)) return
          const zoom = pane.view.zoom()
          const distance = (p) => Math.hypot(p[offset] - x, p[offset + 1] - y) * zoom
          const nearest = pair.points.reduce(
            (k, p, i) => (distance(p) < (k < 0 ? 10 : distance(pair.points[k])) ? i : k),
            -1,
          )
          if (nearest >= 0 && !waiting) {
            if (e.altKey) {
              pair.points.splice(nearest, 1)
              change()
              sync()
              return true
            }
            drag = { point: pair.points[nearest], prev: pair.points[nearest].slice() }
          } else if (!e.altKey) drag = { x, y }
          return true
        },
        move(_, e, x, y) {
          if (!drag) return
          if (drag.point) {
            drag.point[offset] = snap(x, frame.width)
            drag.point[offset + 1] = snap(y, frame.height)
          } else {
            drag.x = x
            drag.y = y
          }
        },
        finish(_, e, x, y, cancel) {
          if (!drag) return
          const move = drag
          drag = undefined
          if (move.point) {
            if (cancel) move.point.splice(0, 4, ...move.prev)
            else change()
          } else if (!cancel && valid(x, y, frame)) {
            const point = { side: index, x: snap(x, frame.width), y: snap(y, frame.height) }
            if (!waiting || waiting.side === index) waiting = point
            else if (pair.points.length < 200) {
              const p = [waiting.x, waiting.y, point.x, point.y]
              pair.points.push(index ? p : swap(p))
              waiting = null
            }
            change()
          }
          sync()
        },
      })
    }
    sync()
  }
  for (const pane of panes)
    pane.menu.onchange = () => {
      const other = panes[1 - pane.i].menu
      if (other.value === pane.menu.value)
        other.value = String(picked.find((l) => l.id !== +pane.menu.value).id)
      open()
    }
  undo.onclick = () => {
    if (waiting) waiting = null
    else pair.points.pop()
    change()
    sync()
  }
  clear.onclick = () => {
    waiting = null
    pair.points = []
    change()
    sync()
  }
  return {
    set(layers) {
      picked = layers
      const html = layers.map((l) => `<option value="${l.id}">${escape(l.name)}</option>`).join('')
      const current = panes.map((p) => +p.menu.value)
      for (const p of panes) {
        p.menu.innerHTML = html
        p.menu.value = String(layers.find((l) => current[p.i] === l.id)?.id ?? layers[p.i]?.id)
      }
      if (layers.length >= 2 && panes[0].menu.value === panes[1].menu.value)
        panes[1].menu.value = String(layers.find((l) => l.id !== +panes[0].menu.value).id)
      open()
    },
    active() {
      return !!waiting
    },
    fit() {
      for (const p of panes) p.view?.focus()
    },
    actual() {
      for (const p of panes) p.view?.scale(1)
    },
    show(active, plan) {
      root.hidden = !active
      alignment = plan
      open()
    },
    values() {
      const ids = new Set(picked.map((l) => l.id))
      return Array.from(pairs.values())
        .filter((p) => p.points.length && ids.has(p.id) && ids.has(p.reference))
        .map((p) => ({ ...p, points: p.points.map((row) => row.slice()) }))
    },
    close() {
      for (const p of panes) p.view?.close()
    },
  }
}
