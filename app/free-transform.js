import { applyOperation, snapshot } from '../core/document.js'
import { check } from '../core/surface.js'
import {
  affineQuad,
  rectangleQuad,
  quadBounds,
  quadForChange,
  checkedQuad,
  homography,
  project,
  inverseMatrix,
} from '../core/projective.js'
import { warpTypes } from '../core/deformation.js'
import { btn, options, escape, line } from './ui.js'
import { icon } from './icons.js'

const warps = Object.fromEntries(
  warpTypes.map((k, i) => [
    k,
    [
      '无变形',
      '扇形',
      '下弧',
      '上弧',
      '拱形',
      '凸起',
      '下贝壳',
      '上贝壳',
      '旗帜',
      '波浪',
      '鱼形',
      '上升',
      '鱼眼',
      '膨胀',
      '挤压',
      '扭转',
      '自定网格',
      '圆柱',
    ][i],
  ]),
)
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
const corner = (q, i) => q.slice(2 * i, 2 * i + 2)
const center = (q) => mid(mid(corner(q, 0), corner(q, 2)), mid(corner(q, 1), corner(q, 3)))
const move = (q, dx, dy) => q.map((v, i) => v + (i % 2 ? dy : dx))
const round = (v) => +v.toFixed(2)
const unit = (key, label) =>
  `<label>${label}<input aria-label="${label}" name="${key}" type="number" step="any"></label>`
const distance = ([x, y], [a, b]) => Math.hypot(x - a, y - b)
const angle = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0])
const opposite = (n, step = 2) => (n + step) % 4
function handles(q) {
  const pts = [0, 1, 2, 3].map((i) => corner(q, i))
  return pts.concat(pts.map((a, i) => mid(a, pts[opposite(i, 1)])))
}
function rotate(q, theta) {
  const [x, y] = center(q),
    cs = Math.cos(theta),
    sn = Math.sin(theta)
  return affineQuad(q, [cs, sn, -sn, cs, x - cs * x + sn * y, y - sn * x - cs * y])
}
function dragShape(a, b, e, linked, distort, allowPerspective) {
  const { kind, index: i, point: start, q } = a
  const dx = b[0] - start[0],
    dy = b[1] - start[1]
  if (kind === 'inside') return move(q, dx, dy)
  if (kind === 'rotate') {
    const p = center(q)
    let radians = angle(p, b) - angle(p, start)
    if (e.shiftKey) radians = (Math.round((radians * 12) / Math.PI) * Math.PI) / 12
    return rotate(q, radians)
  }
  if (allowPerspective && (distort || e.ctrlKey || e.metaKey)) {
    const moved = i < 4 ? [i] : [i - 4, (i - 3) % 4]
    return q.map((v, k) => {
      const j = Math.floor(k / 2),
        sign = moved.includes(j) ? 1 : e.altKey && moved.includes(opposite(j)) ? -1 : 0
      return v + sign * (k % 2 ? dy : dx)
    })
  }
  const angle0 = angle(corner(q, 0), corner(q, 1))
  const local = rotate(q, -angle0)
  const c = Math.cos(angle0),
    s = Math.sin(angle0)
  const points = handles(local)
  const fixed = e.altKey ? center(local) : points[i < 4 ? opposite(i) : 4 + opposite(i - 4)]
  const w = points[i][0] - fixed[0],
    h = points[i][1] - fixed[1]
  let sx = Math.abs(w) < 1e-5 || i === 4 || i === 6 ? 1 : 1 + (dx * c + dy * s) / w
  let sy = Math.abs(h) < 1e-5 || i === 5 || i === 7 ? 1 : 1 + (-dx * s + dy * c) / h
  if (i < 4 && linked !== e.shiftKey) sx = sy = Math.abs(sx - 1) > Math.abs(sy - 1) ? sx : sy
  const pivot = e.altKey ? center(q) : handles(q)[i < 4 ? opposite(i) : 4 + opposite(i - 4)]
  return local.map((v, k) => {
    const j = k - (k % 2),
      x = (local[j] - fixed[0]) * sx,
      y = (local[j + 1] - fixed[1]) * sy
    return k % 2 ? pivot[1] + x * s + y * c : pivot[0] + x * c - y * s
  })
}
function gridFor(p) {
  const w = p.warp,
    m = w?.customEnvelopeWarp?.meshPoints
  const columns = w?.deformNumCols || 4,
    rows = w?.deformNumRows || 4
  const points =
    m?.map((pt) => [pt.x, pt.y]) ||
    Array.from({ length: 16 }, (_, i) => [((i % 4) * p.width) / 3, (Math.floor(i / 4) * p.height) / 3])
  return { columns, rows, points }
}

export function freeTransform({
  tab,
  layer,
  paint,
  apply,
  canvas,
  paper,
  viewport,
  initial,
  command,
  allowPerspective = true,
  showInterpolation = false,
}) {
  check(!layer.locked && !layer.protected?.position, '此图层的位置已锁定')
  const obj = layer.placedLayer
  const base =
    initial ||
    obj?.nonAffineTransform ||
    obj?.transform ||
    rectangleQuad(layer.left, layer.top, layer.canvas.width, layer.canvas.height)
  const canWarp = !!obj && !!canvas && !!obj.width && !!obj.height
  const title = `<strong>${icon('Scan', 16)}自由变换</strong>`
  const controls =
    unit('x', 'X') +
    unit('y', 'Y') +
    line +
    unit('width', '宽') +
    `<label title="约束比例"><input type="checkbox" name="linked" checked>等比</label>` +
    unit('height', '高') +
    unit('rotation', '角度') +
    btn('flipX', 'FlipHorizontal2', '水平翻转') +
    btn('flipY', 'FlipVertical2', '垂直翻转')
  const box = document.createElement('dialog')
  box.className = 'transformModal'
  box.innerHTML = `<canvas></canvas>
  <div class="transformBar">${title}${line}${controls}${line}
    ${showInterpolation ? '<select name="interpolation" aria-label="插值"><option value="bicubic">两次立方</option><option value="bilinear">两次线性</option><option value="area">面积平均</option><option value="nearest">邻近</option></select>' : ''}
    ${allowPerspective ? '<label><input name="distort" type="checkbox">扭曲</label>' : ''}
    ${canWarp ? `<select aria-label="变形样式" name="warp">${options({ original: '保留原变形', ...warps }, obj.warp?.style && obj.warp.style !== 'none' ? 'original' : 'none')}</select><label data-bend>弯曲<input type="number" name="bend" value="${+obj.warp?.value || 0}" step="1" min="-100" max="100"></label>` : ''}
    <span class="grow"></span><div class="transformConfirm">${btn('reset', 'RotateCcw', '复位')}${btn('dismiss', 'X', '取消 Esc')}${btn('commit', 'Check', '确认 Enter')}</div>
  </div><div class="transformNote"></div>`
  document.body.append(box)
  const find = (k) => box.querySelector('[name="' + k + '"]'),
    field = (k) => find(k)?.checked
  const overlay = box.querySelector('canvas'),
    g = overlay.getContext('2d')
  const note = box.querySelector('.transformNote')
  let q = [...base],
    drag,
    frame,
    mesh,
    warp,
    warning
  const scale = () => tab.zoom
  const screen = ([x, y]) => {
    const r = paper.getBoundingClientRect()
    return [x * scale() + r.left, y * scale() + r.top]
  }
  const coord = (e) => {
    const r = paper.getBoundingClientRect()
    return [(e.clientX - r.left) / scale(), (e.clientY - r.top) / scale()]
  }
  const op = () =>
    command
      ? command(q, find('interpolation')?.value)
      : { op: 'smartTransform', id: layer.id, quad: q, canvas, warp }
  const style = () => find('warp')?.value
  const expected = () =>
    mesh
      ? '拖动网格点变形 · Enter 应用 · Esc 取消'
      : (obj && !canvas ? '外部原件未加载，预览使用缓存 · ' : '') +
        '边框内移动 · 框外旋转 · ⌥ 从中心缩放' +
        (allowPerspective ? ' · ⌘ 拖动角点调整透视' : '')
  function notice(msg) {
    warning = !!msg
    note.classList.toggle('error', warning)
    note.textContent = msg || expected()
  }
  function draw() {
    const r = viewport.getBoundingClientRect(),
      dpr = Math.min(2, window.devicePixelRatio)
    const w = Math.round(innerWidth * dpr),
      h = Math.round(innerHeight * dpr)
    if (overlay.width !== w || overlay.height !== h) {
      overlay.width = w
      overlay.height = h
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, innerWidth, innerHeight)
    g.save()
    g.beginPath()
    g.rect(r.left, r.top, r.width, r.height)
    g.clip()
    const points = handles(q).map(screen),
      c = screen(center(q))
    function marker([x, y], side = 7, fill = '#fff') {
      g.fillStyle = fill
      g.fillRect(x - side / 2, y - side / 2, side, side)
      g.strokeStyle = '#18639c'
      g.lineWidth = 1
      g.strokeRect(x - side / 2, y - side / 2, side, side)
    }
    g.beginPath()
    for (const [x, y] of points.slice(0, 4)) g.lineTo(x, y)
    g.closePath()
    g.strokeStyle = '#111e30b8'
    g.lineWidth = 3
    g.stroke()
    g.strokeStyle = '#82cfff'
    g.lineWidth = 1.6
    g.stroke()
    if (mesh) {
      const { columns, rows } = mesh
      const screenPts = gridPoints().map(screen)
      g.lineWidth = 1
      g.strokeStyle = '#85d5ffdd'
      for (let i = 0; i < screenPts.length; i++) {
        g.beginPath()
        if (i % columns) {
          g.moveTo(...screenPts[i - 1])
          g.lineTo(...screenPts[i])
        }
        if (i >= columns) {
          g.moveTo(...screenPts[i - columns])
          g.lineTo(...screenPts[i])
        }
        g.stroke()
      }
      for (let i = 0; i < rows * columns; i++)
        marker(screenPts[i], i % 3 ? 6 : 8, i === drag?.index ? '#71b7ff' : '#fff')
    } else {
      g.beginPath()
      g.moveTo(c[0] - 6, c[1])
      g.lineTo(c[0] + 6, c[1])
      g.moveTo(c[0], c[1] - 6)
      g.lineTo(c[0], c[1] + 6)
      g.lineWidth = 1.3
      g.stroke()
      points.forEach((pt) => marker(pt))
    }
    g.restore()
  }
  function gridPoints() {
    const m = homography(q)
    return mesh.points.map(([x, y]) => project(m, x / obj.width, y / obj.height))
  }
  function sync() {
    const dims = quadBounds(q)
    dims.rotation = (angle(corner(q, 0), corner(q, 1)) * 180) / Math.PI
    for (const k of Object.keys(dims)) find(k).value = round(dims[k])
    if (canWarp) box.querySelector('[data-bend]').hidden = ['original', 'none', 'custom'].includes(style())
    draw()
  }
  function preview() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (!box.open) return
      try {
        const copy = snapshot(tab.doc)
        applyOperation(copy, op())
        paint(copy)
        notice()
      } catch (e) {
        notice(e.message)
      }
    })
  }
  function choose(target) {
    let h = mesh ? gridPoints() : handles(q),
      dist = 11 / scale(),
      index = -1
    for (const [i, p] of h.entries()) {
      const delta = distance(p, target)
      if (delta < dist) {
        index = i
        dist = delta
      }
    }
    if (index >= 0) return { index, kind: mesh ? 'mesh' : 'handle' }
    const s = project(inverseMatrix(homography(q)), ...target)
    return { kind: s.every((n) => n >= 0 && n <= 1) ? 'inside' : 'rotate' }
  }
  function update(next) {
    try {
      q = checkedQuad(next)
      sync()
      preview()
    } catch (e) {
      notice(e.message)
    }
  }
  function finish() {
    try {
      apply(op(), '自由变换')
      box.close()
    } catch (e) {
      notice(e.message)
    }
  }
  overlay.onpointerdown = (e) => {
    if (e.button !== 0) return
    const point = coord(e)
    drag = { point, q: [...q], ...choose(point), pid: e.pointerId }
    overlay.setPointerCapture(e.pointerId)
  }
  overlay.onpointermove = (e) => {
    const xy = coord(e)
    if (!drag) {
      const { kind, index } = choose(xy)
      overlay.style.cursor =
        kind === 'mesh'
          ? 'crosshair'
          : kind === 'inside'
            ? 'move'
            : kind === 'rotate'
              ? 'alias'
              : [
                  'nwse-resize',
                  'nesw-resize',
                  'nwse-resize',
                  'nesw-resize',
                  'ns-resize',
                  'ew-resize',
                  'ns-resize',
                  'ew-resize',
                ][index]
    } else if (drag.pid === e.pointerId) {
      if (drag.kind === 'mesh') {
        const [x, y] = project(inverseMatrix(homography(q)), ...xy)
        mesh.points[drag.index] = [x * obj.width, y * obj.height]
        warp = { ...mesh, style: 'custom' }
        draw()
        preview()
      } else
        update(
          dragShape(drag, xy, e, field('linked'), allowPerspective && field('distort'), allowPerspective),
        )
    }
  }
  overlay.onpointerup = overlay.onpointercancel = (e) => {
    if (e.type === 'pointercancel' && drag) update(drag.q)
    drag = null
    if (overlay.hasPointerCapture(e.pointerId)) overlay.releasePointerCapture(e.pointerId)
  }
  overlay.ondblclick = finish
  box.onchange = (e) => {
    const key = e.target.name,
      v = +e.target.value
    if (key === 'interpolation') return preview()
    if (key === 'linked' || key === 'distort') return
    const dims = quadBounds(q)
    if (key === 'warp' || key === 'bend') {
      mesh = style() === 'custom' ? gridFor(obj) : undefined
      if (style() === 'original') {
        warp = undefined
        sync()
        preview()
        return
      }
      if (key === 'warp' && style() !== 'none' && +find('bend').value === 0) find('bend').value = 25
      warp = mesh ? { ...mesh, style: 'custom' } : { style: style(), bend: +find('bend').value }
      sync()
      preview()
      return
    }
    if (key === 'rotation') return update(rotate(q, (v * Math.PI) / 180 - angle(corner(q, 0), corner(q, 1))))
    const change = { [key]: v }
    if (field('linked') && key === 'width') change.height = (v * dims.height) / dims.width
    if (field('linked') && key === 'height') change.width = (v * dims.width) / dims.height
    try {
      update(quadForChange(q, change))
    } catch (e) {
      notice(e.message)
      sync()
    }
  }
  box.onclick = (e) => {
    const key = e.target.closest('[data-action]')?.dataset.action
    if (key === 'commit') finish()
    if (key === 'dismiss') box.close()
    if (key === 'reset') {
      if (canWarp) {
        find('warp').value = obj.warp?.style && obj.warp.style !== 'none' ? 'original' : 'none'
        find('bend').value = obj.warp?.value || 0
      }
      warp = undefined
      mesh = undefined
      update(base)
    }
    if (key === 'flipX' || key === 'flipY') update(quadForChange(q, { [key]: true }))
  }
  box.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      if (e.target.matches('input')) e.target.blur()
      finish()
    } else if (e.key.startsWith('Arrow') && !e.target.matches('input,select')) {
      const n = e.shiftKey ? 10 : 1
      e.preventDefault()
      update(
        move(
          q,
          e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0,
          e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0,
        ),
      )
    }
  }
  const observe = new ResizeObserver(draw)
  box.onclose = () => {
    cancelAnimationFrame(frame)
    observe.disconnect()
    box.remove()
    paint()
  }
  box.showModal()
  overlay.tabIndex = 0
  overlay.focus()
  observe.observe(viewport)
  sync()
  notice()
}
