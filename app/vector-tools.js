import { applyOperation, snapshot } from '../core/document.js'
import {
  booleanLabels,
  shapeLabels,
  makeGeometry,
  insertAnchor,
  segmentPoints,
  cubic,
} from '../core/paths.js'
import { check } from '../core/surface.js'
import { tracePath } from '../core/planes.js'
import { $, btn, escape, field, options, line, showDialog, toast } from './ui.js'
import { icon } from './icons.js'
import { shapePanel } from './shape-panel.js'
import { paintColor } from './color.js'

export const shapeTools = ['rect', 'ellipse', 'pen', 'direct']
const presets = { rectangle: '矩形', ellipse: '椭圆', line: '直线', polygon: '多边形', star: '星形' }
const opNames = { new: '新建图层', ...booleanLabels }
const targetModes = { shape: '形状', path: '路径', pixel: '像素' }
const num = (x) => Math.round(x * 1000) / 1000
const cap = (x, low, high) => Math.min(high, Math.max(low, x))
const anchor = (x, y) => ({ points: [x, y, x, y, x, y], linked: false })
function withAnchor(k, key, x, y, alt) {
  const points = k.points.slice()
  if (key === 2) {
    const dx = x - points[2],
      dy = y - points[3]
    return { ...k, points: points.map((v, i) => v + (i % 2 ? dy : dx)) }
  }
  const [cx, cy] = points.slice(2, 4)
  points[key] = x
  points[key + 1] = y
  const linked = alt ? false : k.linked
  if (linked) {
    const other = 4 - key
    const r = Math.hypot(points[other] - cx, points[other + 1] - cy),
      d = Math.hypot(x - cx, y - cy)
    if (d) {
      points[other] = cx + ((cx - x) * r) / d
      points[other + 1] = cy + ((cy - y) * r) / d
    }
  }
  return { points, linked }
}
function nearby(paths, x, y, scale, handles = true) {
  const tolerance = 8 / scale
  let best,
    dist = Infinity
  for (const [i, p] of paths.entries())
    for (const [j, k] of p.knots.entries())
      for (const key of handles ? [2, 0, 4] : [2]) {
        const d = Math.hypot(x - k.points[key], y - k.points[key + 1])
        if (d <= tolerance && d < dist) {
          best = { i, j, key }
          dist = d
        }
      }
  return best
}
function nearCurve(paths, x, y, scale) {
  let best,
    dist = 7 / scale
  for (const [i, p] of paths.entries()) {
    for (let j = 0; j < p.knots.length - Number(p.open); j++) {
      const segment = segmentPoints(p, j)
      const [a, b, c, d] = segment
      const len =
        Math.hypot(b[0] - a[0], b[1] - a[1]) +
        Math.hypot(c[0] - b[0], c[1] - b[1]) +
        Math.hypot(c[0] - d[0], c[1] - d[1])
      const count = cap(Math.ceil((len * scale) / 7), 8, 110)
      let previous = a
      for (let n = 1; n <= count; n++) {
        const curr = cubic(segment, n / count)
        const dx = curr[0] - previous[0],
          dy = curr[1] - previous[1]
        const f = cap(((x - previous[0]) * dx + (y - previous[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1)
        const r = Math.hypot(x - previous[0] - dx * f, y - previous[1] - dy * f)
        if (r < dist) {
          best = { i, j, t: (n - 1 + f) / count }
          dist = r
        }
        previous = curr
      }
    }
  }
  return best
}
function shortCurve(paths, n) {
  return paths
    .map((p, i) => ({ ...p, knots: p.knots.filter((k, j) => !n.has(i + '/' + j)) }))
    .filter((p) => p.knots.length >= 2)
}
function drawLines(g, paths, z, selected, direct) {
  g.beginPath()
  for (const path of paths) tracePath(g, path)
  g.strokeStyle = '#0b2339cc'
  g.lineWidth = 3 / z
  g.stroke()
  g.strokeStyle = '#76d4ff'
  g.lineWidth = 1.4 / z
  g.stroke()
  const size = 3.6 / z
  for (const [i, path] of paths.entries())
    for (const [j, k] of path.knots.entries()) {
      const p = k.points
      const active = selected.has(i + '/' + j)
      if (direct || active) {
        for (const t of [0, 4]) {
          if (Math.hypot(p[t] - p[2], p[t + 1] - p[3]) * z < 0.8) continue
          g.beginPath()
          g.moveTo(p[2], p[3])
          g.lineTo(p[t], p[t + 1])
          g.strokeStyle = '#7dc9fd'
          g.lineWidth = 1 / z
          g.stroke()
          g.beginPath()
          g.arc(p[t], p[t + 1], size * 0.84, 0, Math.PI * 2)
          g.fillStyle = '#d3edff'
          g.fill()
          g.strokeStyle = '#215881'
          g.stroke()
        }
      }
      g.fillStyle = active ? '#3caaff' : 'white'
      g.strokeStyle = '#126cbb'
      g.lineWidth = 1.15 / z
      g.fillRect(p[2] - size, p[3] - size, 2 * size, 2 * size)
      g.strokeRect(p[2] - size, p[3] - size, 2 * size, 2 * size)
    }
}
function drawThumb(canvas, doc, paths) {
  const g = canvas.getContext('2d'),
    w = canvas.width,
    h = canvas.height
  const z = Math.min((w - 4) / doc.width, (h - 4) / doc.height)
  g.translate((w - doc.width * z) / 2, (h - doc.height * z) / 2)
  g.scale(z, z)
  g.beginPath()
  for (const p of paths) tracePath(g, p)
  g.lineWidth = 2.8 / z
  g.strokeStyle = '#e8e9eb'
  g.stroke()
  g.fillStyle = '#fff3'
  g.fill('evenodd')
}

export function vectorTools(host) {
  const { apply, paint, active, refresh, setTool, setPage, ink, viewport, paper } = host
  const overlay = document.createElement('canvas')
  overlay.id = 'pathOverlay'
  viewport.append(overlay)
  const t = () => host.tab()
  const style = {
    mode: 'shape',
    penMode: 'path',
    kind: 'rectangle',
    stroke: '#16293c',
    width: 0,
    lineWeight: 2,
    arrowStart: false,
    arrowEnd: false,
    radius: 0,
    sides: 5,
    operation: 'new',
    fill: true,
    antialias: true,
    direct: 'anchors',
  }
  const mode = () => (host.tool() === 'pen' ? style.penMode : style.mode)
  let drag, draft, hover, temporary, anim, owner
  const selected = new Set()
  const focus = () => {
    const tab = t(),
      l = active()
    if (tab.pathFocus === 'work' && tab.doc.workPath) return 'work'
    if (typeof tab.pathFocus === 'number' && tab.doc.savedPaths?.[tab.pathFocus]) return tab.pathFocus
    return l.vectorMask ? 'layer' : tab.doc.workPath ? 'work' : null
  }
  const current = () => {
    const key = focus()
    return key === 'layer'
      ? active().vectorMask
      : key === 'work'
        ? t().doc.workPath
        : key != null
          ? t().doc.savedPaths[key]
          : null
  }
  const paths = () => current()?.paths || []
  const coords = (e) => {
    const r = paper.getBoundingClientRect(),
      z = t().zoom
    return [num((e.clientX - r.left) / z), num((e.clientY - r.top) / z)]
  }
  function redraw() {
    if (!t()) return
    if (owner && owner !== t()) {
      draft = drag = temporary = hover = null
      selected.clear()
    }
    owner = t()
    const tool = host.tool()
    const show =
      draft ||
      temporary ||
      tool === 'direct' ||
      host.page() === 'paths' ||
      (shapeTools.includes(tool) && focus() === 'layer')
    overlay.hidden = !show
    if (!show) return
    const rect = viewport.getBoundingClientRect(),
      paperRect = paper.getBoundingClientRect()
    const dpr = Math.min(2, devicePixelRatio || 1)
    const z = t().zoom,
      dx = paperRect.left - rect.left,
      dy = paperRect.top - rect.top
    const w = Math.round(rect.width * dpr),
      h = Math.round(rect.height * dpr)
    if (overlay.width !== w || overlay.height !== h) {
      overlay.width = w
      overlay.height = h
    }
    const g = overlay.getContext('2d')
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, w, h)
    g.setTransform(dpr * z, 0, 0, dpr * z, dpr * dx, dpr * dy)
    const list = temporary || (!draft ? paths() : style.operation === 'new' ? [] : paths())
    if (list.length) drawLines(g, list, z, selected, tool === 'direct')
    if (draft) {
      drawLines(g, [draft], z, selected, true)
      if (hover && !drag && draft.knots.length) {
        const k = draft.knots.at(-1).points
        g.beginPath()
        g.moveTo(k[2], k[3])
        g.bezierCurveTo(k[4], k[5], ...hover, ...hover)
        g.lineWidth = 1.2 / z
        g.strokeStyle = '#77d8ff'
        g.setLineDash([4 / z, 3 / z])
        g.stroke()
        g.setLineDash([])
      }
    }
  }
  function clear() {
    if (drag && viewport.hasPointerCapture(drag.pid)) viewport.releasePointerCapture(drag.pid)
    cancelAnimationFrame(anim)
    drag = temporary = draft = hover = null
    selected.clear()
    paint()
    redraw()
  }
  function changeTool(tool) {
    if (host.tool() !== tool) {
      clear()
      if (tool === 'direct' && host.page() !== 'paths') t().pathFocus = active().vectorMask ? 'layer' : 'work'
    }
    if (tool === 'rect') style.kind = 'rectangle'
    if (tool === 'ellipse') style.kind = 'ellipse'
  }
  function make(geometry, open = false) {
    const operation = style.operation
    const add = operation !== 'new'
    if (mode() === 'path')
      return { op: 'path', action: 'work', ...geometry, append: add, operation: add ? operation : 'combine' }
    if (mode() === 'pixel' && ['rectangle', 'ellipse'].includes(geometry.kind)) {
      const { kind, x, y, width, height } = geometry
      return {
        op: kind === 'rectangle' ? 'rect' : 'ellipse',
        x, y, width, height,
        color: paintColor(t().doc),
        ...(kind === 'ellipse' && { antialias: style.antialias }),
      }
    }
    if (add) {
      check(active().vectorMask, '请先选择带路径的图层，或将路径运算切回「新建图层」')
      return {
        op: active().vectorFill ? 'editShape' : 'vectorMask',
        id: t().id,
        ...geometry,
        append: true,
        operation,
      }
    }
    const line = open
    return {
      op: 'shape',
      ...geometry,
      color: paintColor(t().doc, 'fg', false),
      fillEnabled: style.fill && !line,
      strokeWidth: line ? style.width || 2 : style.width,
      strokeColor: line && !style.width ? paintColor(t().doc, 'fg', false) : style.stroke,
    }
  }
  function finishShape(geometry, open = false) {
    const op = make(geometry, open)
    t().pathFocus = op.op === 'path' ? 'work' : 'layer'
    if (op.op === 'path') setPage('paths')
    apply(op, op.op === 'path' ? '绘制工作路径' : '绘制' + (shapeLabels[geometry.kind] || '形状'))
  }
  function edit(list) {
    const key = focus()
    if (key === 'layer')
      return { op: active().vectorFill ? 'editShape' : 'vectorMask', id: t().id, paths: list, kind: 'path' }
    if (key === 'work') return { op: 'path', action: 'work', paths: list }
    check(typeof key === 'number', '请先选择路径')
    return { op: 'path', action: 'update', index: key, paths: list }
  }
  function commit(list, label) {
    check(list.length, '请保留至少一条有效的路径，或在路径面板删除整条路径')
    apply(edit(list), label)
  }
  function preview(action) {
    cancelAnimationFrame(anim)
    anim = requestAnimationFrame(() => {
      if (!drag || !temporary) return
      try {
        const op = action()
        if (op.op === 'path') return
        const copy = snapshot(t().doc)
        applyOperation(copy, op)
        paint(copy)
      } catch {
        paint()
      }
    })
  }
  function finishPen(close) {
    check(draft && draft.knots.length >= 2, '请至少设置两个锚点')
    const paths = [{ ...draft, open: !close }]
    finishShape({ kind: 'path', paths }, !close)
    draft = hover = null
    selected.clear()
    refresh()
  }
  function removeAnchors() {
    check(selected.size, '请先选择锚点')
    const list = shortCurve(paths(), selected)
    commit(list, '删除锚点')
    selected.clear()
    redraw()
  }
  function convert() {
    check(selected.size, '请选择锚点')
    const list = paths().map((path, i) => ({
      ...path,
      knots: path.knots.map((k, j) => {
        if (!selected.has(i + '/' + j)) return k
        const [a, b, x, y, c, d] = k.points
        if (a !== x || b !== y || c !== x || d !== y) return anchor(x, y)
        const n = path.knots.length,
          prev = path.knots[(j + n - 1) % n].points,
          next = path.knots[(j + 1) % n].points
        const dx = (next[2] - prev[2]) / 6,
          dy = (next[3] - prev[3]) / 6
        return { linked: true, points: [x - dx, y - dy, x, y, x + dx, y + dy] }
      }),
    }))
    commit(list, '转换平滑点与角点')
  }
  function addKnot(hit) {
    const { i, j, t: p } = hit
    const list = paths().slice()
    list[i] = insertAnchor(list[i], j, cap(p, 0.001, 0.999))
    selected.clear()
    selected.add(i + '/' + (j + 1))
    commit(list, '添加锚点')
  }
  function down(e, tool) {
    const [x, y] = coords(e),
      tab = t(),
      z = tab.zoom
    const start = { tool, pid: e.pointerId, x, y }
    if (tool === 'pen') {
      if (draft?.knots.length >= 2) {
        const p = draft.knots[0].points
        if (Math.hypot(p[2] - x, p[3] - y) * z < 9) return finishPen(true)
        const last = draft.knots.at(-1).points
        if (Math.hypot(last[2] - x, last[3] - y) * z < 4) return finishPen(false)
      }
      if (!draft) draft = { open: true, knots: [], fillRule: 'even-odd' }
      draft.knots.push(anchor(x, y))
      selected.clear()
      selected.add('0/' + (draft.knots.length - 1))
      hover = null
    } else if (tool === 'direct') {
      let list = paths()
      let hit = nearby(list, x, y, z)
      const segment = !hit && nearCurve(list, x, y, z)
      if (!hit && segment && e.altKey) return addKnot(segment)
      if (!hit && !segment) {
        const target = host.hit(x, y)
        if (target?.vectorMask && target.id !== tab.id) {
          host.select(target.id)
          tab.pathFocus = 'layer'
          list = paths()
        } else {
          selected.clear()
          redraw()
          return
        }
      }
      if (hit && e.altKey && hit.key === 2) {
        selected.clear()
        selected.add(hit.i + '/' + hit.j)
        return convert()
      }
      if (hit && style.direct === 'anchors') {
        const tag = hit.i + '/' + hit.j
        if (e.shiftKey && selected.has(tag)) {
          selected.delete(tag)
          return redraw()
        }
        if (!e.shiftKey && !selected.has(tag)) selected.clear()
        selected.add(tag)
        start.hit = hit
      } else {
        selected.clear()
        const index = segment?.i ?? hit?.i
        list.forEach((p, i) => {
          if (index == null || i === index) p.knots.forEach((k, j) => selected.add(i + '/' + j))
        })
      }
      start.original = list
    }
    viewport.setPointerCapture(e.pointerId)
    drag = start
    redraw()
  }
  function move(e) {
    const [x, y] = coords(e)
    if (!drag) {
      if (draft && host.tool() === 'pen') {
        hover = [x, y]
        redraw()
      }
      return
    }
    if (drag.pid !== e.pointerId) return
    const dx = x - drag.x,
      dy = y - drag.y
    if (drag.tool === 'pen') {
      const { x: cx, y: cy } = drag
      draft.knots[draft.knots.length - 1] = e.altKey
        ? { linked: false, points: [cx, cy, cx, cy, x, y] }
        : { linked: true, points: [cx - dx, cy - dy, cx, cy, x, y] }
    } else if (drag.tool === 'direct') {
      const hit = drag.hit
      temporary = drag.original.map((p, i) => ({
        ...p,
        knots: p.knots.map((k, j) => {
          if (hit && hit.key !== 2)
            return hit.i === i && hit.j === j ? withAnchor(k, hit.key, x, y, e.altKey) : k
          if (!selected.has(i + '/' + j)) return k
          return withAnchor(k, 2, k.points[2] + dx, k.points[3] + dy)
        }),
      }))
      if (focus() === 'layer') preview(() => edit(temporary))
    } else {
      let w = dx,
        h = dy
      const kind = style.kind
      if (e.shiftKey && kind === 'line') {
        const step = Math.PI / 4,
          angle = Math.round(Math.atan2(h, w) / step) * step,
          r = Math.hypot(w, h)
        w = r * Math.cos(angle)
        h = r * Math.sin(angle)
      } else if (e.shiftKey) {
        const side = Math.max(Math.abs(w), Math.abs(h))
        w = Math.sign(w || 1) * side
        h = Math.sign(h || 1) * side
      }
      const x1 = Math.round(drag.x - (e.altKey ? w : 0)),
        y1 = Math.round(drag.y - (e.altKey ? h : 0)),
        x2 = Math.round(drag.x + w),
        y2 = Math.round(drag.y + h)
      const geometry =
        kind === 'line'
          ? { kind, x: x1, y: y1, x2, y2,
              lineWeight: style.lineWeight,
              arrowStart: style.arrowStart,
              arrowEnd: style.arrowEnd }
          : {
              kind,
              x: Math.min(x1, x2),
              y: Math.min(y1, y2),
              width: Math.abs(x2 - x1),
              height: Math.abs(y2 - y1),
              radius: style.radius,
              sides: style.sides,
            }
      if (kind === 'line' ? x1 === x2 && y1 === y2 : !geometry.width || !geometry.height) {
        temporary = drag.geometry = null
        paint()
        redraw()
        return
      }
      drag.geometry = geometry
      temporary = makeGeometry(t().doc, geometry).vectorMask.paths
      preview(() => make(geometry))
    }
    redraw()
  }
  function up(e) {
    if (!drag || drag.pid !== e.pointerId) return false
    const a = drag,
      list = temporary
    drag = null
    temporary = null
    cancelAnimationFrame(anim)
    if (viewport.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId)
    try {
      if (e.type === 'pointercancel') {
        if (a.tool === 'pen') draft?.knots.pop()
        return true
      }
      if (a.tool === 'direct' && list) commit(list, '编辑路径锚点')
      if (a.geometry) finishShape(a.geometry)
    } finally {
      paint()
      redraw()
    }
    return true
  }
  function keyboard(e) {
    const key = e.key.toLowerCase()
    const pen = host.tool() === 'pen' && draft
    const direct = host.tool() === 'direct'
    if (!pen && !direct && !drag) return false
    if (key === 'escape') {
      clear()
      return true
    }
    if (pen && key === 'enter') {
      finishPen(e.shiftKey)
      return true
    }
    if (
      (key === 'backspace' || key === 'delete' || (pen && (e.ctrlKey || e.metaKey) && key === 'z')) &&
      !e.altKey
    ) {
      if (pen) {
        draft.knots.pop()
        if (!draft.knots.length) draft = null
        selected.clear()
        redraw()
      } else if (direct) removeAnchors()
      return true
    }
    if (direct && selected.size && key.startsWith('arrow')) {
      const step = e.shiftKey ? 10 : 1,
        dx = key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0,
        dy = key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0
      const list = paths().map((p, i) => ({
        ...p,
        knots: p.knots.map((k, j) =>
          selected.has(i + '/' + j) ? withAnchor(k, 2, k.points[2] + dx, k.points[3] + dy) : k,
        ),
      }))
      commit(list, '微移锚点')
      return true
    }
    return false
  }

  function bar(tool) {
    const layers = active()
    const button = (key, label) => btn('path-' + key, null, label, label)
    if (tool === 'direct')
      return `<select aria-label="路径选择模式" data-style="direct">${options({ anchors: '直接选择', shape: '路径选择' }, style.direct)}</select>
     ${button('convert', '转换锚点')}${button('removeAnchors', '删除锚点')}${line}
     ${button('mask', '矢量蒙版')}${button('save', '存储路径')}<span class="hint">⌥ 单击线段添加锚点 · Shift 多选</span>`
    const pen = tool === 'pen',
      pixel = mode() === 'pixel'
    const choices = { ...targetModes }
    if (pen || !['rectangle', 'ellipse'].includes(style.kind)) delete choices.pixel
    const add = mode() === 'path' ? { ...opNames, new: '新工作路径' } : opNames
    const config = pen
      ? ''
      : `<select aria-label="形状类型" data-style="kind">${options(presets, style.kind)}</select>`
    const paints =
      mode() === 'path'
        ? ''
        : `<label>${!pixel ? `<input type="checkbox" aria-label="启用填充" data-style="fill" ${style.fill ? 'checked' : ''}>` : ''}填充 ${btn('foreColor', null, '形状颜色', `<i class="dot" style="background:${ink.fg}"></i>`)}</label>` +
          (pixel
            ? style.kind === 'ellipse'
              ? `<label><input type="checkbox" data-style="antialias" ${style.antialias ? 'checked' : ''}>消除锯齿</label>`
              : ''
            : `<label>描边 <input type="color" data-style="stroke" aria-label="描边颜色" value="${style.stroke}"></label><label><input type="number" data-style="width" min="0" max="4096" step="any" value="${style.width}" aria-label="描边宽度"> px</label>`)
    const params =
      !pen && style.kind === 'line'
        ? `<label>粗细 <input aria-label="线身粗细" type="number" data-style="lineWeight" min="0.001" max="4096" step="any" value="${style.lineWeight}"> px</label>
           <label><input type="checkbox" data-style="arrowStart" ${style.arrowStart ? 'checked' : ''}>起点箭头</label>
           <label><input type="checkbox" data-style="arrowEnd" ${style.arrowEnd ? 'checked' : ''}>终点箭头</label>`
        : !pen && style.kind === 'rectangle' && !pixel
        ? `<label>圆角 <input aria-label="圆角半径" type="number" data-style="radius" min="0" max="16384" value="${style.radius}"></label>`
        : !pen && ['star', 'polygon'].includes(style.kind)
          ? `<label>边数 <input aria-label="边数" type="number" data-style="sides" min="3" max="1024" value="${style.sides}"></label>`
          : ''
    return (
      config +
      `<select aria-label="绘制模式" data-style="${pen ? 'penMode' : 'mode'}">${options(choices, mode())}</select>` +
      paints +
      params +
      (pixel
        ? ''
        : `<select aria-label="路径运算" data-style="operation">${options(add, style.operation)}</select>`) +
      (pen
        ? button('finish', '完成') +
          button('close', '闭合') +
          button('cancel', '取消') +
          '<span class="hint">拖动拉出手柄 · Enter 开放路径</span>'
        : layers.vectorFill
          ? button('edit', '形状属性')
          : '<span class="hint">Shift 等比 · ⌥ 从中心绘制</span>')
    )
  }
  function bind() {
    $('#context')
      .querySelectorAll('[data-style]')
      .forEach((e) => {
        e.onchange = () => {
          const k = e.dataset.style
          style[k] =
            e.type === 'checkbox' ? e.checked : e.type === 'number' ? cap(+e.value, +e.min, +e.max) : e.value
          if (k === 'kind' && !['rectangle', 'ellipse'].includes(style.kind) && style.mode === 'pixel')
            style.mode = 'shape'
          if (k === 'mode' || k === 'penMode') style.operation = 'new'
          if (k === 'stroke' && !style.width) style.width = 1
          if (k === 'kind' || k === 'mode' || k === 'penMode' || k === 'stroke') host.context()
        }
      })
  }
  function panel(stack) {
    const tab = t(),
      d = tab.doc,
      l = active()
    const items = []
    if (d.workPath) items.push(['work', '工作路径', d.workPath])
    if (l.vectorMask) items.push(['layer', l.name + ' · 矢量蒙版', l.vectorMask])
    for (const [i, v] of (d.savedPaths || []).entries()) items.push([i, v.name, v])
    stack.innerHTML = `<div class="pathHeader"><span>${items.length} 条路径</span>${btn('path-clip', null, '剪贴路径设置', '剪贴路径…')}</div>
    <div id="rows" class="pathRows">${items.map(([k, name, v], i) => `<div data-action="path-pick:${k}" class="pathItem ${focus() === k ? 'active' : ''}" data-path="${k}" title="${escape(name)}"><canvas width="88" height="70" data-index="${i}"></canvas><div><strong>${escape(name)}</strong><small>${v.paths.length} 条子路径 · ${v.paths.reduce((n, p) => n + p.knots.length, 0)} 个锚点</small></div>${d.clippingPath?.name === name ? icon('Scissors', 14) : ''}</div>`).join('') || '<div class="pathEmpty">按 P 开始绘制工作路径。<br>拖动可设置曲线手柄，回到起点可闭合路径。</div>'}</div>
    <div class="pathActions">${btn('path-shape', 'SquareRoundCorner', '从路径创建形状')}${btn('path-stroke', 'Brush', '描边为新形状')}${btn('path-mask', 'SquarePlus', '添加矢量蒙版')}${btn('path-text', 'Type', '沿路径添加文字')}${btn('path-save', 'Save', '存储路径')}${btn('path-new', 'PenTool', '使用钢笔新建路径')}${btn('path-remove', 'Trash2', '删除路径')}</div>`
    stack.querySelectorAll('[data-index]').forEach((c) => drawThumb(c, d, items[+c.dataset.index][2].paths))
    stack.querySelectorAll('[data-path]').forEach(
      (row) =>
        (row.ondblclick = () => {
          if (row.dataset.path === 'layer') run('maskOptions')
          else run(row.dataset.path === 'work' ? 'save' : 'rename')
        }),
    )
    redraw()
  }
  function textOnPath() {
    const first = paths()[0]
    check(first && first.knots.length > 1, '请先选择路径')
    const [x, y] = first.knots[0].points.slice(2, 4)
    const points = []
    for (let j = 0; j < first.knots.length - Number(first.open); j++) {
      for (const p of segmentPoints(first, j)) points.push(p[0] - x, p[1] - y)
    }
    host.editText(null, x, y, { path: { points }, text: '沿路径排列的文字' }, 'transform')
  }
  function run(action) {
    const tab = t(),
      doc = tab.doc,
      l = active(),
      key = focus()
    const panelOptions = { doc, paint, apply, ink, download: host.download }
    const path = paths()
    if (action.startsWith('pick:')) {
      const id = action.slice(5)
      selected.clear()
      tab.pathFocus = ['work', 'layer'].includes(id) ? id : +id
      setTool('direct')
      return refresh()
    }
    switch (action) {
      case 'show':
        setPage('paths')
        refresh()
        return
      case 'edit':
        return shapePanel({ ...panelOptions, layer: l })
      case 'fill':
        return shapePanel({ ...panelOptions, kind: 'fill' })
      case 'maskOptions':
        check(l.vectorMask, '当前图层没有矢量蒙版')
        return shapePanel({ ...panelOptions, layer: l, tab: 'mask' })
      case 'editPoints':
        check(l.vectorMask, '当前图层没有矢量蒙版')
        tab.pathFocus = 'layer'
        setTool('direct')
        refresh()
        return
      case 'finish':
        return finishPen(false)
      case 'close':
        return finishPen(true)
      case 'cancel':
        return clear()
      case 'convert':
        return convert()
      case 'removeAnchors':
        return removeAnchors()
      case 'new':
        style.penMode = 'path'
        style.operation = 'new'
        clear()
        setTool('pen')
        toast('单击设置锚点，拖动设置曲线手柄。')
        return
      case 'save':
      case 'rename': {
        check(path.length, '请先选择要存储的路径')
        const index = doc.savedPaths?.length || 0
        const rename = action === 'rename'
        check(!rename || typeof key === 'number', '请先存储路径')
        const source =
          key === 'layer' ? { id: l.id } : key === 'work' ? { sourcePath: -1 } : { sourcePath: key }
        return showDialog(
          rename ? '重命名路径' : '存储路径',
          field(
            '名称',
            'name',
            rename ? current().name : '路径 ' + (index + 1),
            'text',
            'maxlength="255" autofocus',
          ),
          '确定',
          (v) => {
            apply(
              { op: 'path', action, ...(rename ? { index: key } : source), name: v.name },
              rename ? '重命名路径' : '存储路径',
            )
            tab.pathFocus = rename ? key : index
            setPage('paths')
            refresh()
          },
        )
      }
      case 'clip': {
        const items = Object.fromEntries((doc.savedPaths || []).map((p, i) => [String(i), p.name]))
        check(Object.keys(items).length, '请先存储路径，再指定剪贴路径')
        const at = (doc.savedPaths || []).findIndex((p) => p.name === doc.clippingPath?.name)
        return showDialog(
          '剪贴路径',
          `<label class="field"><span>路径</span><select name="path">${options({ ...items, '-1': '无' }, String(at >= 0 ? at : typeof key === 'number' ? key : -1))}</select></label>` +
            field(
              '平滑度',
              'flatness',
              doc.clippingPath?.flatness ?? 0,
              'number',
              'step="any" min="0" max="100"',
            ) +
            '<div class="note">指定印刷剪贴路径。0 表示使用默认平滑度。</div>',
          '确定',
          (v) =>
            apply(
              {
                op: 'path',
                action: v.path === '-1' ? 'unclip' : 'clip',
                index: +v.path,
                flatness: +v.flatness,
              },
              '设置剪贴路径',
            ),
        )
      }
      case 'mask': {
        const body =
          tab.selection && key == null
            ? { kind: 'rectangle', ...tab.selection }
            : path.length
              ? { paths: path }
              : null
        check(body, '请先在路径面板选取路径或建立矩形选区')
        if (key === 'layer' && l.vectorMask) return run('maskOptions')
        apply({ op: 'vectorMask', id: l.id, ...body }, '添加矢量蒙版')
        tab.pathFocus = 'layer'
        setPage('layers')
        refresh()
        return
      }
      case 'removeMask':
        return apply({ op: 'vectorMask', action: 'remove', id: l.id }, '删除矢量蒙版')
      case 'remove': {
        if (key === 'layer') return run('removeMask')
        check(key != null, '请选择路径')
        apply(
          {
            op: 'path',
            action: key === 'work' ? 'clear' : 'remove',
            index: key === 'work' ? undefined : key,
          },
          '删除路径',
        )
        tab.pathFocus = null
        selected.clear()
        refresh()
        return
      }
      case 'shape':
      case 'stroke': {
        check(path.length, '请先选取路径')
        apply(
          {
            op: 'shape',
            kind: 'path',
            paths: path,
            color: paintColor(tab.doc, 'fg', false),
            fillEnabled: action === 'shape',
            strokeColor: paintColor(tab.doc, 'fg', false),
            strokeWidth: action === 'shape' ? 0 : style.width || 2,
          },
          action === 'shape' ? '从路径建立形状' : '描边路径',
        )
        tab.pathFocus = 'layer'
        setPage('layers')
        refresh()
        return
      }
      case 'text':
        return textOnPath()
      default:
        throw Error('未知路径操作')
    }
  }
  return {
    bar,
    presetName: () => presets[style.kind],
    bind,
    down,
    move,
    up,
    keyboard,
    panel,
    run,
    redraw,
    clear,
    changeTool,
    handling: () => !!drag,
    editing: () => !!draft,
    double(e) {
      if (host.tool() === 'direct') {
        const [x, y] = coords(e),
          hit = nearCurve(paths(), x, y, t().zoom)
        if (hit && !nearby(paths(), x, y, t().zoom)) addKnot(hit)
      }
    },
  }
}
