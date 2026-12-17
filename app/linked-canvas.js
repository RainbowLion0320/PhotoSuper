// Linked document coordinates for high-DPI before/after editors. Scale the
// viewport rather than allocating a huge canvas at the user's zoom level.
export function linkedCanvas(panes, { width, height }, options = {}) {
  let x = width / 2,
    y = height / 2,
    zoom = 1,
    fit = true,
    drag,
    space = false,
    frame,
    closed = false
  let view
  const fitZoom = () =>
    Math.min(...panes.map((c) => Math.min((c.clientWidth - 12) / width, (c.clientHeight - 12) / height)))
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
  function point(e, c = e.currentTarget) {
    const rect = c.getBoundingClientRect()
    return [
      x + (e.clientX - rect.left - rect.width / 2) / zoom,
      y + (e.clientY - rect.top - rect.height / 2) / zoom,
    ]
  }
  function render() {
    if (closed) return
    if (fit) zoom = Math.max(0.001, fitZoom())
    options.zoom?.(zoom)
    for (let i = 0; i < panes.length; i++) {
      const c = panes[i],
        ctx = c.getContext('2d')
      const w = c.clientWidth,
        h = c.clientHeight
      if (!w || !h) continue
      const r = Math.max(1, Math.min(2, devicePixelRatio || 1))
      const W = Math.round(w * r),
        H = Math.round(h * r)
      if (c.width !== W) c.width = W
      if (c.height !== H) c.height = H
      ctx.resetTransform()
      ctx.clearRect(0, 0, W, H)
      ctx.save()
      ctx.setTransform(zoom * r, 0, 0, zoom * r, W / 2 - x * zoom * r, H / 2 - y * zoom * r)
      ctx.imageSmoothingEnabled = zoom * r < 4
      view = { x, y, zoom, r, width: w, height: h }
      options.draw(ctx, i, view)
      ctx.restore()
    }
  }
  function draw() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(render)
  }
  function focus(rect) {
    fit = !rect
    x = rect ? rect.x + rect.width / 2 : width / 2
    y = rect ? rect.y + rect.height / 2 : height / 2
    if (rect)
      zoom = clamp(
        Math.min(...panes.map((c) => Math.min(c.clientWidth / rect.width, c.clientHeight / rect.height))) *
          0.72,
        0.001,
        64,
      )
    draw()
  }
  function scale(value, anchor = [x, y]) {
    const z = clamp(value, Math.min(0.02, fitZoom()), 64)
    x = clamp(anchor[0] + ((x - anchor[0]) * zoom) / z, 0, width)
    y = clamp(anchor[1] + ((y - anchor[1]) * zoom) / z, 0, height)
    zoom = z
    fit = false
    draw()
  }
  const down = (e) => {
    if (e.code === 'Space' && !e.target.closest('input,textarea,select,button')) {
      space = true
      e.preventDefault()
    }
  }
  const up = (e) => {
    if (e.code === 'Space') space = false
  }
  const reset = () => {
    space = false
  }
  const observer = new ResizeObserver(draw)
  window.addEventListener('keydown', down)
  window.addEventListener('keyup', up)
  window.addEventListener('blur', reset)
  panes.forEach((canvas, i) => {
    observer.observe(canvas)
    canvas.onwheel = (e) => {
      e.preventDefault()
      scale(zoom * Math.exp(-clamp(e.deltaY, -160, 160) * (e.ctrlKey ? 0.011 : 0.0025)), point(e))
    }
    canvas.onpointerdown = (e) => {
      if (e.button === 2 || drag) return
      const [u, v] = point(e)
      const pan = space || e.button === 1 || !options.start?.(i, e, u, v)
      drag = { pid: e.pointerId, pan, sx: e.clientX, sy: e.clientY, x, y }
      canvas.setPointerCapture(e.pointerId)
      if (pan) canvas.classList.add('panning')
      draw()
    }
    canvas.onpointermove = (e) => {
      if (drag?.pid === e.pointerId) {
        if (drag.pan) {
          x = clamp(drag.x - (e.clientX - drag.sx) / zoom, 0, width)
          y = clamp(drag.y - (e.clientY - drag.sy) / zoom, 0, height)
          fit = false
        } else options.move?.(i, e, ...point(e))
        draw()
      } else if (options.hover?.(i, e, ...point(e))) draw()
    }
    canvas.onpointerleave = (e) => {
      if (!drag && options.leave?.(i, e)) draw()
    }
    canvas.onpointerup =
      canvas.onpointercancel =
      canvas.onlostpointercapture =
        (e) => {
          if (!drag || e.pointerId !== drag.pid) return
          const { pan } = drag
          drag = null
          canvas.classList.remove('panning')
          if (!pan) options.finish?.(i, e, ...point(e), e.type !== 'pointerup')
          draw()
        }
  })
  render()
  return {
    draw,
    focus,
    scale,
    zoom: () => zoom,
    resize(w, h) {
      if (w === width && h === height) return
      x += (w - width) / 2
      y += (h - height) / 2
      width = w
      height = h
      draw()
    },
    close() {
      closed = true
      observer.disconnect()
      cancelAnimationFrame(frame)
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', reset)
    },
  }
}
