import { rulerData } from '../core/measurements.js'
import { $ } from './ui.js'

export function decimal(n, places = 2) {
  if (n == null || !Number.isFinite(n)) return '—'
  return n !== 0 && Math.abs(n) < 10 ** -places
    ? Number(n.toPrecision(3)).toString()
    : Number(n.toFixed(places)).toString()
}
export function lineValues(points, scale) {
  if (!points) return ''
  try {
    const r = rulerData(points, scale)
    return (
      `L  ${decimal(r.length)} ${scale?.units || 'px'}     ${decimal(r.angle)}°` +
      (points.length === 3 ? `     L₂  ${decimal(r.secondLength)}     ∠ ${decimal(r.includedAngle)}°` : '')
    )
  } catch {
    return ''
  }
}
export function drawAnalysis({ tab, paper, viewport, tool }, s, draft, d) {
  const canvas = $('#analysisOverlay')
  const lines = draft?.line || d.rulerPoints
  const groups = s.hideCount ? [] : d.countGroups || []
  const marked = s.hideNotes ? [] : d.notes || []
  const samples = s.hideSamples ? [] : d.samplers || []
  const ruler = lines && (tool() === 'rulerTool' || s.showRuler)
  if (!ruler && !marked.length && !groups.length && !samples.length) {
    if (!canvas.hidden) {
      canvas.width = 0
      canvas.hidden = true
    }
    return
  }
  canvas.hidden = false
  const ratio = Math.min(devicePixelRatio, 2.5)
  const w = viewport.clientWidth,
    h = viewport.clientHeight,
    z = tab().zoom
  const dx = paper.offsetLeft,
    dy = paper.offsetTop
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio)
    canvas.height = Math.round(h * ratio)
  }
  const g = canvas.getContext('2d')
  g.setTransform(ratio, 0, 0, ratio, 0, 0)
  g.clearRect(0, 0, w, h)
  const xy = (p, kind, i, j) => {
    if (draft?.kind === kind && draft.index === i && draft.group === j) p = draft.p
    return [Math.round(dx + p.x * z) + 0.5, Math.round(dy + p.y * z) + 0.5]
  }
  const outside = (x, y) => x < -100 || y < -100 || x > w + 100 || y > h + 100
  const ring = (x, y, r) => {
    g.beginPath()
    g.arc(x, y, r, 0, Math.PI * 2)
  }
  const path = (coords, closed = false) => {
    g.beginPath()
    for (let i = 0; i < coords.length; i += 2) g[i ? 'lineTo' : 'moveTo'](coords[i], coords[i + 1])
    if (closed) g.closePath()
  }
  const ink = '#101419',
    white = '#fff',
    mint = '#80ffda'
  const outline = (fill = white, width = 1) => {
    g.lineWidth = width + 2
    g.strokeStyle = ink
    g.stroke()
    g.lineWidth = width
    g.strokeStyle = fill
    g.stroke()
  }
  const text = (s, x, y, color) => {
    g.lineWidth = 2.5
    g.strokeStyle = '#0f1013de'
    g.strokeText(s, x, y)
    g.fillStyle = color
    g.fillText(s, x, y)
  }
  g.lineJoin = 'round'
  groups.forEach((a, j) => {
    if (!a.visible) return
    const r = Math.min(10, Math.max(1, a.size)),
      size = Math.max(8, Math.min(72, a.fontSize))
    g.font = `600 ${size}px system-ui, sans-serif`
    const dense = a.points.length > 1800,
      used = dense ? new Set() : null
    for (let i = 0; i < a.points.length; i++) {
      const [x, y] = xy(a.points[i], 'count', i, j)
      if (outside(x, y)) continue
      const active = tool() === 'count' && j === s.group && i === s.point
      if (active) {
        ring(x, y, r + 4)
        outline()
      }
      ring(x, y, r)
      g.fillStyle = a.color
      g.fill()
      g.lineWidth = 1
      g.strokeStyle = ink
      g.stroke()
      if (dense && !active) {
        const cell = (Math.floor(x / (size * 3)) + 10) * 100000 + Math.floor(y / (size * 1.25))
        if (used.has(cell)) continue
        used.add(cell)
      }
      text(String(i + 1), x + r + 3, y + size * 0.32, a.color)
    }
  })
  g.font = '600 11px system-ui, sans-serif'
  samples.forEach((p, i) => {
    const [x, y] = xy(p, 'sampler', i)
    if (outside(x, y)) return
    const c = tool() === 'sampler' && i === s.sampler ? mint : white
    ring(x, y, 6)
    outline(c)
    path([x - 9, y, x + 9, y])
    outline(c)
    path([x, y - 9, x, y + 9])
    outline(c)
    text('#' + (i + 1), x + 9, y - 7, c)
  })
  marked.forEach((n, i) => {
    const [x, y] = xy(n, 'note', i)
    if (outside(x, y)) return
    path([x, y, x + 11, y, x + 17, y + 6, x + 17, y + 19, x, y + 19], true)
    g.fillStyle = n.color
    g.fill()
    if (s.note === i && tool() === 'note') outline(white, 1.5)
    else {
      g.strokeStyle = ink
      g.lineWidth = 1
      g.stroke()
    }
    path([x + 11, y, x + 11, y + 6, x + 17, y + 6])
    g.strokeStyle = ink
    g.lineWidth = 1
    g.stroke()
    for (let k = 9; k <= 15; k += 3) {
      path([x + 3, y + k, x + (k === 15 ? 9 : 14), y + k])
      g.stroke()
    }
  })
  if (!ruler) return
  const [a, b, c] = lines.map((p) => xy(p, 'ruler'))
  for (const end of [b, c]) {
    if (!end) continue
    path([...a, ...end])
    outline(mint)
    for (const [x, y] of [a, end]) {
      path([x - 5, y - 5, x + 5, y + 5])
      outline()
      path([x + 5, y - 5, x - 5, y + 5])
      outline()
    }
  }
  if (c) {
    const start = Math.atan2(b[1] - a[1], b[0] - a[0]),
      end = Math.atan2(c[1] - a[1], c[0] - a[0])
    const r = Math.min(
      32,
      Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.4,
      Math.hypot(c[0] - a[0], c[1] - a[1]) * 0.4,
    )
    g.beginPath()
    g.arc(...a, r, start, end, Math.sin(end - start) < 0)
    outline()
  }
  const label = lineValues(lines, d.measureScale)
  if (!label) return
  const tw = g.measureText(label).width + 16
  const x = Math.max(1, Math.min(w - tw, (a[0] + b[0] - tw) * 0.5)),
    y = Math.max(1, Math.min(h - 24, (a[1] + b[1]) * 0.5 - 33))
  g.fillStyle = '#15191eee'
  g.fillRect(x, y, tw, 23)
  g.fillStyle = white
  g.fillText(label, x + 8, y + 15)
}
export function closestPoint(points, p, r) {
  let index = -1
  if (points)
    for (let i = points.length - 1; i >= 0; i--) {
      const t = points[i],
        delta = Math.hypot(p.x - t.x, p.y - t.y)
      if (delta < r) {
        index = i
        r = delta
      }
    }
  return index
}
export function nearLine(a, b, p, r) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)
  return t >= 0 && t <= 1 && Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) <= r
}
export function rulerDraft(a, p, shift) {
  const { initial, origin, index } = a
  if (index === -1) return initial.map((v) => ({ x: v.x + p.x - origin.x, y: v.y + p.y - origin.y }))
  const fixed = initial[index === 0 ? 1 : 0]
  if (shift) {
    const dx = p.x - fixed.x,
      dy = p.y - fixed.y
    const t = (Math.round((Math.atan2(dy, dx) * 4) / Math.PI) * Math.PI) / 4
    const len = Math.hypot(dx, dy)
    p = { x: fixed.x + Math.cos(t) * len, y: fixed.y + Math.sin(t) * len }
  }
  const line = initial.slice()
  line[index] = p
  return line
}
