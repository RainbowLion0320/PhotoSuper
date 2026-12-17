import { $, field, choose, showDialog, toast, warn } from './ui.js'
import { boardLayers, guideIds } from '../core/artboard-guides.js'
import { boardRegion } from '../core/artboards.js'
import { flatten, locate } from '../core/document.js'
import { expandedLinks } from '../core/layer-options.js'
import { layerBounds, pixelsIn } from '../core/geometry-plan.js'
import { check } from '../core/surface.js'

function scopes(d) {
  const map = new Map()
  for (const l of boardLayers(d)) for (const i of guideIds(l)) map.set(i, l.artboard.rect)
  return map
}
function over(r, x, y) {
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
}
const names = { horizontal: '水平', vertical: '垂直' }
const box = (label, key, n, max = 16384) =>
  field(label, key, n, 'number', 'min="0" max="' + max + '" step="any"')
const q = (n) => Math.round(n * 32) / 32
const three = (a, b) => [a, (a + b) / 2, b]
export function guideTools({ tab, tool, apply, viewport, paper }) {
  const canvas = $('#guideOverlay'),
    tag = $('#guideValue')
  let drag,
    smart = []
  const settings = { show: true, snap: true, smart: true, locked: false }
  function draw() {
    const t = tab()
    if (!t) return
    const guides = settings.show ? t.doc.guides || [] : []
    tag.hidden = true
    canvas.hidden = !guides.length && !drag && !smart.length
    if (canvas.hidden) return
    const w = viewport.clientWidth,
      h = viewport.clientHeight,
      dpr = Math.min(2, devicePixelRatio || 1)
    const g = canvas.getContext('2d')
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    g.scale(dpr, dpr)
    const pos = (horizontal, loc) => (horizontal ? paper.offsetTop : paper.offsetLeft) + loc * t.zoom
    const owner = scopes(t.doc)
    const line = (horizontal, loc, color, active = false, scope) => {
      const px = Math.round(pos(horizontal, loc)) + 0.5
      if (px < 0 || px > (horizontal ? h : w)) return
      g.strokeStyle = color
      g.lineWidth = active ? 1.5 : 1
      g.beginPath()
      if (horizontal) {
        g.moveTo(scope ? pos(false, scope.left) : 0, px)
        g.lineTo(scope ? pos(false, scope.right) : w, px)
      } else {
        g.moveTo(px, scope ? pos(true, scope.top) : 0)
        g.lineTo(px, scope ? pos(true, scope.bottom) : h)
      }
      g.stroke()
    }
    for (const [i, a] of guides.entries())
      if (!drag || i !== drag.index)
        line(a.direction === 'horizontal', a.location, a.color || '#00ffff', false, owner.get(i))
    for (const item of smart) line(item.axis === 1, item.location, '#f671dd')
    if (!drag) return
    const { horizontal, location, e, outside } = drag
    line(horizontal, location, outside ? '#ff8162' : '#99fff5', true)
    const r = viewport.getBoundingClientRect()
    tag.textContent = outside
      ? '移出以删除'
      : (horizontal ? 'Y  ' : 'X  ') + Number(location.toFixed(3)) + ' px'
    tag.hidden = false
    tag.style.left = Math.max(0, Math.min(w - 120, e.clientX - r.left + 16)) + 'px'
    tag.style.top = Math.max(0, Math.min(h - 33, e.clientY - r.top + 18)) + 'px'
  }
  function snap(point) {
    if (!settings.snap) return point
    const t = tab()
    const owner = scopes(t.doc)
    return point.map((v, axis) => {
      const list = [0, axis ? t.doc.height : t.doc.width]
      if (settings.show)
        for (const [i, g] of (t.doc.guides || []).entries())
          if ((g.direction === 'horizontal') === !!axis && (!owner.has(i) || over(owner.get(i), ...point)))
            list.push(g.location)
      const best = list.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a))
      return Math.abs(best - v) * t.zoom <= 5 ? best : v
    })
  }
  function align(ids, dx, dy, e) {
    smart = []
    if (!settings.snap || e.ctrlKey || e.metaKey) {
      draw()
      return [dx, dy]
    }
    const t = tab(),
      d = t.doc
    const selected = expandedLinks(
      d,
      ids.map((id) => locate(d, id).l),
    )
    const area = layerBounds(d, selected)
    const candidates = [three(0, d.width), three(0, d.height)]
    if (settings.show)
      for (const g of d.guides || []) candidates[g.direction === 'horizontal' ? 1 : 0].push(g.location)
    if (settings.smart) {
      const hidden = new Set(flatten(selected))
      for (const l of flatten(d.layers)) {
        if (l.children || l.hidden || hidden.has(l)) continue
        const b = pixelsIn(l, d)
        if (b) {
          candidates[0].push(...three(b.left, b.right))
          candidates[1].push(...three(b.top, b.bottom))
        }
      }
    }
    const result = [three(area.left, area.right), three(area.top, area.bottom)].map((values, axis) => {
      const v = axis ? dy : dx
      let target,
        move = v,
        closest = 5 / t.zoom
      for (const c of candidates[axis])
        for (const anchor of values) {
          const error = Math.abs(c - anchor - v)
          if (error < closest) {
            closest = error
            target = c
            move = Math.round(c - anchor)
          }
        }
      if (target != null) smart.push({ axis, location: target })
      return move
    })
    draw()
    return result
  }
  function stop() {
    drag = null
    smart = []
    draw()
  }
  function down(e, horizontal, index = -1) {
    if (!tab() || e.button !== 0 || settings.locked || drag) return
    e.preventDefault()
    e.stopImmediatePropagation()
    drag = { horizontal, index, element: e.currentTarget, pid: e.pointerId, doc: tab().doc }
    drag.element.setPointerCapture(e.pointerId)
    move(e)
  }
  function move(e) {
    if (!drag || e.pointerId !== drag.pid) return
    const r = paper.getBoundingClientRect(),
      v = viewport.getBoundingClientRect(),
      z = tab().zoom
    const base = drag.horizontal ? (e.clientY - r.top) / z : (e.clientX - r.left) / z
    const max = drag.horizontal ? tab().doc.height : tab().doc.width
    let location = q(base)
    if (e.shiftKey) location = Math.round(base / 10) * 10
    else if (settings.snap && !e.metaKey && !e.ctrlKey)
      for (const value of [0, max / 2, max]) if (Math.abs(value - base) * z <= 5) location = value
    drag.e = e
    drag.location = location
    drag.outside = e.clientY < v.top || e.clientY > v.bottom || e.clientX < v.left || e.clientX > v.right
    e.preventDefault()
    e.stopImmediatePropagation()
    draw()
  }
  function finish(e) {
    if (!drag || e.pointerId !== drag.pid) return
    move(e)
    const { element, doc, pid, horizontal, index, outside, location } = drag
    if (element.hasPointerCapture(pid)) element.releasePointerCapture(pid)
    stop()
    if (!tab() || tab().doc !== doc || e.type === 'pointercancel') return
    try {
      if (outside) {
        if (index >= 0) apply({ op: 'guide', action: 'remove', index }, '删除参考线')
      } else {
        settings.show = true
        const o = {
          op: 'guide',
          action: index < 0 ? 'add' : 'move',
          location,
          direction: horizontal ? 'horizontal' : 'vertical',
        }
        if (index >= 0) o.index = index
        else if (!e.altKey) {
          const r = paper.getBoundingClientRect(),
            z = tab().zoom
          const l = boardLayers(doc)
            .reverse()
            .find(
              (l) => !l.hidden && over(l.artboard.rect, (e.clientX - r.left) / z, (e.clientY - r.top) / z),
            )
          if (l) o.boardId = l.id
        }
        apply(o, index >= 0 ? '移动参考线' : '新建参考线')
      }
    } catch (error) {
      warn(error)
    }
  }
  function near(e) {
    if (
      !settings.show ||
      settings.locked ||
      !tab() ||
      tool() !== 'move' ||
      e.metaKey ||
      e.ctrlKey ||
      e.button === 1
    )
      return
    const t = tab(),
      r = paper.getBoundingClientRect()
    const owner = scopes(t.doc)
    let best = 3,
      selected
    for (const [index, item] of (t.doc.guides || []).entries()) {
      if (
        owner.has(index) &&
        !over(owner.get(index), (e.clientX - r.left) / t.zoom, (e.clientY - r.top) / t.zoom)
      )
        continue
      const horizontal = item.direction === 'horizontal'
      const dist = Math.abs((horizontal ? e.clientY - r.top : e.clientX - r.left) - item.location * t.zoom)
      if (dist < best) {
        best = dist
        selected = { index, horizontal }
      }
    }
    return selected
  }
  function attach(node, horizontal) {
    node.addEventListener(
      'pointerdown',
      (e) => {
        if (node === viewport) {
          const a = near(e)
          if (a) down(e, a.horizontal, a.index)
        } else down(e, horizontal)
      },
      true,
    )
    node.addEventListener(
      'pointermove',
      (e) => {
        if (drag) return move(e)
        if (node === viewport && !e.buttons) {
          const item = near(e)
          if (item) node.dataset.ruler = item.horizontal ? 'row' : 'col'
          else delete node.dataset.ruler
        }
      },
      true,
    )
    for (const k of ['pointerup', 'pointercancel']) node.addEventListener(k, finish, true)
  }
  attach($('#rt'), true)
  attach($('#rl'), false)
  attach(viewport)
  function command(k, boardId) {
    const t = tab(),
      d = t.doc
    const message = {
      show: ['显示参考线', '隐藏参考线'],
      locked: ['参考线已锁定', '参考线已解锁'],
      snap: ['已启用对齐', '已关闭对齐'],
      smart: ['显示智能参考线', '隐藏智能参考线'],
    }
    if (message[k]) {
      settings[k] = !settings[k]
      draw()
      return toast(message[k][settings[k] ? 0 : 1])
    }
    check(!settings.locked, '请先解锁参考线')
    const save = (o, label) => {
      settings.show = true
      apply({ op: 'guide', ...o, ...(boardId != null ? { boardId } : {}) }, label)
    }
    if (k === 'clear') return save({ action: 'clear' }, '清除参考线')
    if (k === 'add')
      return showDialog(
        '新建参考线',
        choose('方向', 'direction', names, 'vertical') +
          field('位置', 'location', '50%', 'text', 'autofocus') +
          field('颜色', 'color', '#00ffff', 'color'),
        '确定',
        (v) => {
          const value = v.location.trim()
          const m = /^(-?(?:\d+\.?\d*|\.\d+))\s*(%|px|mm|cm|in)?$/i.exec(value)
          check(m, '请填写像素、百分比、毫米、厘米或英寸')
          const dpi = d.resolution || 72
          const unit = {
            '%': (v.direction === 'horizontal' ? d.height : d.width) / 100,
            px: 1,
            mm: dpi / 25.4,
            cm: dpi / 2.54,
            in: dpi,
          }
          save(
            {
              action: 'add',
              direction: v.direction,
              location: +m[1] * unit[(m[2] || 'px').toLowerCase()],
              color: v.color,
            },
            '新建参考线',
          )
        },
      )
    if (k === 'layout') {
      const b = boardId != null ? boardRegion(locate(d, boardId).l) : d
      const small = Math.min(b.width, b.height)
      return showDialog(
        boardId != null ? '画板参考线版面' : '新建参考线版面',
        box('列数', 'columns', 3, 256) +
          box('行数', 'rows', 3, 256) +
          box('间距 px', 'gutter', 0) +
          box('左右边距', 'marginX', Math.round(small * 0.05)) +
          box('上下边距', 'marginY', Math.round(small * 0.05)) +
          field('参考线颜色', 'color', '#00ffff', 'color') +
          '<label class="pageFlag"><input type="checkbox" name="replace" checked>' +
          (boardId != null ? '清除此画板的参考线' : '清除所有现有参考线') +
          '</label>',
        '确定',
        (v) =>
          save(
            {
              action: 'layout',
              columns: +v.columns,
              rows: +v.rows,
              gutter: +v.gutter,
              margins: [+v.marginY, +v.marginX, +v.marginY, +v.marginX],
              color: v.color,
              replace: !!v.replace,
            },
            '参考线版面',
          ),
      )
    }
  }
  function keyboard(e) {
    if (!(e.ctrlKey || e.metaKey) || e.code !== 'Semicolon') return false
    command(e.altKey ? 'locked' : e.shiftKey ? 'snap' : 'show')
    return true
  }
  return { draw, command, align, snap, stop, keyboard }
}
