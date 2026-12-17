import { $, btn, options, line, showDialog, toast, escape } from './ui.js'
import { icon } from './icons.js'
import { check } from '../core/surface.js'
import { findSlice } from '../core/slices.js'
import {
  automatic,
  isLayerSlice,
  visibleSlices,
  sliceItems,
  sliceRect,
  readingOrder,
  userSlices,
  clipped,
} from '../core/slice-layout.js'
import { sliceArrange, sliceDivision, sliceOptions } from './slice-dialogs.js'
import { exportDialog } from './bulk-export.js'

const labels = {
  add: '新建切片',
  fromLayer: '图层切片',
  fromGuides: '从参考线建立切片',
  grid: '网格切片',
  update: '修改切片',
  divide: '划分切片',
  duplicate: '复制切片',
  promote: '提升切片',
  combine: '组合切片',
  remove: '删除切片',
  clear: '清除切片',
  order: '排列切片',
  align: '对齐切片',
  distribute: '分布切片',
  link: '链接切片',
  unlink: '取消链接切片',
}
const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const pad = (i) => String(i).padStart(2, '0')
const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const style = { free: '正常', ratio: '固定比例', size: '固定大小' }
const isCut = (k) => k === 'slice' || k === 'sliceSelect'
const note = (s) => (isLayerSlice(s) ? '图层' : automatic(s) ? '自动' : '用户')
export function sliceTools({ tab, tool, apply, cmd, point, guides, context, download, paper, viewport }) {
  const overlay = $('#sliceOverlay')
  let drag,
    mode = 'free',
    width = 320,
    height = 240
  const active = () => isCut(tool())
  const state = () => (tab().cuts ??= { ids: [], show: false, autos: true, lock: false })
  const list = (d = tab().doc) => visibleSlices(d, state().autos).sort(readingOrder)
  const selected = () => {
    const d = tab().doc,
      a = state(),
      set = new Set(a.ids)
    const all = sliceItems(d).filter((s) => set.has(s.id))
    return all.length || a.explicit ? all : sliceItems(d).filter((s) => s.id === d.activeSlice)
  }
  function set(ids) {
    state().ids = ids
    state().explicit = true
    if (active()) context()
    draw()
  }
  function save(action, fields = {}) {
    check(!state().lock, '请先解锁切片')
    const current = state().ids
    apply({ op: 'slice', action, ...fields }, labels[action])
    const id = tab().doc.activeSlice
    const multi =
      ['align', 'distribute', 'link', 'unlink', 'update'].includes(action) && fields.sliceIds?.length > 1
    state().autos = true
    state().show = true
    set(multi ? current : id == null ? [] : [id])
  }
  function bar() {
    const rows = selected(),
      s = rows[0],
      all = list()
    const part = (key, label, value) =>
      `<label>${label}<input type="number" data-slice-dim="${key}" min="1" max="16384" value="${value}"></label>`
    const button = (k, i, label, text = '', ok = true) =>
      btn('slice:' + k, i, label, text, 15, ok ? '' : 'disabled')
    const select = tool() === 'sliceSelect'
    let html =
      btn('tool-slice', 'Scissors', '切片工具', '', 16, 'aria-pressed="' + !select + '"') +
      btn('tool-sliceSelect', 'SquareMousePointer', '切片选择工具', '', 16, 'aria-pressed="' + select + '"') +
      line
    if (select) {
      const choices = all
        .map(
          (item, i) =>
            `<option value="${item.id}" ${s === item ? 'selected' : ''}>${pad(i + 1)} · ${escape(item.name || note(item))}</option>`,
        )
        .join('')
      if (all.length)
        html += `<select id="sliceNav" aria-label="选择切片">${s ? '' : '<option value="">选择切片</option>'}${choices}</select>`
      html += button('update', 'Settings2', '切片选项', '选项', rows.length === 1)
      if (s && (automatic(s) || isLayerSlice(s)))
        html += button('promote', 'ArrowUp', '提升为用户切片', '提升')
      else
        html +=
          button('divide', 'SquareSplitVertical', '划分切片', '划分', !!s) +
          button('combine', 'Layers', '组合切片', '组合', rows.length > 1)
      html += button('arrange', 'AlignStartVertical', '排列与对齐', '排列', !!s)
      if (rows.length > 1)
        html += button('link', 'Link2', '链接切片') + button('unlink', 'Link2Off', '取消链接')
      html += button('remove', 'Trash2', '删除切片', '', !!s && !automatic(s))
    } else {
      html += `<select id="sliceStyle" aria-label="切片样式">${options(style, mode)}</select>`
      if (mode !== 'free')
        html +=
          part('width', '宽', width) +
          btn('slice:swap', 'ArrowLeftRight', '交换宽高') +
          part('height', '高', height)
      html +=
        button('grid', 'Grid2x2', '网格切片', '网格') +
        button('fromGuides', 'ScanLine', '基于参考线新建切片', '从参考线') +
        button('fromLayer', 'Layers', '基于图层新建切片', '从图层')
      if (s) html += button('update', 'Settings2', '切片选项')
    }
    html +=
      line +
      button('autos', state().autos ? 'Eye' : 'EyeOff', '显示或隐藏自动切片') +
      button(
        'lock',
        state().lock ? 'LockKeyhole' : 'LockKeyholeOpen',
        state().lock ? '解锁切片' : '锁定切片',
      ) +
      button('archive', 'Download', '导出切片与网页', '导出', !!all.length) +
      btn('menu:切片', 'Ellipsis', '更多切片操作')
    return '<div class="row cutActions">' + html + '</div>'
  }
  function bind() {
    if ($('#sliceNav'))
      $('#sliceNav').onchange = (e) => {
        if (e.target.value) set([+e.target.value])
      }
    if ($('#sliceStyle'))
      $('#sliceStyle').onchange = (e) => {
        mode = e.target.value
        if (mode === 'ratio') {
          width = 1
          height = 1
        }
        if (mode === 'size') {
          width = 320
          height = 240
        }
        context()
      }
    for (const input of document.querySelectorAll('[data-slice-dim]'))
      input.onchange = () => {
        const n = clamp(Math.round(+input.value), 1, 16384)
        if (input.dataset.sliceDim === 'width') width = n
        else height = n
        input.value = n
      }
  }
  function command(k) {
    const t = tab(),
      a = state(),
      rows = selected(),
      ids = rows.map((s) => s.id)
    if (k === 'swap') {
      ;[width, height] = [height, width]
      return context()
    }
    if (k === 'show' || k === 'lock' || k === 'autos') {
      a[k] = !a[k]
      if (k === 'autos') a.ids = rows.filter((s) => !automatic(s)).map((s) => s.id)
      if (k === 'show' && active() && !a.show) cmd('tool-move')
      if (k === 'lock') toast(a.lock ? '切片已锁定' : '已解锁切片')
      context()
      return draw()
    }
    if (k === 'archive') return exportDialog(t, 'slices', '切片', download, ids)
    check(!a.lock, '请先解锁切片')
    if (k === 'fromLayer') {
      save(k, { id: t.id })
      return cmd('tool-sliceSelect')
    }
    if (k === 'grid' || k === 'fromGuides') return sliceDivision(t, k, ids, save)
    if (k === 'clear')
      return showDialog('清除切片', '此文档中的用户切片和图层切片都会被移除。可撤销。', '清除', () => save(k))
    check(rows.length, '请先选择切片')
    if (k === 'update') {
      check(rows.length === 1, '请只选择一个切片')
      return sliceOptions(rows[0], save)
    }
    if (k === 'arrange') return sliceArrange(ids, save)
    if (k === 'divide') return sliceDivision(t, k, ids, save)
    if (k === 'promote') return save(k, { sliceId: ids[0] })
    if (['combine', 'remove', 'link', 'unlink', 'duplicate'].includes(k)) return save(k, { sliceIds: ids })
    throw Error('未知切片命令')
  }
  function draw(d = tab()?.doc) {
    if (!d) return
    const a = state()
    const showing = active() || a.show
    overlay.hidden = !showing
    if (!showing) {
      overlay.innerHTML = ''
      return
    }
    const z = tab().zoom,
      sel = new Set(selected().map((s) => s.id))
    const items = []
    const position = ({ x, y, width, height }) =>
      'left:' +
      (paper.offsetLeft + x * z) +
      'px;top:' +
      (paper.offsetTop + y * z) +
      'px;width:' +
      width * z +
      'px;height:' +
      height * z +
      'px'
    for (const [i, s] of list(d).entries()) {
      const b = sliceRect(clipped(s.bounds, d)),
        focus = active() && sel.has(s.id),
        w = b.width * z,
        h = b.height * z
      const x = paper.offsetLeft + b.x * z,
        y = paper.offsetTop + b.y * z
      if (x + w < 0 || y + h < 0 || x > viewport.clientWidth || y > viewport.clientHeight) continue
      let html = ''
      if (w > 14 && h > 14) {
        const mark =
          w > 44 && (isLayerSlice(s) ? 'Layers' : s.type === 'noImage' ? 'Type' : s.url ? 'Link2' : null)
        html = `<span class="cutBadge" title="${escape(s.name)} · ${note(s)}切片 · ${b.width} × ${b.height} px">${pad(i + 1)}${mark ? icon(mark, 12) : ''}</span>`
      }
      if (
        !drag &&
        focus &&
        tool() === 'sliceSelect' &&
        sel.size === 1 &&
        !automatic(s) &&
        !isLayerSlice(s) &&
        !a.lock
      )
        for (const k of handles) {
          if ((w < 30 || h < 30) && k.length > 1) continue
          const u = k.includes('w') ? 0 : k.includes('e') ? 100 : 50,
            v = k.includes('n') ? 0 : k.includes('s') ? 100 : 50
          html += `<i data-cut-handle="${k}" style="left:${u}%;top:${v}%;cursor:${k}-resize"></i>`
        }
      items.push(
        `<div class="cutEdge ${automatic(s) ? 'auto' : ''} ${focus ? 'focus' : ''}" data-cut-id="${s.id}" style="${position(b)}">${html}</div>`,
      )
    }
    if (drag?.area) {
      const b = drag.area
      items.push(
        `<div class="cutEdge draft" style="${position(b)}"><span>${b.width} × ${b.height} px</span></div>`,
      )
    }
    overlay.innerHTML = items.join('')
  }

  function hit(d, x, y) {
    const owns = (s) => {
      const b = s.bounds
      return x >= b.left && y >= b.top && x < b.right && y < b.bottom
    }
    return (
      userSlices(d).reverse().find(owns) ||
      (state().autos ? sliceItems(d).find((s) => automatic(s) && owns(s)) : undefined)
    )
  }
  function start(e) {
    if (e.button !== 0 || drag) return
    const d = tab().doc,
      [x, y] = point(e),
      a = state()
    const handle = e.target.dataset.cutHandle
    const s = handle ? selected()[0] : hit(d, x, y)
    const choosing = tool() === 'sliceSelect' || e.ctrlKey || e.metaKey
    e.preventDefault()
    if (choosing) {
      if (!s) return set([])
      if (e.shiftKey && !handle) {
        const ids = new Set(selected().map((r) => r.id))
        if (ids.has(s.id)) ids.delete(s.id)
        else ids.add(s.id)
        return set([...ids])
      }
      if (!selected().includes(s) || (!handle && automatic(s))) set([s.id])
      if (a.lock || selected().some((r) => automatic(r) || isLayerSlice(r))) return
      const first = selected()[0]
      drag = {
        kind: handle ? 'resize' : e.altKey ? 'duplicate' : 'move',
        handle,
        origin: sliceRect(first.bounds),
        ids: selected().map((s) => s.id),
      }
    } else {
      check(!a.lock, '请先解锁切片')
      if (x < 0 || y < 0 || x >= d.width || y >= d.height) return
      const [u, v] = guides.snap([x, y]).map(Math.round)
      drag = { kind: 'add', start: [clamp(u, 0, d.width), clamp(v, 0, d.height)] }
    }
    Object.assign(drag, { pid: e.pointerId, x, y, d })
    viewport.setPointerCapture(e.pointerId)
    if (!choosing && mode === 'size') move(e)
  }
  function snap(p, e, skip = []) {
    if (e.metaKey || e.ctrlKey) return p
    const others = list().filter((s) => !skip.includes(s.id))
    const z = tab().zoom
    return guides.snap(p).map((n, axis) => {
      let error = 4 / z,
        best = n
      for (const { bounds: b } of others) {
        for (const q of axis ? [b.top, b.bottom] : [b.left, b.right]) {
          if (Math.abs(q - n) < error) {
            error = Math.abs(q - n)
            best = q
          }
        }
      }
      return Math.round(best)
    })
  }
  function move(e) {
    if (!drag || drag.pid !== e.pointerId) return false
    const a = drag,
      r = a.origin,
      d = a.d
    let [x, y] = point(e)
    if (!a.area && !(mode === 'size' && a.kind === 'add') && Math.hypot(x - a.x, y - a.y) * tab().zoom < 2)
      return true
    if (a.kind === 'add') {
      const [u, v] = a.start
      ;[x, y] = snap([x, y], e)
      const fixed = mode === 'size',
        cx = e.altKey && !fixed
      let w = fixed ? width : Math.max(1, Math.abs(x - u)),
        h = fixed ? height : Math.max(1, Math.abs(y - v))
      if (!fixed && (e.shiftKey || mode === 'ratio')) {
        const ratio = e.shiftKey ? 1 : width / height
        if (w / ratio > h) h = Math.max(1, Math.round(w / ratio))
        else w = Math.max(1, Math.round(h * ratio))
      }
      if (fixed) {
        w = Math.min(w, d.width)
        h = Math.min(h, d.height)
        a.area = { x: clamp(x, 0, d.width - w), y: clamp(y, 0, d.height - h), width: w, height: h }
      } else {
        const left = clamp(u - (x < u || cx ? w : 0), 0, d.width - 1),
          right = clamp(u + (x >= u || cx ? w : 0), left + 1, d.width)
        const top = clamp(v - (y < v || cx ? h : 0), 0, d.height - 1),
          bottom = clamp(v + (y >= v || cx ? h : 0), top + 1, d.height)
        a.area = { x: left, y: top, width: right - left, height: bottom - top }
      }
    } else if (a.kind === 'resize') {
      ;[x, y] = snap([x, y], e, a.ids)
      const k = a.handle
      const left = k.includes('w') ? clamp(x, 0, r.x + r.width - 1) : r.x,
        top = k.includes('n') ? clamp(y, 0, r.y + r.height - 1) : r.y
      const right = k.includes('e') ? clamp(x, r.x + 1, d.width) : r.x + r.width,
        bottom = k.includes('s') ? clamp(y, r.y + 1, d.height) : r.y + r.height
      a.area = { x: left, y: top, width: right - left, height: bottom - top }
    } else {
      let dx = x - a.x,
        dy = y - a.y
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0
        else dx = 0
      }
      const [left, top] = snap([r.x + dx, r.y + dy], e, a.ids)
      a.area = {
        ...r,
        x: clamp(left, 0, Math.max(0, d.width - r.width)),
        y: clamp(top, 0, Math.max(0, d.height - r.height)),
      }
    }
    draw()
    return true
  }
  function cancel() {
    if (!drag) return
    if (viewport.hasPointerCapture(drag.pid)) viewport.releasePointerCapture(drag.pid)
    drag = null
    draw()
  }
  function finish(e) {
    if (!drag || e.pointerId !== drag.pid) return false
    const a = drag
    if (e.type !== 'pointercancel') move(e)
    cancel()
    if (e.type === 'pointercancel' || !a.area || tab().doc !== a.d) return true
    if (a.kind === 'add') save('add', a.area)
    else if (a.kind === 'resize') save('update', { sliceId: a.ids[0], ...a.area })
    else save(a.kind === 'move' ? 'update' : 'duplicate', { sliceIds: a.ids, x: a.area.x, y: a.area.y })
    return true
  }
  function key(e) {
    if (!active() || e.metaKey || e.ctrlKey || e.altKey) return false
    if (e.key === 'Escape') {
      if (drag) cancel()
      else set([])
      return true
    }
    const rows = selected()
    if (e.key === 'Tab' && tool() === 'sliceSelect') {
      const all = list()
      if (!all.length) return false
      const i = all.indexOf(rows[0])
      set([all[(i + all.length + (e.shiftKey ? -1 : 1)) % all.length].id])
      return true
    }
    if (!rows.length) return false
    if (e.key === 'Enter') {
      command('update')
      return true
    }
    if (e.key === 'Backspace' || e.key === 'Delete') {
      command('remove')
      return true
    }
    if (e.key.startsWith('Arrow')) {
      const { left, top } = rows[0].bounds,
        n = e.shiftKey ? 10 : 1
      check(!rows.some(automatic), '请先提升自动切片')
      save('update', {
        sliceIds: rows.map((s) => s.id),
        x: left + n * ({ ArrowRight: 1, ArrowLeft: -1 }[e.key] || 0),
        y: top + n * ({ ArrowDown: 1, ArrowUp: -1 }[e.key] || 0),
      })
      return true
    }
    return false
  }
  function double(e) {
    const s = hit(tab().doc, ...point(e))
    if (!s) return
    set([s.id])
    command('update')
  }
  function afterBatch() {
    const id = tab().doc.activeSlice
    state().show = true
    state().autos = true
    set(id == null ? [] : [id])
  }
  return { bar, bind, active, draw, command, cancel, start, move, finish, key, double, afterBatch }
}
