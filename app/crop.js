import { $, btn, line, options, warn } from './ui.js'
import { check } from '../core/surface.js'
import {
  rectangleQuad,
  quadBounds,
  project,
  homography,
  checkedQuad,
  inverseMatrix,
} from '../core/projective.js'

const ratios = {
  free: '比例',
  original: '原始比例',
  '1:1': '1 : 1',
  '4:5': '4 : 5',
  '5:4': '5 : 4',
  '2:3': '2 : 3',
  '3:2': '3 : 2',
  '4:3': '4 : 3',
  '16:9': '16 : 9',
  '9:16': '9 : 16',
  custom: '自定比例',
  pixels: '宽 × 高 × 分辨率',
}
const patterns = { thirds: '三等分', gold: '黄金比例', grid: '网格', diagonal: '对角线', none: '无叠加' }
const deg = Math.PI / 180
const clamp = (x, min, max) => Math.max(min, Math.min(max, x))
const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1])
const angle = (p, q) => Math.atan2(q[1] - p[1], q[0] - p[0]) / deg
const plus = ([x, y], [u, v]) => [x + u, y + v]
const minus = ([x, y], [u, v]) => [x - u, y - v]
const rotate = ([x, y], alpha) => {
  const c = Math.cos(alpha * deg),
    s = Math.sin(alpha * deg)
  return [x * c - y * s, x * s + y * c]
}
const local = (s, v) => rotate(minus(v, [s.cx, s.cy]), -s.angle)
const global = (s, v) => plus([s.cx, s.cy], rotate(v, s.angle))
const around = (s, dx, dy) => ({
  ...s,
  cx: s.cx + dx,
  cy: s.cy + dy,
  quad: s.quad?.map((v, i) => v + (i % 2 ? dy : dx)),
})
const handles = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
]
const cursor = [
  'nwse-resize',
  'nesw-resize',
  'nwse-resize',
  'nesw-resize',
  'ns-resize',
  'ew-resize',
  'ns-resize',
  'ew-resize',
]
function corners(s) {
  return s.quad || handles.slice(0, 4).flatMap(([x, y]) => global(s, [(x * s.width) / 2, (y * s.height) / 2]))
}
const points = (q) => [0, 2, 4, 6].map((i) => q.slice(i, i + 2))
function outputSize(s) {
  if (!s.quad) return [Math.round(s.width), Math.round(s.height)]
  const [a, b, c, d] = points(s.quad)
  return [
    Math.round((distance(a, b) + distance(c, d)) / 2),
    Math.round((distance(b, c) + distance(d, a)) / 2),
  ]
}
function centered(d, rect) {
  const { x = 0, y = 0, width, height } = rect || d
  return { cx: x + width / 2, cy: y + height / 2, width, height, angle: 0, initial: !rect }
}
export function cropWorkspace({ tab, tool, paper, viewport, apply, context, cmd, snap }) {
  const canvas = $('#cropOverlay')
  const config = {
    ratio: 'free',
    w: 4,
    h: 5,
    resolution: 300,
    pattern: 'thirds',
    remove: false,
    straighten: false,
    perspective: false,
  }
  let draft, owner, gesture, guide
  const active = () => tool() === 'crop'
  function init() {
    const d = tab().doc
    owner = d
    draft = centered(d, d.selection)
    gesture = guide = null
    config.straighten = false
    if (config.perspective) draft.quad = corners(draft)
    else if (ratio()) matchRatio()
  }
  function prepare() {
    if (owner !== tab().doc || !draft) init()
    return draft
  }
  function ratio() {
    if (config.perspective || config.ratio === 'free') return 0
    if (config.ratio === 'original') return tab().doc.width / tab().doc.height
    return config.h > 0 && config.w > 0 ? config.w / config.h : 0
  }
  function matchRatio() {
    const s = draft,
      r = ratio()
    if (!r || !Number.isFinite(r)) return
    if (s.width / s.height > r) s.width = Math.max(1, Math.round(r * s.height))
    else s.height = Math.max(1, Math.round(s.width / r))
    s.cx = Math.round(s.cx - s.width / 2) + s.width / 2
    s.cy = Math.round(s.cy - s.height / 2) + s.height / 2
    s.initial = false
  }
  const screen = ([x, y]) => [paper.offsetLeft + x * tab().zoom, paper.offsetTop + y * tab().zoom]
  const coord = (e) => {
    const r = paper.getBoundingClientRect()
    return [(e.clientX - r.left) / tab().zoom, (e.clientY - r.top) / tab().zoom]
  }
  const input = (name, value, key, min = 1, max = 16384) =>
    `<input name="${name}" data-crop="${name}" aria-label="${key}" title="${key}" type="number" min="${min}" max="${max}" value="${value}" step="any">`
  function bar() {
    const s = prepare()
    const disabled = config.perspective ? 'disabled' : ''
    const showDims = ['custom', 'pixels'].includes(config.ratio) && !config.perspective
    return (
      `<select data-crop="ratio" aria-label="裁剪比例" ${disabled}>${options(ratios, config.ratio)}</select>` +
      (showDims ? input('w', config.w, '裁剪宽度') : '') +
      btn('crop:swap', 'ArrowLeftRight', '交换宽高', '', 14, disabled) +
      (showDims ? input('h', config.h, '裁剪高度') : '') +
      (config.ratio === 'pixels' && !config.perspective
        ? input('resolution', config.resolution, '分辨率', 1, 32000) + ' PPI'
        : '') +
      line +
      btn(
        'crop:straight',
        'ScanLine',
        '沿地平线拖动来拉直图像',
        '拉直',
        16,
        'aria-pressed="' + config.straighten + '" ' + disabled,
      ) +
      (config.perspective ? '' : input('angle', +s.angle.toFixed(2), '裁剪角度', -180, 180) + '°') +
      btn(
        'crop:perspective',
        'Scan',
        '拖动四角做透视裁剪',
        '透视',
        15,
        'aria-pressed="' + config.perspective + '"',
      ) +
      `<select data-crop="pattern" aria-label="裁剪叠加">${options(patterns, config.pattern)}</select>` +
      line +
      `<label title="关闭后，普通图层会保留画布外的像素"><input data-crop="remove" type="checkbox" ${config.remove || tab().doc.fixedChannels ? 'checked' : ''} ${tab().doc.fixedChannels ? 'disabled' : ''}>删除裁剪的像素</label>` +
      btn('crop:reset', 'RotateCcw', '复位裁剪') +
      btn('crop:cancel', 'X', '取消裁剪 Esc') +
      btn('crop:ok', 'Check', '提交裁剪 Enter', '', '17', 'class="cropOk"')
    )
  }
  function bind() {
    for (const control of document.querySelectorAll('[data-crop]'))
      control.onchange = () => {
        try {
          const key = control.dataset.crop,
            value = control.value
          if (key === 'ratio') {
            config.ratio = value
            if (value.includes(':')) [config.w, config.h] = value.split(':').map(Number)
            if (value === 'pixels') [config.w, config.h] = outputSize(draft)
            if (value === 'free') draft = centered(tab().doc)
            matchRatio()
          } else if (key === 'pattern') config.pattern = value
          else if (key === 'remove') config.remove = control.checked
          else {
            check(control.checkValidity() && value !== '', '请输入范围内的数值')
            if (key === 'angle') {
              draft.angle = +value
              draft.initial = false
            } else {
              config[key] = +value
              matchRatio()
            }
          }
          context()
          draw()
        } catch (error) {
          warn(error)
          context()
        }
      }
  }
  function invalidate() {
    draft = owner = gesture = guide = null
    canvas.hidden = true
  }
  function draw() {
    if (!active()) {
      if (!canvas.hidden) invalidate()
      return
    }
    const s = prepare(),
      q = corners(s),
      h = homography(q)
    const w = viewport.clientWidth,
      H = viewport.clientHeight,
      r = Math.min(2, window.devicePixelRatio || 1)
    if (!w || !H) return
    canvas.hidden = false
    canvas.width = Math.round(w * r)
    canvas.height = Math.round(H * r)
    const g = canvas.getContext('2d')
    g.scale(r, r)
    const list = points(q).map(screen)
    function outline() {
      g.moveTo(...list[0])
      for (const p of list.slice(1)) g.lineTo(...p)
      g.closePath()
    }
    g.beginPath()
    g.rect(0, 0, w, H)
    outline()
    g.fillStyle = 'rgba(7,8,10,.64)'
    g.fill('evenodd')
    const at = (x, y) => screen(project(h, x, y))
    function line(a, b) {
      g.moveTo(...a)
      g.lineTo(...b)
    }
    g.beginPath()
    const cuts =
      config.pattern === 'gold'
        ? [0.382, 0.618]
        : config.pattern === 'thirds'
          ? [1 / 3, 2 / 3]
          : config.pattern === 'grid'
            ? Array.from({ length: 9 }, (_, i) => (i + 1) / 10)
            : []
    for (const t of cuts) {
      line(at(t, 0), at(t, 1))
      line(at(0, t), at(1, t))
    }
    if (config.pattern === 'diagonal') {
      line(list[0], list[2])
      line(list[1], list[3])
    }
    g.lineWidth = 2
    g.strokeStyle = '#0006'
    g.stroke()
    g.lineWidth = 1
    g.strokeStyle = '#fffd'
    g.stroke()
    g.beginPath()
    outline()
    g.lineWidth = 2
    g.strokeStyle = '#000a'
    g.stroke()
    g.lineWidth = 1
    g.strokeStyle = '#fff'
    g.stroke()
    g.shadowColor = '#000d'
    g.shadowBlur = 3
    g.lineWidth = 3
    g.lineCap = 'square'
    for (let j = 0; j < 4; j++) {
      const p = list[j],
        a = list[(j + 1) % 4],
        b = list[(j + 3) % 4]
      const near = (v) => {
        const t = Math.min(0.24, 14 / Math.max(0.01, distance(p, v)))
        return p.map((z, i) => z + (v[i] - z) * t)
      }
      g.beginPath()
      if (s.quad) {
        g.arc(...p, 4.5, 0, Math.PI * 2)
        g.fillStyle = '#8ce9c9'
        g.fill()
        g.lineWidth = 1.5
      } else {
        g.moveTo(...near(a))
        g.lineTo(...p)
        g.lineTo(...near(b))
        if (distance(a, p) > 68) {
          const c = at(
            ...[
              [0.5, 0],
              [1, 0.5],
              [0.5, 1],
              [0, 0.5],
            ][j],
          )
          const offset = minus(a, p).map((v) => (v * 7) / distance(a, p))
          line(minus(c, offset), plus(c, offset))
        }
      }
      g.stroke()
    }
    if (guide) {
      g.beginPath()
      line(...guide.map(screen))
      g.strokeStyle = '#8ce9c9'
      g.lineWidth = 2
      g.stroke()
    }
    g.shadowBlur = 0
    const [W, HH] = outputSize(s)
    const caption = guide
      ? `${precisionAngle(angle(...guide))}°`
      : W + ' × ' + HH + ' px' + (Math.abs(s.angle) > 0.005 ? '    ' + s.angle.toFixed(1) + '°' : '')
    g.font = '12px system-ui'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    const cw = g.measureText(caption).width + 18
    const { x, y, width, height } = quadBounds(list.flat())
    const u = clamp(x + width / 2, cw / 2 + 8, w - cw / 2 - 8),
      v = clamp(y >= 33 ? y - 19 : y + height + 20, 16, H - 16)
    g.fillStyle = '#111318ec'
    g.beginPath()
    g.roundRect(u - cw / 2, v - 12, cw, 24, 5)
    g.fill()
    g.fillStyle = '#fff'
    g.fillText(caption, u, v)
    const editor = $('[data-crop=angle]')
    if (editor && document.activeElement !== editor) editor.value = +s.angle.toFixed(2)
  }
  function hit(p) {
    const q = corners(draft),
      h = homography(q)
    if (config.straighten) return { kind: 'line' }
    let pick
    for (let i = 0; i < (draft.quad ? 4 : 8); i++) {
      const [x, y] = handles[i],
        v = project(h, (x + 1) / 2, (y + 1) / 2)
      const dist = distance(p, v) * tab().zoom
      if (dist <= 12 && (!pick || dist < pick.dist)) pick = { kind: 'resize', index: i, dist }
    }
    if (pick) return pick
    const [x, y] = project(inverseMatrix(h), ...p)
    const inBox = x > 0 && x < 1 && y > 0 && y < 1
    return {
      kind: inBox
        ? draft.initial && !config.perspective
          ? 'new'
          : 'move'
        : config.perspective
          ? 'new'
          : 'rotate',
    }
  }
  function start(e) {
    if (!active()) return false
    prepare()
    const p = coord(e)
    const target = hit(p)
    if (e.shiftKey && target.kind === 'move' && !config.perspective) target.kind = 'new'
    gesture = { ...target, p, start: { ...draft }, pid: e.pointerId }
    viewport.setPointerCapture(e.pointerId)
    return true
  }
  function resize(s, p, i, e) {
    if (s.quad) {
      const quad = [...s.quad]
      quad.splice(2 * i, 2, ...p)
      try {
        checkedQuad(quad)
      } catch {
        return draft
      }
      return { ...s, initial: false, quad }
    }
    const a = handles[i]
    const xy = local(s, p),
      mid = e.altKey
    let width = a[0]
      ? Math.max(1, Math.round(xy[0] * a[0] * (mid ? 2 : 1) + (mid ? 0 : s.width / 2)))
      : s.width
    let height = a[1]
      ? Math.max(1, Math.round(xy[1] * a[1] * (mid ? 2 : 1) + (mid ? 0 : s.height / 2)))
      : s.height
    const r = ratio() || (e.shiftKey ? s.width / s.height : 0)
    if (r) {
      if (!a[0] || (a[1] && Math.abs(height - s.height) > Math.abs(width - s.width)))
        width = Math.max(1, Math.round(r * height))
      else height = Math.max(1, Math.round(width / r))
    }
    const [cx, cy] = mid
      ? [s.cx, s.cy]
      : global(s, [((width - s.width) * a[0]) / 2, ((height - s.height) * a[1]) / 2])
    return { ...s, width, height, cx, cy, initial: false }
  }
  function move(e) {
    if (!active()) return false
    prepare()
    let p = coord(e)
    const a = gesture
    if (!a) {
      const { kind, index } = hit(p)
      viewport.style.cursor =
        kind === 'resize'
          ? cursor[index]
          : kind === 'rotate'
            ? 'alias'
            : kind === 'move'
              ? 'move'
              : 'crosshair'
      return true
    }
    if (e.pointerId !== a.pid) return true
    const s = a.start,
      kind = a.kind
    if (!e.metaKey && !e.ctrlKey && ['resize', 'new'].includes(kind) && !s.angle) p = snap(p)
    const [dx, dy] = minus(p, a.p)
    if (kind === 'new') {
      const [u, v] = a.p.map(Math.round)
      let [x, y] = p.map(Math.round)
      if (distance(p, a.p) * tab().zoom < 2) return true
      const r = ratio() || (e.shiftKey ? 1 : 0)
      if (r) {
        if (Math.abs(y - v) * r > Math.abs(x - u))
          x = u + Math.sign(x - u || 1) * Math.round(Math.abs(y - v) * r)
        else y = v + Math.sign(y - v || 1) * Math.round(Math.abs(x - u) / r)
      }
      const X = e.altKey ? 2 * u - x : u,
        Y = e.altKey ? 2 * v - y : v
      const width = Math.max(1, Math.abs(x - X)),
        height = Math.max(1, Math.abs(y - Y))
      draft = { cx: (x + X) / 2, cy: (y + Y) / 2, width, height, angle: 0 }
      if (config.perspective) draft.quad = corners(draft)
    } else if (kind === 'line') guide = [a.p, p]
    else if (kind === 'move') draft = { ...around(s, Math.round(dx), Math.round(dy)), initial: false }
    else if (kind === 'resize') draft = resize(s, p, a.index, e)
    else {
      const ctr = [s.cx, s.cy]
      let change = angle(ctr, p) - angle(ctr, a.p)
      if (e.shiftKey) change = Math.round(change / 15) * 15
      draft = { ...s, angle: ((s.angle + change + 540) % 360) - 180, initial: false }
    }
    draw()
    return true
  }
  const precisionAngle = (a) => +(((a + 225) % 90) - 45).toFixed(2)
  function finish(e) {
    if (!gesture || gesture.pid !== e.pointerId) return false
    if (e.type === 'pointercancel') draft = gesture.start
    else {
      move(e)
      if (guide && distance(...guide) > 2) {
        const alpha = precisionAngle(angle(...guide))
        const d = tab().doc,
          c = Math.abs(Math.cos(alpha * deg)),
          s = Math.abs(Math.sin(alpha * deg))
        const scale = Math.min(
          d.width / (c * d.width + s * d.height),
          d.height / (s * d.width + c * d.height),
        )
        draft = {
          angle: alpha,
          width: Math.max(1, Math.floor(scale * d.width)),
          height: Math.max(1, Math.floor(scale * d.height)),
          cx: d.width / 2,
          cy: d.height / 2,
          initial: false,
        }
        config.straighten = false
        context()
      }
    }
    gesture = guide = null
    if (viewport.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId)
    draw()
    return true
  }
  function command(k) {
    prepare()
    if (k === 'ok') {
      let [width, height] = outputSize(draft)
      const explicit = config.ratio === 'pixels' && !draft.quad
      const quad = checkedQuad(corners(draft))
      if (!draft.quad && !draft.angle) {
        const x = Math.round(draft.cx - width / 2),
          y = Math.round(draft.cy - height / 2)
        quad.splice(0, 8, ...rectangleQuad(x, y, width, height))
      }
      check(width >= 1 && height >= 1, '请先框选裁剪范围')
      apply(
        {
          op: 'crop',
          quad,
          outputWidth: explicit ? Math.round(config.w) : width,
          outputHeight: explicit ? Math.round(config.h) : height,
          resolution: explicit ? config.resolution : undefined,
          deletePixels: config.remove,
        },
        draft.quad ? '透视裁剪' : '裁剪',
      )
      return cmd('tool-move')
    }
    if (k === 'cancel') return cmd('tool-move')
    if (k === 'reset') {
      config.ratio = 'free'
      config.perspective = false
      init()
    }
    if (k === 'straight') config.straighten = !config.straighten
    if (k === 'perspective') {
      config.straighten = false
      config.perspective = !config.perspective
      if (config.perspective) draft = { ...draft, angle: 0, quad: corners(draft), initial: false }
      else draft = centered(tab().doc, quadBounds(draft.quad))
    }
    if (k === 'swap' && !config.perspective) {
      if (config.ratio !== 'pixels') config.ratio = 'custom'
      const [w, h] = outputSize(draft)
      if (config.ratio === 'pixels') [config.w, config.h] = [config.h, config.w]
      else [config.w, config.h] = [h, w]
      matchRatio()
    }
    context()
    draw()
  }
  function key(e) {
    if (!active() || e.metaKey || e.ctrlKey) return false
    const k = e.key.toLowerCase()
    if (k === 'escape' || k === 'enter') command(k === 'escape' ? 'cancel' : 'ok')
    else if (k === 'o') {
      const list = Object.keys(patterns)
      config.pattern = list[(list.indexOf(config.pattern) + 1) % list.length]
      context()
      draw()
    } else if (k.startsWith('arrow')) {
      const step = e.shiftKey ? 10 : 1
      draft = around(
        draft,
        k === 'arrowleft' ? -step : k === 'arrowright' ? step : 0,
        k === 'arrowup' ? -step : k === 'arrowdown' ? step : 0,
      )
      draw()
    } else return false
    return true
  }
  return { bar, bind, active, invalidate, draw, start, move, finish, key, command }
}
