import { $, popup, submenus } from './ui.js'
import { icon } from './icons.js'

const clamp = (x, min, max) => Math.max(min, Math.min(Math.max(min, max), x))
const rect = (e) => e.getBoundingClientRect()
const pos = (x, y, w, h) => ({ left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' })
export const relative = (p, length, span) => clamp(p / Math.max(1, length - span), 0, 1)
export function floatingRect(v, width = innerWidth, height = innerHeight) {
  const w = Math.min(v.w, width - 8)
  const h = Math.min(v.h, height - 16)
  return {
    x: Math.round(clamp(v.x * (width - w), 0, width - w)),
    y: Math.round(clamp(v.y * (height - h), 0, height - h)),
    w,
    h,
  }
}
function wrap(tabs, body, group, title) {
  const host = document.createElement('section')
  host.className = 'wsGroup'
  host.dataset.dock = group
  host.setAttribute('aria-label', title)
  const handle = document.createElement('button')
  handle.type = 'button'
  handle.dataset.wsGrab = group
  handle.title = title + ' · 拖动停靠，双击浮动，右键更多'
  handle.setAttribute('aria-label', handle.title)
  handle.innerHTML = icon('GripVertical', 14)
  const end = document.createElement('div')
  end.className = 'wsCorner'
  end.dataset.wsResize = group
  end.title = '拖动调整浮动面板尺寸'
  tabs.before(host)
  tabs.prepend(handle)
  host.append(tabs, body, end)
  return host
}
function reorder(container, attrs, order) {
  const buttons = [...container.querySelectorAll('[data-' + attrs + ']')]
  const spacer = container.querySelector('.grow')
  for (const name of order) {
    const button = buttons.find((b) => b.dataset[attrs] === name)
    if (button) container.insertBefore(button, spacer)
  }
}
function divider(parent, axis, label) {
  const el = document.createElement('div')
  el.dataset.wsSize = axis
  el.tabIndex = 0
  el.title = label + ' · 双击恢复自动尺寸'
  el.setAttribute('role', 'separator')
  el.setAttribute('aria-label', el.title)
  el.setAttribute('aria-orientation', axis === 'width' ? 'vertical' : 'horizontal')
  parent.append(el)
  return el
}
const floatMode = 'float'
export function workspaceDock(read, changed) {
  const desk = $('#desk'),
    panel = $('#panel')
  const top = $('#upperTabs'),
    bottom = $('#panelTabs')
  const groups = {
    top: wrap(top, $('#upper'), 'top', '颜色与属性'),
    bottom: wrap(bottom, $('#stack'), 'bottom', '图层与通道'),
  }
  const edge = divider(panel, 'width', '调整面板宽度')
  const gap = divider(groups.top, 'upperHeight', '调整上下两组高度')
  const fold = document.createElement('button')
  fold.id = 'wsFold'
  fold.type = 'button'
  fold.title = '折叠面板栏'
  fold.dataset.action = 'workspace:fold'
  fold.innerHTML = icon('ChevronRight', 13)
  panel.append(fold)
  const compact = document.createElement('div')
  compact.id = 'wsCompact'
  compact.innerHTML = `<button data-action="workspace:fold" title="展开面板栏">${icon('PanelRight', 16)}</button>
  ${[
    ['upper:color', 'Palette', '颜色'],
    ['upper:properties', 'Settings2', '属性'],
    ['upper:comps', 'Layers', '图层复合'],
    ['page:layers', 'Layers', '图层'],
    ['channels', 'Blend', '通道'],
    ['path-show', 'PenTool', '路径'],
    ['page:history', 'History', '历史记录'],
  ]
    .map(
      ([k, i, label]) =>
        `<button title="${label}" aria-label="${label}" data-action="${k}">${icon(i, 17)}</button>`,
    )
    .join('')}`
  panel.append(compact)
  const hint = document.createElement('div')
  hint.id = 'wsDragHint'
  hint.hidden = true
  document.body.append(hint)

  // A narrow window uses a temporary icon rail. Do not overwrite the
  // desktop layout or a user's saved preference when it shrinks.
  const narrow = () => innerWidth < 620
  let drawer = false
  function toggleFold() {
    if (narrow()) drawer = !drawer
    else read().folded = !read().folded
    sizes()
    if (!narrow()) changed()
  }
  function sizes() {
    const s = read()
    if (!narrow()) drawer = false
    const folded = narrow() ? !drawer : s.folded
    const max = Math.max(252, innerWidth - 370)
    if (s.width) desk.style.setProperty('--panel', Math.min(max, s.width) + 'px')
    else desk.style.removeProperty('--panel')
    const single = [s.top, s.bottom].filter((g) => g.mode === 'dock').length
    const available = desk.clientHeight
    // A short window should never lose the last tools or the layer list.
    // Keep these temporary sizes separate from the saved workspace.
    const short = available < 450
    desk.dataset.short = String(short)
    // Include the separators, quick mask and both colour swatches. The
    // narrow layout already removes the gaps between individual tools.
    const minSingle = narrow() ? 562 : 590
    desk.dataset.columns = String(available < minSingle ? 2 : s.columns)
    desk.style.setProperty('--tool-room', available + 'px')
    const upper = s.upperHeight || (short ? 120 : 0)
    const limit = Math.max(96, available - (short ? 242 : 258))
    desk.style.setProperty('--wsUpper', upper ? Math.min(upper, limit) + 'px' : '')
    desk.dataset.stacked = String(single)
    desk.dataset.folded = String(folded && !!single)
    desk.dataset.drawer = String(drawer && !!single)
    fold.hidden = !single || folded
    edge.hidden = fold.hidden || narrow()
    gap.hidden = single !== 2 || $('#upper').classList.contains('collapsed') || folded
    compact.hidden = !folded || !single
    for (const [k, el] of Object.entries(groups)) {
      const v = s[k]
      if (v.mode === floatMode) {
        const { x, y, w, h } = floatingRect(v)
        Object.assign(el.style, pos(x, y, w, h))
      } else for (const key of ['left', 'top', 'width', 'height']) el.style.removeProperty(key)
      el.dataset.position = v.mode
    }
  }
  function draw() {
    const s = read()
    desk.dataset.panelSide = s.side
    desk.dataset.toolsSide = s.toolSide
    desk.dataset.reverse = String(s.reverse)
    for (const el of Object.values(groups)) el.classList.remove('wsFront')
    $('#upper').classList.toggle('collapsed', s.collapsed)
    reorder(top, 'upper', s.topTabs)
    reorder(bottom, 'page', s.bottomTabs)
    sizes()
  }
  function setSize(axis, n) {
    const s = read()
    if (axis === 'width') s.width = n === 0 ? 0 : clamp(Math.round(n), 252, Math.min(640, innerWidth - 370))
    else s.upperHeight = n === 0 ? 0 : clamp(Math.round(n), 100, Math.min(1280, desk.clientHeight - 253))
    sizes()
  }
  function choose(k, mode) {
    const s = read()
    if (mode === 'reverse') s.reverse = !s.reverse
    else if (mode === 'left' || mode === 'right') {
      s[k].mode = 'dock'
      s.side = mode
      s.folded = false
    } else {
      s[k].mode = mode
      if (mode === 'dock') s.folded = false
    }
    draw()
    changed()
  }
  function show(k) {
    const s = read()
    if (s[k].mode === 'hide') s[k].mode = 'dock'
    if (s[k].mode === 'dock') {
      if (narrow()) drawer = true
      else s.folded = false
    }
    for (const [key, el] of Object.entries(groups)) el.classList.toggle('wsFront', key === k)
    sizes()
  }
  function menu(k, button, x, y) {
    submenus.面板组 = [
      ['left', '停靠在左边'],
      ['right', '停靠在右边'],
      ['float', '浮动'],
      ['hide', '隐藏此组'],
      ['reverse', '交换两组顺序'],
    ].map(([key, name]) => ['workspace:group:' + k + ':' + key, name])
    submenus.面板组.push(null, ['workspace:manage', '工作区设置…'])
    popup('面板组', button, x, y)
  }

  let drag, skip
  function drop(x, y) {
    const r = rect(desk),
      w = Math.max(260, panel.offsetWidth)
    const p = rect(panel)
    const side =
      x < r.left + 64
        ? 'left'
        : x > r.right - 64
          ? 'right'
          : x >= p.left && x <= p.right && p.width > 16
            ? read().side
            : ''
    const upper = y < r.top + r.height / 2
    return { side, upper, r, w }
  }
  function moving(e) {
    if (!drag || drag.id !== e.pointerId) return
    const s = read()
    const { start, x, y, k, axis, resize, el, tabs } = drag
    const dx = e.clientX - x,
      dy = e.clientY - y
    if (!drag.moved && Math.hypot(dx, dy) < 5) return
    drag.moved = true
    if (axis) {
      setSize(
        axis,
        axis === 'width'
          ? start.width + (s.side === 'left' ? dx : -dx)
          : start.height + (s.reverse ? -dy : dy),
      )
      return
    }
    if (resize) {
      const p = s[k]
      p.w = clamp(Math.round(start.width + dx), 252, Math.min(innerWidth - start.left, 900))
      p.h = clamp(Math.round(start.height + dy), 142, Math.min(innerHeight - start.top, 1800))
      p.x = relative(start.left, innerWidth, p.w)
      p.y = relative(start.top, innerHeight, p.h)
      sizes()
      return
    }
    hint.hidden = false
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-upper],[data-page]')
    if (tabs && target && groups[k].contains(target)) {
      const box = rect(target)
      drag.swap = target
      const after = box.left < e.clientX - box.width / 2
      drag.after = after
      Object.assign(hint.style, pos((after ? box.right : box.left) - 1, box.top, 3, box.height))
      hint.textContent = ''
      return
    }
    drag.swap = null
    const { side, upper, r, w } = drop(e.clientX, e.clientY)
    drag.side = e.altKey ? '' : side
    drag.upper = upper
    const p = s[k]
    drag.fx = clamp(Math.round(start.left + dx), 0, innerWidth - p.w)
    drag.fy = clamp(Math.round(start.top + dy), 0, innerHeight - p.h)
    Object.assign(
      hint.style,
      drag.side
        ? pos(side === 'left' ? r.left : r.right - w, upper ? r.top : r.top + r.height / 2, w, r.height / 2)
        : pos(drag.fx, drag.fy, p.w, p.h),
    )
    hint.textContent = drag.side ? (upper ? '停靠到上方' : '停靠到下方') : '浮动'
  }
  function finish(e) {
    const g = drag
    if (!g || g.id !== e.pointerId) return
    drag = null
    hint.hidden = true
    if (!g.moved) return
    skip = g.el
    setTimeout(() => {
      skip = undefined
    }, 250)
    const { k, swap, el } = g
    const s = read()
    if (e.type === 'pointercancel' || e.type === 'lostpointercapture') {
      Object.assign(s, g.previous)
    } else if (swap) {
      const key = k === 'top' ? 'topTabs' : 'bottomTabs',
        attr = k === 'top' ? 'upper' : 'page'
      const order = s[key]
      if (el !== swap) {
        const tab = el.dataset[attr]
        order.splice(order.indexOf(tab), 1)
        order.splice(order.indexOf(swap.dataset[attr]) + Number(g.after), 0, tab)
      }
    } else if (!g.axis && !g.resize) {
      if (g.side) {
        s.side = g.side
        s.reverse = (k === 'top') !== g.upper
        s[k].mode = 'dock'
        s.folded = false
      } else {
        const p = s[k]
        p.mode = floatMode
        p.x = relative(g.fx, innerWidth, p.w)
        p.y = relative(g.fy, innerHeight, p.h)
      }
    }
    draw()
    changed()
  }
  panel.addEventListener('pointerdown', (e) => {
    const k = e.target.closest('[data-dock]')?.dataset.dock
    if (k) for (const [key, el] of Object.entries(groups)) el.classList.toggle('wsFront', k === key)
    if (drag || e.button !== 0) return
    const el = e.target.closest('[data-ws-grab],[data-ws-size],[data-ws-resize],[data-upper],[data-page]')
    if (!el) return
    const axis = el.dataset.wsSize
    const start = rect(axis === 'width' ? panel : axis ? $('#upper') : groups[k])
    const tabs = !!(el.dataset.upper || el.dataset.page)
    drag = {
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      el,
      k,
      axis,
      resize: !!el.dataset.wsResize,
      tabs,
      start,
      previous: structuredClone(read()),
    }
    el.setPointerCapture(e.pointerId)
    if (!tabs) e.preventDefault()
  })
  panel.addEventListener('pointermove', moving)
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
    panel.addEventListener(event, finish)
  panel.addEventListener(
    'click',
    (e) => {
      if (skip && skip.contains(e.target)) {
        e.stopPropagation()
        e.preventDefault()
        skip = null
        return
      }
      const el = e.target.closest('[data-ws-grab]')
      if (el && e.detail === 0) {
        e.stopPropagation()
        menu(el.dataset.wsGrab, el)
      }
    },
    true,
  )
  panel.addEventListener('dblclick', (e) => {
    const el = e.target.closest('[data-ws-grab],[data-ws-size]')
    if (!el) return
    if (el.dataset.wsSize) {
      setSize(el.dataset.wsSize, 0)
      changed()
    } else choose(el.dataset.wsGrab, read()[el.dataset.wsGrab].mode === 'dock' ? 'float' : 'dock')
  })
  panel.addEventListener('contextmenu', (e) => {
    const el = e.target.closest('.sectionTabs')
    if (!el) return
    e.preventDefault()
    menu(el.closest('[data-dock]').dataset.dock, null, e.clientX, e.clientY)
  })
  panel.addEventListener('keydown', (e) => {
    const axis = e.target.dataset.wsSize
    if (!axis || !e.key.startsWith('Arrow')) return
    e.stopPropagation()
    e.preventDefault()
    const s = read(),
      dir = (axis === 'width' && s.side === 'right') || (axis === 'upperHeight' && s.reverse) ? -1 : 1
    const start = axis === 'width' ? panel.offsetWidth : $('#upper').offsetHeight
    setSize(
      axis,
      start + (e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1) * dir * (e.shiftKey ? 20 : 4),
    )
    changed()
  })
  window.addEventListener('resize', sizes)
  new ResizeObserver(sizes).observe(desk)
  return { draw, sizes, choose, show, toggleFold }
}
