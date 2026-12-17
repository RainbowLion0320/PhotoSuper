import {
  hueSpan,
  hueCenter,
  turn,
  angleDelta,
  rangeKeys,
  rangeWeight,
  moveRangePoint,
} from '../core/hue-range.js'
import { hslToRgb } from '../core/colors.js'
import { makeColorTransform } from '../core/tone.js'
import { clamp01 } from '../core/blend.js'

const rad = Math.PI / 180
const point = (a, r) => [r * Math.cos(a * rad), r * Math.sin(a * rad)]
const rgb = (v) => 'rgb(' + v.map((n) => Math.round(255 * clamp01(n))).join(',') + ')'
const solid = (angle, sat = 100, light = 50) => 'hsl(' + angle + ' ' + sat + '% ' + light + '%)'
const tau = 2 * Math.PI
function arc(ctx, from, to, r, width, color) {
  ctx.beginPath()
  ctx.arc(0, 0, r, from * rad, to * rad)
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke()
}
function wheel(canvas, range, current, transform) {
  const c = canvas.getContext('2d')
  c.setTransform(2, 0, 0, 2, 0, 0)
  c.clearRect(0, 0, 160, 160)
  c.translate(80, 80)
  const band = range && Object.fromEntries(rangeKeys.map((k, i) => [k, range[i]]))
  const input = [],
    output = []
  for (let i = 0; i < 360; i++) {
    const w = range ? rangeWeight(i / 360, band) : 1
    arc(c, i, i + 1.8, 59, 14, solid(i, 72, 20 + 36 * w))
    hslToRgb(input, i / 360, 0.9, 0.5)
    transform(output, ...input)
    arc(c, i, i + 1.9, 47, 6, rgb(output))
  }
  for (let i = 0; i < 12; i++) {
    const p = point(i * 30, 70),
      q = point(i * 30, i % 2 ? 72 : 75)
    c.beginPath()
    c.moveTo(...p)
    c.lineTo(...q)
    c.strokeStyle = '#6e757b'
    c.lineWidth = 1
    c.stroke()
  }
  if (range) {
    const [a, b, d, e] = hueSpan(range)
    arc(c, a, e, 68, 1.8, '#afb8bc')
    arc(c, b, d, 68, 3.4, '#fff')
    for (const [i, deg] of range.entries()) {
      const inner = i === 1 || i === 2
      c.save()
      c.rotate(deg * rad)
      c.fillStyle = '#f1f3f5'
      c.strokeStyle = '#181b20'
      c.lineWidth = 1.5
      c.beginPath()
      if (inner) c.rect(44, -2.6, 23, 5.2)
      else {
        c.moveTo(66, 0)
        c.lineTo(78, 5)
        c.lineTo(78, -5)
        c.closePath()
      }
      c.fill()
      c.stroke()
      c.restore()
    }
  }
  const angle = range ? hueCenter(range) : current
  c.fillStyle = '#191c20'
  c.beginPath()
  c.arc(0, 0, 37, 0, tau)
  c.fill()
  if (angle != null) {
    hslToRgb(input, angle / 360, 0.84, 0.5)
    transform(output, ...input)
    c.fillStyle = rgb(input)
    c.beginPath()
    c.arc(-9, -10, 9, 0, tau)
    c.fill()
    c.fillStyle = rgb(output)
    c.beginPath()
    c.arc(9, -10, 9, 0, tau)
    c.fill()
  }
  c.font = '600 12px sans-serif'
  c.fillStyle = '#eff2f4'
  c.textAlign = 'center'
  c.fillText(angle == null ? '全图' : angle + '°', 0, angle == null ? 4 : 14)
}
const inset = 8,
  w = 360
function strip(canvas, range, transform) {
  const c = canvas.getContext('2d')
  c.setTransform(2, 0, 0, 2, 0, 0)
  c.clearRect(0, 0, 376, 52)
  c.translate(inset, 0)
  const input = [],
    out = []
  const row = range && Object.fromEntries(rangeKeys.map((k, i) => [k, range[i]]))
  for (let i = 0; i < w; i++) {
    c.fillStyle = solid(i, 90, 50)
    c.fillRect(i, 1, 1, 14)
    hslToRgb(input, i / w, 0.9, 0.5)
    transform(out, ...input)
    c.fillStyle = rgb(out)
    c.fillRect(i, 37, 1, 14)
    if (row) {
      const t = rangeWeight(i / w, row)
      if (t > 0) {
        c.fillStyle = 'rgba(228,234,243,' + (0.22 + 0.55 * t) + ')'
        c.fillRect(i, 19, 1, 14)
      }
    }
  }
  if (range)
    for (const [i, x] of range.entries()) {
      c.fillStyle = '#f3f5f6'
      c.strokeStyle = '#111417'
      c.lineWidth = 1.3
      c.beginPath()
      if (i === 0 || i === 3) {
        c.moveTo(x, 18)
        c.lineTo(x - 6, 32)
        c.lineTo(x + 6, 32)
        c.closePath()
      } else c.rect(x - 2.5, 16, 5, 20)
      c.fill()
      c.stroke()
    }
}
export function hueAxis(q, doc, set, begin) {
  const ring = q('[data-wheel]'),
    bar = q('[data-hue-strip]')
  let active,
    drag,
    selected = 1
  for (const canvas of [ring, bar]) {
    const circular = canvas === ring
    function at(e) {
      const b = canvas.getBoundingClientRect()
      const x = (e.clientX - b.left) / b.width,
        y = (e.clientY - b.top) / b.height
      if (circular) {
        const u = x * 160 - 80,
          v = y * 160 - 80
        return { angle: turn(Math.atan2(v, u) / rad), radius: Math.hypot(u, v) }
      }
      return { angle: x * 376 - inset, radius: y * 52 }
    }
    canvas.onpointerdown = (e) => {
      if (!active || e.button !== 0) return
      const { angle, radius } = at(e)
      if (circular && radius < 39) return
      const distances = active.map((x, i) => {
        let d = Math.abs(angleDelta(angle, x))
        const inside = i === 1 || i === 2
        if (circular) d += Math.abs(radius - (inside ? 56 : 72)) * 0.4
        return d
      })
      const near = Math.min(...distances)
      const index = near < (circular ? 14 : 9) ? distances.indexOf(near) : e.shiftKey ? 'core' : 'all'
      if (Number.isInteger(index)) selected = index
      begin()
      drag = { start: active, index, angle, delta: 0 }
      canvas.focus()
      canvas.setPointerCapture(e.pointerId)
      e.preventDefault()
    }
    canvas.onpointermove = (e) => {
      if (!drag || !canvas.hasPointerCapture(e.pointerId)) return
      const { angle } = at(e)
      drag.delta += circular ? angleDelta(angle, drag.angle) : angle - drag.angle
      drag.angle = angle
      set(moveRangePoint(drag.start, drag.index, drag.delta))
    }
    canvas.onlostpointercapture = () => {
      drag = null
    }
    canvas.onkeydown = (e) => {
      if (!active) return
      if (['1', '2', '3', '4'].includes(e.key)) {
        selected = +e.key - 1
        return
      }
      const step = { ArrowUp: 1, ArrowRight: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]
      if (!step) return
      e.preventDefault()
      e.stopPropagation()
      begin()
      set(moveRangePoint(active, e.altKey ? 'all' : selected, (e.shiftKey ? 10 : 1) * step))
    }
  }
  return (a, range) => {
    active = range
    const f = makeColorTransform(a, doc)
    const h = a.colorize ? a.colorization?.hue : null
    wheel(ring, range, h, f)
    strip(bar, range, f)
    for (const c of [ring, bar]) {
      c.style.cursor = range ? 'grab' : 'default'
      c.tabIndex = range ? 0 : -1
    }
  }
}
