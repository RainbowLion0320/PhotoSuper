import { segmentation } from './subject-provider.js'
import model from '../assets/facefinder.bin'
import { detectRegions } from '../core/face-detect.js'
import {
  faceAreas,
  faceFields,
  facePoints,
  faceGeometry,
  faceMesh,
  moveFace,
  transformFace,
  eyeKey,
} from '../core/face-geometry.js'
import { options } from './ui.js'
import { icon } from './icons.js'

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const step = (v) => clamp(Math.round(v), -100, 100)
const act = (k, label, ic) => `<button data-face="${k}">${ic ? icon(ic, 14) : ''}${label}</button>`
const label = Object.assign({}, ...Object.values(faceFields))
const controls = Object.entries(faceFields)
  .map(
    ([group, fields]) => `
 <details class="faceGroup" ${group === 'eyes' ? 'open' : ''}><summary>${faceAreas[group]}</summary>
 ${group === 'eyes' ? `<div class="repairSet">${act('both', '双眼', 'Link2')}${act('left', '左眼')}${act('right', '右眼')}</div>` : ''}
 ${Object.entries(fields)
   .map(
     ([k, t]) => `<label class="repairRange">${t}
 <input type="range" name="${k}" min="-100" max="100" value="0">
 <input type="number" aria-label="${faceAreas[group] + t}" data-face-value="${k}" min="-100" max="100" value="0"></label>`,
   )
   .join('')}
 </details>`,
  )
  .join('')
export const faceMarkup = `<div class="facePanel" hidden>
 <h4>人脸感知液化</h4>
 <div class="repairSet">${act('detect', '本机识别', 'Scan')}${act('draw', '手动画框', 'SquareDashed')}</div>
 <small class="faceMessage"></small>
 <div class="faceActive" hidden>
 <div class="faceBar"><select name="portrait" aria-label="选择人脸"></select>${act('focus', '定位', 'ZoomIn')}</div>
 <div class="repairSet">${act('sculpt', '调整五官')}${act('align', '校正位置')}</div>
 <label><input type="checkbox" name="markers" checked>显示控制点</label>
 ${controls}
 <div class="repairSet">${act('clear', '重置此脸')}${act('delete', '移除')}</div>
 </div></div>`

function pins(region, align) {
  const m = faceGeometry(region)
  if (align)
    return [
      ...Object.entries(facePoints).map(([key, text]) => ({ point: m[key], key, text })),
      { point: m.point(0.5, -0.12), key: 'rotate', text: '旋转面部参考线' },
      { point: m.point(1, 0.5), key: 'width', text: '校正宽度' },
      { point: m.point(0.5, 0), key: 'height', text: '校正高度' },
    ]
  return [
    { point: m.leftEye, key: 'eyeSize', side: 'left', text: '左眼大小' },
    { point: m.rightEye, key: 'eyeSize', side: 'right', text: '右眼大小' },
    { point: m.nose, key: 'noseWidth', dir: 1 },
    { point: m.mouth, key: 'smile' },
    { point: m.chin, key: 'chin', dir: -1 },
    { point: m.point(1, 0.5), key: 'faceWidth', dir: 1 },
    { point: m.point(0, 0.5), key: 'faceWidth', dir: -2 },
    { point: m.point(0.5, 0), key: 'forehead' },
    { point: m.point(0.865, 0.79), key: 'jaw', dir: 1 },
    { point: m.point(0.135, 0.79), key: 'jaw', dir: -2 },
  ]
}
const toLocal = (frame, x, y) => [x - frame.x, y - frame.y]
function drawOutline(ctx, v, m, frame, selected) {
  ctx.save()
  ctx.translate(m.cx - frame.x, m.cy - frame.y)
  ctx.rotate(Math.atan2(m.s, m.c))
  ctx.beginPath()
  ctx.ellipse(0, 0, m.w / 2, m.h / 2, 0, 0, Math.PI * 2)
  ctx.strokeStyle = '#0c141bd6'
  ctx.lineWidth = 2.6 / v.zoom
  ctx.stroke()
  ctx.lineWidth = 1.2 / v.zoom
  if (!selected) ctx.setLineDash([5 / v.zoom, 4 / v.zoom])
  ctx.strokeStyle = selected ? '#99f4d6' : '#ffffffaa'
  ctx.stroke()
  ctx.restore()
}
export function faceOptions({ box, source, frame, save, record, changed, status, view }) {
  const panel = box.querySelector('.facePanel'),
    q = (s) => panel.querySelector(s)
  const field = (k) => q('[name="' + k + '"]')
  const btn = (k) => q('[data-face="' + k + '"]')
  const message = q('.faceMessage')
  const board = box.querySelector('.liquidView canvas')
  let index = 0,
    items = [],
    mode = 'sculpt',
    side = 'both',
    pending = 0,
    first = true,
    drag,
    hovered,
    editing,
    cache,
    tick
  const current = () => items[index]
  const live = () => !panel.hidden
  const setMode = (k) => {
    mode = k
    for (const key of ['sculpt', 'align', 'draw']) btn(key).classList.toggle('chosen', key === k)
    field('markers').checked = true
    hovered = null
    board.style.cursor = k === 'draw' ? 'crosshair' : 'grab'
    status(
      k === 'draw'
        ? '拖出矩形框选一张脸'
        : k === 'align'
          ? '拖动五官参考点 · 拖边框调整尺寸 · 拖圆环旋转'
          : '上下拖动眼睛或嘴部 · 左右拖动鼻子与轮廓',
    )
    view()?.draw()
  }
  const keyFor = (key, target = side) =>
    target !== 'both' && key.startsWith('eye') && key !== 'eyeDistance' ? eyeKey(target, key) : key
  function setValue(adjust, key, value, target = side) {
    const k = keyFor(key, target)
    adjust[k] = step(value)
    if (k === key && key.startsWith('eye') && key !== 'eyeDistance') {
      delete adjust[eyeKey('left', key)]
      delete adjust[eyeKey('right', key)]
    }
  }
  function bind(key, value) {
    field(key).value = value
    q('[data-face-value="' + key + '"]').value = value
  }
  function refresh() {
    q('.faceActive').hidden = !items.length
    field('portrait').innerHTML = options(
      Object.fromEntries(items.map((_, i) => [i, '人脸 ' + (i + 1)])),
      String(index),
    )
    if (!current()) return
    for (const key of ['left', 'right', 'both']) btn(key).classList.toggle('chosen', key === side)
    const a = current().adjust
    for (const k in label) bind(k, a[keyFor(k)] ?? a[k] ?? 0)
  }
  const snapshot = () => ({ index, items: structuredClone(items), note: message.textContent })
  function restore(data) {
    pending++
    btn('detect').disabled = false
    index = data?.index ?? 0
    items = data?.items || []
    message.textContent = data?.note || ''
    drag = hovered = editing = null
    refresh()
  }
  function clear() {
    items.forEach((i) => (i.adjust = {}))
    refresh()
  }
  async function find() {
    const request = ++pending
    message.textContent = '正在本机检测…'
    btn('detect').disabled = true
    try {
      const r = await detectRegions(source, { model, provider: segmentation, origin: frame })
      if (request !== pending || !box.open) return
      const before = save()
      before.faces.note = ''
      if (r.faces.length) {
        items = r.faces.map((region) => ({ region, adjust: {} }))
        index = 0
        message.textContent =
          (r.engine === 'vision' ? 'Vision 定位' : r.engine === 'offline' ? '离线五官定位' : '本地估计') +
          ' · ' +
          items.length +
          ' 张脸，可校正位置'
        refresh()
        if (live()) setMode('sculpt')
        record(before)
        changed(false)
      } else {
        message.textContent = '没有自动找到人脸，请手动画框'
        if (live()) setMode('draw')
      }
    } catch (e) {
      message.textContent = e.message
    } finally {
      if (request === pending) btn('detect').disabled = false
    }
  }
  function choose(k) {
    side = k
    refresh()
  }
  function focus() {
    if (!current()) return
    const r = current().region
    view().focus({ x: r.x - frame.x, y: r.y - frame.y, width: r.width, height: r.height })
  }
  function click(e) {
    const action = e.target.closest('[data-face]')?.dataset.face
    if (!action) return
    e.stopPropagation()
    if (action === 'detect') return find()
    if (action === 'draw') {
      pending++
      btn('detect').disabled = false
      if (items.length >= 32) return status('最多可调整 32 张脸', true)
      message.textContent = '从左上角拖到右下角框出面部'
      return setMode('draw')
    }
    if (action === 'sculpt' || action === 'align') return setMode(action)
    if (['both', 'left', 'right'].includes(action)) return choose(action)
    if (action === 'focus') return focus()
    if (!current()) return
    if (action === 'clear' || action === 'delete') {
      record(save())
      if (action === 'clear') current().adjust = {}
      else {
        items.splice(index, 1)
        index = Math.min(index, Math.max(items.length - 1, 0))
        message.textContent = items.length ? items.length + ' 张脸' : '可识别或手动画框'
        if (!items.length) setMode('draw')
      }
      refresh()
      changed(false)
    }
  }
  panel.onclick = click
  panel.oninput = (e) => {
    e.stopPropagation()
    const el = e.target
    if (el.name === 'portrait') {
      index = +el.value
      refresh()
      view().draw()
      return
    }
    if (el.name === 'markers') return view().draw()
    if (!current()) return
    const key = el.name || el.dataset.faceValue
    if (!Object.hasOwn(label, key)) return
    if (!editing) editing = save()
    if (!Number.isFinite(el.valueAsNumber)) return
    setValue(current().adjust, key, el.valueAsNumber)
    if (el.name) bind(key, el.value)
    else field(key).value = step(el.valueAsNumber)
    changed(false)
  }
  panel.onchange = (e) => {
    e.stopPropagation()
    if (editing) {
      record(editing)
      editing = null
      refresh()
      changed(false)
    }
  }
  panel.ondblclick = (e) => {
    if (e.target.type !== 'range' || !current()) return
    record(save())
    setValue(current().adjust, e.target.name, 0)
    refresh()
    changed(false)
  }
  function hit(x, y) {
    if (mode === 'draw' || !field('markers').checked) return
    if (current()) {
      const points = pins(current().region, mode === 'align')
      let best = 12 / view().zoom(),
        pin
      for (const entry of points) {
        const dist = Math.hypot(x - entry.point[0], y - entry.point[1])
        if (dist < best) {
          best = dist
          pin = entry
        }
      }
      if (pin) return { pin, index }
    }
    for (let i = items.length - 1; i >= 0; i--) {
      const m = faceGeometry(items[i].region),
        [u, v] = m.local([x, y])
      if ((u / m.w) ** 2 + (v / m.h) ** 2 < 0.275) return { index: i }
    }
  }
  function hover(x, y) {
    if (!live()) return false
    hovered = hit(x + frame.x, y + frame.y)
    const pin = hovered?.pin
    if (mode === 'draw') return true
    const horizontal = pin?.dir === 1 || pin?.dir === -2
    board.style.cursor = pin
      ? mode === 'align'
        ? 'move'
        : horizontal
          ? 'ew-resize'
          : 'ns-resize'
      : hovered
        ? mode === 'align'
          ? 'move'
          : 'pointer'
        : 'grab'
    if (pin)
      status(
        (pin.text || label[pin.key]) +
          (mode === 'align' ? ' · 拖动校正位置' : horizontal ? ' · 水平拖动' : ' · 垂直拖动'),
      )
    return true
  }
  function start(x, y) {
    const a = x + frame.x,
      b = y + frame.y
    const before = save()
    if (mode === 'draw') {
      if (items.length >= 32) return false
      index = items.length
      items.push({ region: { x: a, y: b, width: 8, height: 8 }, adjust: {} })
      drag = { before, a, b, draw: true }
      return true
    }
    const hitTest = hit(a, b)
    if (!hitTest) return false
    index = hitTest.index
    const pin = hitTest.pin
    refresh()
    if (!pin && mode !== 'align') return true
    const { region, adjust } = current()
    const shift = pin?.side && side !== 'both' ? pin.side : side
    if (pin?.side && side !== 'both') choose(pin.side)
    const value = pin ? (adjust[keyFor(pin.key, shift)] ?? adjust[pin.key] ?? 0) : 0
    drag = { before, a, b, pin, original: region, value }
    return true
  }
  function move(x, y) {
    if (!drag) return
    const { a, b, pin, original, value } = drag
    const u = clamp(x, 0, frame.w) + frame.x,
      v = clamp(y, 0, frame.h) + frame.y
    const dx = u - a,
      dy = v - b
    if (drag.draw) {
      current().region = {
        x: Math.min(a, u),
        y: Math.min(b, v),
        width: Math.max(8, Math.abs(dx)),
        height: Math.max(8, Math.abs(dy)),
      }
    } else if (mode === 'align') {
      const geom = faceGeometry(original)
      if (!pin) current().region = moveFace(original, dx, dy)
      else if (pin.key === 'rotate') {
        const angle = (Math.atan2(u - geom.cx, geom.cy - v) * 180) / Math.PI
        current().region = transformFace(original, { angle })
      } else if (pin.key === 'width' || pin.key === 'height') {
        const [tx, ty] = geom.local([u, v])
        const nw = pin.key === 'width' ? Math.max(12, tx * 2) : geom.w
        const nh = pin.key === 'height' ? Math.max(12, -ty * 2) : geom.h
        current().region = transformFace(original, {
          x: geom.cx - nw / 2,
          y: geom.cy - nh / 2,
          width: nw,
          height: nh,
        })
      } else current().region = { ...original, [pin.key]: [pin.point[0] + dx, pin.point[1] + dy] }
    } else if (pin) {
      const delta = pin.dir === 1 ? dx : pin.dir === -2 ? -dx : pin.dir === -1 ? dy : -dy
      const t = step(value + (delta * 100) / Math.max(15, original.width * 0.24))
      setValue(current().adjust, pin.key, t)
      bind(pin.key, t)
      status((pin.text || label[pin.key]) + '  ' + t)
    }
    changed(false)
  }
  function finish(x, y, cancelled) {
    if (!drag) return
    if (!cancelled) move(x, y)
    const { before, draw } = drag
    drag = null
    if (cancelled || (draw && Math.min(current().region.width, current().region.height) < 16)) {
      restore(before)
      if (draw) status('面部框的宽高至少为 16 像素', true)
    } else {
      if (draw) {
        message.textContent = '手动定位 · 可拖动控制点'
        setMode('align')
      }
      record(before)
      refresh()
    }
    changed(false)
  }
  function draw(ctx, v) {
    if (!live() || !field('markers').checked) return
    const z = v.zoom
    for (const [i, row] of items.entries()) drawOutline(ctx, v, faceGeometry(row.region), frame, i === index)
    if (!current() || mode === 'draw') return
    const points = pins(current().region, mode === 'align')
    ctx.save()
    if (mode === 'align') {
      const m = faceGeometry(current().region)
      ctx.beginPath()
      ctx.moveTo(...toLocal(frame, ...m.point(0.5, -0.12)))
      ctx.lineTo(...toLocal(frame, ...m.point(0.5, 0)))
      ctx.strokeStyle = '#9fe4d5'
      ctx.lineWidth = 1.5 / z
      ctx.stroke()
    }
    for (const pin of points) {
      const [x, y] = toLocal(frame, ...pin.point)
      const hot = hovered?.pin?.key === pin.key
      ctx.beginPath()
      ctx.arc(x, y, (hot ? 5.5 : 3.8) / z, 0, 2 * Math.PI)
      ctx.fillStyle = hot ? '#ffffff' : mode === 'align' ? '#ffd480' : '#8af5d7'
      ctx.fill()
      ctx.lineWidth = 1.4 / z
      ctx.strokeStyle = '#18232a'
      ctx.stroke()
    }
    ctx.restore()
  }
  function update(state, version) {
    if (version !== tick) {
      cache = items.length ? { ...state, mesh: faceMesh(state, items) } : state
      tick = version
    }
    return cache
  }
  function show(on) {
    panel.hidden = !on
    board.style.cursor = ''
    if (on) {
      panel.parentElement.scrollTop = 0
      setMode(mode)
      if (first) {
        first = false
        find()
      }
    }
  }
  return { snapshot, restore, clear, show, draw, hover, start, move, finish, update, busy: () => !!drag }
}
