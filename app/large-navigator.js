// Selection coordinates are native sample coordinates. Screen pixels and
// the subsampled overview are only a view of those bounds.
export function navigatorCanvas(canvas, onBox) {
  let w = 1,
    h = 1,
    box,
    thumb,
    detail,
    frame,
    drag
  const clamp = (a, b, c) => Math.max(b, Math.min(c, a))
  const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
  const ctx = canvas.getContext('2d')
  const checker = document.createElement('canvas')
  checker.width = checker.height = 16
  const pattern = checker.getContext('2d')
  pattern.fillStyle = '#484a4f'
  pattern.fillRect(0, 0, 16, 16)
  pattern.fillStyle = '#383a40'
  pattern.fillRect(0, 0, 8, 8)
  pattern.fillRect(8, 8, 8, 8)
  let scale = 1,
    left = 0,
    top = 0
  function corners() {
    const x = left + box.x * scale,
      y = top + box.y * scale
    const r = x + box.width * scale,
      b = y + box.height * scale
    return [
      [x, y],
      [(x + r) / 2, y],
      [r, y],
      [r, (b + y) / 2],
      [r, b],
      [(x + r) / 2, b],
      [x, b],
      [x, (b + y) / 2],
    ]
  }
  function render() {
    frame = null
    const a = canvas.clientWidth,
      b = canvas.clientHeight,
      k = Math.min(2, window.devicePixelRatio || 1)
    if (!a || !b) return
    if (canvas.width !== Math.round(a * k) || canvas.height !== Math.round(b * k)) {
      canvas.width = Math.round(a * k)
      canvas.height = Math.round(b * k)
    }
    ctx.setTransform(k, 0, 0, k, 0, 0)
    ctx.fillStyle = '#17181b'
    ctx.fillRect(0, 0, a, b)
    if (!thumb) return
    ctx.fillStyle = ctx.createPattern(checker, 'repeat')
    if (detail) {
      const x = Math.round((a - detail.width) / 2),
        y = Math.round((b - detail.height) / 2)
      ctx.fillRect(x, y, detail.width, detail.height)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(detail, x, y)
      return
    }
    scale = Math.min((a - 36) / w, (b - 36) / h)
    left = (a - w * scale) / 2
    top = (b - h * scale) / 2
    ctx.fillRect(left, top, w * scale, h * scale)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(thumb, left, top, w * scale, h * scale)
    if (!box) return
    const points = corners(),
      [x, y] = points[0],
      [r, bottom] = points[4]
    ctx.beginPath()
    ctx.rect(left, top, w * scale, h * scale)
    ctx.rect(x, y, r - x, bottom - y)
    ctx.fillStyle = 'rgba(0,0,0,.47)'
    ctx.fill('evenodd')
    ctx.strokeStyle = '#0008'
    ctx.lineWidth = 3
    ctx.strokeRect(x, y, r - x, bottom - y)
    ctx.lineWidth = 1.5
    ctx.strokeStyle = '#a8f7dc'
    ctx.strokeRect(x, y, r - x, bottom - y)
    if (r - x > 48 && bottom - y > 44) {
      ctx.lineWidth = 1
      ctx.strokeStyle = '#ffffff62'
      ctx.beginPath()
      for (const i of [1, 2]) {
        const u = x + (i * (r - x)) / 3,
          v = y + (i * (bottom - y)) / 3
        ctx.moveTo(u, y)
        ctx.lineTo(u, bottom)
        ctx.moveTo(x, v)
        ctx.lineTo(r, v)
      }
      ctx.stroke()
    }
    ctx.fillStyle = '#d2ffee'
    for (const [u, v] of points) ctx.fillRect(u - 3, v - 3, 6, 6)
  }
  function draw() {
    if (!frame) frame = requestAnimationFrame(render)
  }
  function point(e) {
    const r = canvas.getBoundingClientRect(),
      u = e.clientX - r.left,
      v = e.clientY - r.top
    const x = clamp(Math.round((u - left) / scale), 0, w),
      y = clamp(Math.round((v - top) / scale), 0, h)
    let handle = handles[corners().findIndex(([a, b]) => Math.abs(a - u) <= 7 && Math.abs(b - v) <= 7)]
    if (!handle && x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height)
      handle = 'move'
    return { x, y, handle }
  }
  canvas.onpointerdown = (e) => {
    if (e.button || !thumb || detail || !box) return
    canvas.setPointerCapture(e.pointerId)
    const pos = point(e)
    drag = { ...pos, handle: e.altKey ? 'new' : pos.handle || 'new', box: { ...box }, moved: false }
    canvas.focus()
  }
  const move = (x, y) => onBox({ ...box, x: clamp(x, 0, w - box.width), y: clamp(y, 0, h - box.height) })
  canvas.onpointermove = (e) => {
    if (!thumb || !box || detail) return
    const { x, y, handle } = point(e)
    if (!drag) {
      canvas.style.cursor = handle === 'move' ? 'move' : handle ? handle + '-resize' : 'crosshair'
      return
    }
    const k = drag.handle,
      b = drag.box
    if (x === drag.x && y === drag.y && !drag.moved) return
    drag.moved = true
    if (k === 'move') return move(b.x + x - drag.x, b.y + y - drag.y)
    const x0 = k === 'new' ? drag.x : k.includes('w') ? b.x + b.width : b.x
    const y0 = k === 'new' ? drag.y : k.includes('n') ? b.y + b.height : b.y
    const x1 = k === 'n' || k === 's' ? b.x + b.width : x
    const y1 = k === 'w' || k === 'e' ? b.y + b.height : y
    onBox({
      x: Math.min(w - 1, x0, x1),
      y: Math.min(h - 1, y0, y1),
      width: Math.max(1, Math.abs(x1 - x0)),
      height: Math.max(1, Math.abs(y1 - y0)),
    })
  }
  canvas.onpointerup = () => {
    if (drag && !drag.moved && drag.handle === 'new')
      move(Math.round(drag.x - box.width / 2), Math.round(drag.y - box.height / 2))
    drag = null
  }
  canvas.onlostpointercapture = () => {
    drag = null
  }
  canvas.onkeydown = (e) => {
    if (detail || !thumb || !box) return
    const dir = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key]
    if (!dir) return
    e.preventDefault()
    const k = e.shiftKey ? 10 : 1
    move(box.x + dir[0] * k, box.y + dir[1] * k)
  }
  const watch = new ResizeObserver(draw)
  watch.observe(canvas)
  return {
    set(image, width, height) {
      drag = box = null
      canvas.style.cursor = 'default'
      thumb = image
      detail = null
      w = width
      h = height
      draw()
    },
    detail(image) {
      detail = image
      canvas.style.cursor = image ? 'default' : 'crosshair'
      draw()
    },
    rect(r) {
      box = r
      draw()
    },
    close() {
      watch.disconnect()
      cancelAnimationFrame(frame)
    },
  }
}
