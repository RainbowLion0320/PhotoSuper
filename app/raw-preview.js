import { anchorMask, anchorStroke, visibleMask } from '../core/raw-regions.js'
import { clamp01 } from '../core/raw-mask.js'
import { check } from '../core/surface.js'

const xy = (x, y) => [clamp01(x), clamp01(y)]
function bitmap(width, height, data) {
  const el = document.createElement('canvas')
  el.width = width
  el.height = height
  el.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0)
  return el
}
function rgb(a, i) {
  return a[i] === undefined ? '' : ['R', 'G', 'B'].map((label, c) => label + ' ' + a[i + c]).join('  ')
}
function ratio(ratio, width, height) {
  if (ratio === 'free') return
  if (ratio === 'source') return 1
  const [x, y] = ratio.split(':').map(Number)
  return (x * height) / (y * width)
}
function cropPoint(rect, u, v, name, lock) {
  const [l, t, r, b] = rect,
    atLeft = name.includes('w'),
    atTop = name.includes('n')
  const x = atLeft ? r : l,
    y = atTop ? b : t
  const moveX = atLeft || name.includes('e'),
    moveY = atTop || name.includes('s')
  let dx = moveX ? Math.max(0.002, atLeft ? x - u : u - x) : r - l
  let dy = moveY ? Math.max(0.002, atTop ? y - v : v - y) : b - t
  if (lock) {
    if (!moveY || (moveX && dx > dy * lock)) dy = dx / lock
    else dx = dy * lock
    const f = Math.min(1, (atLeft ? x : 1 - x) / dx, (atTop ? y : 1 - y) / dy)
    dx *= f
    dy *= f
  }
  return [atLeft ? x - dx : x, atTop ? y - dy : y, atLeft ? x : x + dx, atTop ? y : y + dy].map(clamp01)
}
function translate(rect, du, dv) {
  const [l, t, r, b] = rect
  const dx = Math.max(-l, Math.min(1 - r, du)),
    dy = Math.max(-t, Math.min(1 - b, dv))
  return [l + dx, t + dy, r + dx, b + dy].map(clamp01)
}
function anchors([l, t, r, b]) {
  const x = (l + r) / 2,
    y = (t + b) / 2
  return { nw: [l, t], n: [x, t], ne: [r, t], e: [r, y], se: [r, b], s: [x, b], sw: [l, b], w: [l, y] }
}
function marker(ctx, x, y, active = false) {
  ctx.beginPath()
  ctx.arc(x, y, active ? 5 : 4, 0, 2 * Math.PI)
  ctx.strokeStyle = '#1c1c20'
  ctx.fillStyle = active ? '#92f4d4' : '#fff'
  ctx.fill()
  ctx.stroke()
}
export function histogram(el, { histogram }) {
  const g = el.getContext('2d')
  g.clearRect(0, 0, el.width, el.height)
  const w = el.width,
    h = el.height
  g.globalCompositeOperation = 'source-over'
  g.strokeStyle = '#ffffff16'
  g.lineWidth = 2
  for (let i = 1; i < 4; i++) {
    g.beginPath()
    g.moveTo((w * i) / 4, 0)
    g.lineTo((w * i) / 4, h)
    g.stroke()
  }
  const max = Math.max(1, ...histogram.slice(0, 3).map((list) => Math.max(...list.slice(1, -1))))
  g.globalCompositeOperation = 'screen'
  for (let c = 0; c < 3; c++) {
    g.beginPath()
    g.moveTo(0, h)
    histogram[c].forEach((n, i) => g.lineTo((i * w) / 255, h - h * 0.96 * Math.min(1, Math.sqrt(n / max))))
    g.lineTo(w, h)
    g.closePath()
    g.fillStyle = ['#d94138', '#319349', '#467ad2'][c]
    g.fill()
  }
}
export function rawPreview(root, s, api) {
  const $ = (selector) => root.querySelector(selector)
  const stage = $('#rawStage'),
    frame = $('#rawFrame'),
    canvas = $('#rawCanvas'),
    tools = $('#rawGuides')
  const g = canvas.getContext('2d'),
    ctx = tools.getContext('2d')
  let latest,
    after,
    before,
    zoom = 1,
    offsetX = 0,
    offsetY = 0,
    drag,
    fit = true,
    cursor
  const current = () => api.entry().o
  const stored = () => s.mode === 'mask' && current().masks[s.mask]
  const geometry = () => [current().crop, latest.pixels.target.fullWidth, latest.pixels.target.fullHeight]
  const mask = () => {
    const m = stored()
    return !m || m.type === 'brush' ? m : visibleMask(m, ...geometry())
  }
  function storeGeometry(m) {
    const dest = stored()
    const normalized = dest.space === 'image' ? anchorMask({ ...m, space: 'crop' }, ...geometry()) : m
    if (dest.type === 'linear') dest.line = normalized.line
    if (dest.type === 'radial') dest.ellipse = normalized.ellipse
  }
  function layout() {
    if (!latest) return
    const { width: w, height: h, target } = latest.pixels
    const W = stage.clientWidth,
      H = stage.clientHeight
    const size = fit ? Math.min((W - 46) / w, (H - 46) / h, 1.2) : (zoom * target.width) / w
    const cw = Math.max(1, w * size),
      ch = Math.max(1, h * size)
    const constrain = (v, m, content) =>
      Math.max(-Math.max(0, (content - m) / 2 + 36), Math.min(Math.max(0, (content - m) / 2 + 36), v))
    offsetX = fit ? 0 : constrain(offsetX, W, cw)
    offsetY = fit ? 0 : constrain(offsetY, H, ch)
    Object.assign(frame.style, {
      width: cw + 'px',
      height: ch + 'px',
      top: (H - ch) / 2 + offsetY + 'px',
      left: (W - cw) / 2 + offsetX + 'px',
    })
    // Guides are viewport sized, even while zoomed into a 40 MP file.
    const res = Math.min(devicePixelRatio || 1, 2)
    if (tools.width !== Math.round(W * res)) tools.width = Math.round(W * res)
    if (tools.height !== Math.round(H * res)) tools.height = Math.round(H * res)
    ctx.setTransform(res, 0, 0, res, 0, 0)
    $('#rawZoom').textContent = Math.round((cw / target.width) * 100) + '%'
    guides()
  }
  function resize(factor, clientX, clientY) {
    if (!latest) return
    const prev = frame.getBoundingClientRect().width / latest.pixels.target.width
    const box = stage.getBoundingClientRect()
    fit = factor === 'fit'
    zoom = fit ? 1 : factor === 'actual' ? 1 : Math.min(12, Math.max(0.00625, prev * factor))
    const k = zoom / prev
    offsetX = offsetX * k + (clientX == null ? 0 : (clientX - box.left - box.width / 2) * (1 - k))
    offsetY = offsetY * k + (clientY == null ? 0 : (clientY - box.top - box.height / 2) * (1 - k))
    layout()
  }
  function guideSpace() {
    const { width: w, height: h, left: x, top: y } = frame.getBoundingClientRect(),
      parent = stage.getBoundingClientRect()
    return { w, h, left: x - parent.left, top: y - parent.top }
  }
  function guides() {
    ctx.clearRect(0, 0, tools.width, tools.height)
    if (!latest) return
    const { w, h, left, top } = guideSpace()
    ctx.save()
    ctx.translate(left, top)
    ctx.lineWidth = 1.25
    ctx.strokeStyle = '#ffffffdd'
    ctx.shadowBlur = 3
    ctx.shadowColor = '#000'
    const m = mask()
    if (s.mode === 'crop') {
      const o = current(),
        [l, t, r, b] = o.crop
      ctx.beginPath()
      ctx.rect(0, 0, w, h)
      ctx.rect(l * w, t * h, (r - l) * w, (b - t) * h)
      ctx.fillStyle = '#101114ad'
      ctx.fill('evenodd')
      ctx.strokeRect(l * w, t * h, (r - l) * w, (b - t) * h)
      ctx.beginPath()
      for (const d of [1 / 3, 2 / 3]) {
        const x = (l + (r - l) * d) * w,
          y = (t + (b - t) * d) * h
        ctx.moveTo(x, t * h)
        ctx.lineTo(x, b * h)
        ctx.moveTo(l * w, y)
        ctx.lineTo(r * w, y)
      }
      ctx.strokeStyle = '#ffffff8a'
      ctx.stroke()
      for (const [x, y] of Object.values(anchors(o.crop))) marker(ctx, x * w, y * h)
    } else if (m?.type === 'linear') {
      const [x, y, u, v] = m.line
      const dx = (u - x) * w,
        dy = (v - y) * h,
        k = (w + h) / (Math.hypot(dx, dy) || 1)
      ctx.beginPath()
      ctx.rect(0, 0, w, h)
      ctx.clip()
      ctx.beginPath()
      ctx.moveTo(x * w, y * h)
      ctx.lineTo(u * w, v * h)
      ctx.stroke()
      ctx.setLineDash([5, 4])
      ctx.beginPath()
      for (const [a, b] of [
        [x, y],
        [u, v],
      ]) {
        ctx.moveTo(a * w - k * dy, b * h + k * dx)
        ctx.lineTo(a * w + k * dy, b * h - k * dx)
      }
      ctx.stroke()
      ctx.setLineDash([])
      marker(ctx, x * w, y * h, true)
      marker(ctx, u * w, v * h)
    } else if (m?.type === 'radial') {
      const [x, y, a, b] = m.ellipse
      ctx.beginPath()
      ctx.ellipse(x * w, y * h, a * w, b * h, ((m.angle || 0) * Math.PI) / 180, 0, Math.PI * 2)
      ctx.stroke()
      marker(ctx, x * w, y * h, true)
    } else if (m?.type === 'brush' && cursor) {
      const r = s.radius * 0.005 * Math.min(w, h)
      ctx.beginPath()
      ctx.arc(cursor[0] * w, cursor[1] * h, r, 0, Math.PI * 2)
      ctx.stroke()
      ctx.setLineDash([3, 3])
      ctx.beginPath()
      ctx.arc(cursor[0] * w, cursor[1] * h, r * (1 - (m.feather ?? 0.5)), 0, Math.PI * 2)
      ctx.stroke()
      if (drag?.kind === 'brush') {
        ctx.beginPath()
        for (const [u, v] of drag.stroke.points) ctx.lineTo(u * w, v * h)
        ctx.lineWidth = 2 * r
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.strokeStyle = drag.stroke.erase ? '#17181b66' : '#ff36595e'
        ctx.stroke()
      }
    }
    ctx.restore()
    const split = $('#rawSplit')
    split.hidden = !s.compare || !before
    split.style.left = s.split * 100 + '%'
  }
  function render() {
    if (!latest) return
    const { width: w, height: h, data, mask: coverage } = latest.pixels
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    g.clearRect(0, 0, w, h)
    g.drawImage(after, 0, 0)
    if (s.shadows || s.highlights || (s.overlay && coverage && s.mode === 'mask')) {
      const image = g.createImageData(w, h),
        dst = image.data
      dst.set(data)
      for (let i = 0, j = 0; i < dst.length; i += 4, j++) {
        if (!dst[i + 3]) continue
        if (s.highlights && Math.max(data[i], data[i + 1], data[i + 2]) === 255) {
          dst[i] = 255
          dst[i + 1] = dst[i + 2] = 0
        } else if (s.shadows && Math.min(data[i], data[i + 1], data[i + 2]) === 0) {
          dst[i] = 0
          dst[i + 1] = 74
          dst[i + 2] = 255
        }
        if (s.overlay && coverage && s.mode === 'mask' && coverage[j]) {
          const a = coverage[j] * 0.0021
          dst[i] += a * (255 - dst[i])
          dst[i + 1] *= 1 - a
          dst[i + 2] += a * (74 - dst[i + 2])
        }
      }
      g.putImageData(image, 0, 0)
    }
    if (before && s.compare) {
      const v = Math.round(s.split * w)
      if (v) g.drawImage(before, 0, 0, v, h, 0, 0, v, h)
    }
    guides()
  }
  function update(input) {
    latest = input
    frame.hidden = !input
    if (!input) {
      after = before = null
      guides()
      return
    }
    const { width: w, height: h, data } = input.pixels
    after = bitmap(w, h, data)
    before = input.before ? bitmap(w, h, input.before) : null
    render()
    layout()
  }
  function position(e) {
    const r = frame.getBoundingClientRect()
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]
  }
  function cropHandle(x, y, w, h) {
    const rect = current().crop
    const point = Object.entries(anchors(rect)).find(
      ([, a]) => Math.hypot((x - a[0]) * w, (y - a[1]) * h) < 13,
    )
    if (point) return point[0]
    const [l, t, r, b] = rect
    return x > l && x < r && y > t && y < b && rect.join(',') !== '0,0,1,1' ? 'move' : 'new'
  }
  function fitCrop() {
    if (!latest) return
    const { width: w, height: h, data } = latest.pixels
    // The largest all-opaque rectangle in each row's cumulative height map.
    const counts = new Int32Array(w + 1)
    let best,
      area = 0
    for (let y = 0; y < h; y++) {
      const stack = []
      for (let x = 0; x <= w; x++) {
        counts[x] = x < w && data[(y * w + x) * 4 + 3] === 255 ? counts[x] + 1 : 0
        while (stack.length && counts[stack.at(-1)] > counts[x]) {
          const h0 = counts[stack.pop()],
            left = (stack.at(-1) ?? -1) + 1,
            size = h0 * (x - left)
          if (size > area) {
            area = size
            best = [left / w, (y + 1 - h0) / h, x / w, (y + 1) / h]
          }
        }
        stack.push(x)
      }
    }
    check(best, '预览中没有不透明区域')
    current().crop = best
    s.ratio = 'free'
    api.change('crop', true)
    guides()
  }
  function constrain() {
    if (!latest) return
    const { width: w, height: h } = latest.pixels,
      r = ratio(s.ratio, w, h)
    if (!r) return
    const [x, y, u, v] = current().crop
    const a = Math.min(u - x, (v - y) * r) * 0.5,
      b = a / r,
      c = (x + u) * 0.5,
      d = (y + v) * 0.5
    current().crop = [c - a, d - b, c + a, d + b].map(clamp01)
    api.change('crop', true)
    guides()
  }
  stage.onwheel = (e) => {
    e.preventDefault()
    resize(2 ** (-e.deltaY * 0.0022), e.clientX, e.clientY)
  }
  stage.onpointerdown = (e) => {
    if (!latest || s.busy || e.button > 1 || drag) return
    const [u, v] = position(e),
      [x, y] = xy(u, v),
      { w, h } = guideSpace(),
      m = mask()
    const inside = x === u && y === v
    let start = { x, y, id: e.pointerId, clientX: e.clientX, clientY: e.clientY }
    if (s.hand || s.space || e.button === 1 || !inside) drag = { ...start, kind: 'pan', offsetX, offsetY }
    else if (s.compare && Math.abs(x - s.split) * w < 15) drag = { ...start, kind: 'split' }
    else if (s.picker || m?.type === 'color') return api.sample([x, y], s.picker ? 'neutral' : 'color')
    else if (s.mode === 'crop')
      drag = { ...start, kind: 'crop', handle: cropHandle(x, y, w, h), rect: [...current().crop] }
    else if (m?.type === 'brush') {
      if (m.strokes.length >= 256) return api.message('每个蒙版最多 256 条笔触')
      const stroke = {
        radius: s.radius * 0.005,
        feather: m.feather ?? 0.5,
        flow: s.flow / 100,
        erase: !!s.erase !== !!e.altKey,
        points: [[x, y]],
      }
      drag = { ...start, kind: 'brush', stroke }
    } else if (m?.type === 'linear') {
      const [x0, y0, x1, y1] = m.line
      const end =
        Math.hypot((x - x0) * w, (y - y0) * h) < 15 ? 0 : Math.hypot((x - x1) * w, (y - y1) * h) < 15 ? 1 : 2
      drag = { ...start, kind: 'linear', end, line: [...m.line] }
    } else if (m?.type === 'radial') {
      const [cx, cy] = m.ellipse
      drag = {
        ...start,
        kind: 'radial',
        moving: Math.hypot((x - cx) * w, (y - cy) * h) < 14,
        ellipse: [...m.ellipse],
      }
    } else drag = { ...start, kind: 'pan', offsetX, offsetY }
    stage.setPointerCapture(e.pointerId)
    e.preventDefault()
    guides()
  }
  stage.onpointermove = (e) => {
    if (!latest) return
    const [u, v] = position(e),
      [x, y] = xy(u, v),
      { w, h } = guideSpace(),
      m = mask(),
      d = drag
    const { data, width, height } = latest.pixels
    $('#rawValues').textContent =
      x === u && y === v
        ? rgb(
            data,
            4 *
              (Math.min(height - 1, Math.floor(y * height)) * width +
                Math.min(width - 1, Math.floor(x * width))),
          )
        : ''
    cursor = [x, y]
    stage.style.cursor =
      s.hand || s.space || d?.kind === 'pan'
        ? d
          ? 'grabbing'
          : 'grab'
        : s.compare && Math.abs(x - s.split) * w < 14
          ? 'ew-resize'
          : s.picker || s.mode === 'mask' || s.mode === 'crop'
            ? 'crosshair'
            : 'grab'
    if (!d || d.id !== e.pointerId) {
      if (m?.type === 'brush') guides()
      return
    }
    if (d.kind === 'pan') {
      if (fit) {
        zoom = w / latest.pixels.target.width
        fit = false
      }
      offsetX = d.offsetX + e.clientX - d.clientX
      offsetY = d.offsetY + e.clientY - d.clientY
      layout()
    } else if (d.kind === 'split') {
      s.split = Math.min(0.99, Math.max(0.01, x))
      render()
    } else if (d.kind === 'crop') {
      const lock = ratio(s.ratio, w, h)
      if (d.handle === 'move') current().crop = translate(d.rect, x - d.x, y - d.y)
      else if (d.handle === 'new') {
        const name = (x > d.x ? 'e' : 'w') + (y > d.y ? 's' : 'n')
        current().crop = cropPoint([d.x, d.y, d.x, d.y], x, y, name, lock)
      } else current().crop = cropPoint(d.rect, x, y, d.handle, lock)
      api.dimensions()
      guides()
    } else if (d.kind === 'brush') {
      const p = d.stroke.points,
        prev = p.at(-1)
      if (p.length < 8192 && Math.hypot((x - prev[0]) * w, (y - prev[1]) * h) > 1) p.push([x, y])
      guides()
    } else if (d.kind === 'linear' || d.kind === 'radial') {
      if (d.kind === 'linear') {
        const candidate =
          d.end === 0
            ? [x, y, ...d.line.slice(2)]
            : d.end === 1
              ? [...d.line.slice(0, 2), x, y]
              : [d.x, d.y, x, y]
        if (Math.hypot((candidate[0] - candidate[2]) * w, (candidate[1] - candidate[3]) * h) > 1)
          m.line = candidate
      } else if (d.moving) m.ellipse = [x, y, ...d.ellipse.slice(2)]
      else m.ellipse = [d.x, d.y, Math.max(0.002, Math.abs(x - d.x)), Math.max(0.002, Math.abs(y - d.y))]
      storeGeometry(m)
      guides()
      api.preview()
    }
  }
  stage.onpointerleave = () => {
    cursor = null
    $('#rawValues').textContent = ''
    if (!drag) guides()
  }
  stage.onpointerup = stage.onpointercancel = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    const d = drag
    drag = null
    if (d.kind === 'brush' && e.type !== 'pointercancel')
      stored().strokes.push(stored().space === 'image' ? anchorStroke(d.stroke, ...geometry()) : d.stroke)
    if (d.kind === 'crop' && current().crop.some((v, i, a) => i < 2 && a[i + 2] - v < 1e-5))
      current().crop = d.rect
    if (!['pan', 'split'].includes(d.kind)) api.change('draw', true)
    guides()
  }
  stage.ondblclick = () => {
    if (s.mode === 'mask' || s.picker) return
    if (s.mode === 'crop') return api.action('cropEnd')
    resize(fit ? 'actual' : 'fit')
  }
  const observer = new ResizeObserver(layout)
  observer.observe(stage)
  return { update, render, guides, resize, fitCrop, constrain, close: () => observer.disconnect() }
}
