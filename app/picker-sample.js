import { sampleColors } from '../core/measurements.js'

export function sampledInk(doc, value) {
  if (!value.hex || (value.opacity === 0 && !value.pixelColor)) return
  const entry = { hex: value.hex }
  if (value.pixelColor) {
    entry.pixelColor = value.pixelColor
    if (doc.mode === 'CMYK') {
      const [c, m, y, k] = value.cmyk
      entry.nativeColor = { c, m, y, k }
    } else if (doc.mode === 'Lab') {
      const axis = (v) => Math.min(127, Math.max(-128, v))
      const [l, a, b] = value.lab
      entry.nativeColor = { l: Math.min(100, Math.max(0, l)), a: axis(a), b: axis(b) }
    }
  }
  return entry
}

// Modal sampling goes through the document sampler. Do not use pixels of
// the monitor preview, the proof overlay or another application's screen.
export function pickerSample(box, doc, select, invalid) {
  const button = box.querySelector('[data-canvas-pick]')
  const tip = box.querySelector('[data-canvas-note]')
  const canvas = document.querySelector('#picture'),
    viewport = document.querySelector('#viewport')
  if (!canvas || !viewport) {
    button.hidden = true
    return
  }
  let active = false,
    frame = 0
  const within = (x, y, r) => x >= r.left && y >= r.top && x < r.right && y < r.bottom
  function at(x, y) {
    const r = canvas.getBoundingClientRect()
    if (!within(x, y, r) || !within(x, y, viewport.getBoundingClientRect())) return
    return {
      x: Math.floor(((x - r.left) * doc.width) / r.width),
      y: Math.floor(((y - r.top) * doc.height) / r.height),
    }
  }
  function sample(point) {
    const value = sampleColors(doc, [point])[0]
    if (!value.pixelColor) return null
    return sampledInk(doc, value)
  }
  function stop() {
    cancelAnimationFrame(frame)
    frame = 0
    if (!active) return
    active = false
    box.classList.remove('sampling')
    button.focus({ preventScroll: true })
  }
  const caption = (msg, hex = 'transparent') => {
    tip.querySelector('i').style.background = hex
    tip.querySelector('span').textContent = msg
  }
  button.onclick = () => {
    active = true
    box.classList.add('sampling')
    caption('在画布上点取颜色，Esc 返回')
  }
  box.addEventListener('cancel', (e) => {
    if (active) {
      e.preventDefault()
      stop()
    }
  })
  tip.querySelector('button').onclick = stop
  box.addEventListener('close', () => cancelAnimationFrame(frame), { once: true })
  box.addEventListener('pointermove', (e) => {
    if (!active) return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      frame = 0
      const point = at(e.clientX, e.clientY)
      try {
        const pick = point && sample(point)
        caption(
          pick
            ? pick.hex.toUpperCase() + '　' + point.x + ' , ' + point.y
            : point
              ? '这里完全透明，换个位置'
              : '在画布上点取颜色，Esc 返回',
          pick?.hex,
        )
      } catch (err) {
        caption(err.message)
      }
    })
  })
  box.addEventListener('pointerdown', (e) => {
    if (
      e.button !== 0 ||
      e.target !== box ||
      (!active && within(e.clientX, e.clientY, box.getBoundingClientRect()))
    )
      return
    const point = at(e.clientX, e.clientY)
    if (!point) return
    e.preventDefault()
    try {
      const entry = sample(point)
      if (!entry) {
        if (active) caption('这里完全透明，换个位置')
        else invalid('取样点完全透明，请换个位置')
        return
      }
      stop()
      select(entry)
    } catch (err) {
      stop()
      invalid(err.message)
    }
  })
}
