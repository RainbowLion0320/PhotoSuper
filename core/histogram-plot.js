import { surface } from './surface.js'
export const chartColors = {
  red: '#fe7086',
  green: '#70dc98',
  blue: '#65a7fe',
  cyan: '#4bdbed',
  magenta: '#fa7cce',
  yellow: '#ffdc66',
  black: '#b7b9c3',
  lightness: '#d4d8de',
  a: '#f69cb2',
  b: '#f6db94',
  alpha: '#b69cfe',
  plate: '#ffc397',
}
const barScale = { sqrt: Math.sqrt, linear: (v) => v, log: Math.log1p }
export function plotHistogram(
  ctx,
  w,
  h,
  rows,
  { scale = 'sqrt', overlay = false, range, opacity = 0.85, base = '#b7beca' } = {},
) {
  const map = barScale[scale] || barScale.sqrt
  const peak = Math.max(1e-12, ...rows.map((r) => Math.max(...r.bins)))
  ctx.save()
  ctx.globalAlpha = opacity
  for (const row of rows) {
    ctx.fillStyle = chartColors[row.key] || base
    if (overlay) ctx.globalCompositeOperation = 'screen'
    for (let i = 0; i < 256; i++) {
      if (!row.bins[i]) continue
      const y = ((h - 1) * map(row.bins[i])) / map(peak)
      const left = Math.round((i * w) / 256),
        right = Math.round(((i + 1) * w) / 256)
      ctx.fillRect(left, h - y, Math.max(1, right - left), y)
    }
  }
  ctx.restore()
  if (range) {
    const [lo, hi] = range
    ctx.save()
    ctx.fillStyle = '#75e4ca3d'
    ctx.fillRect((lo * w) / 256, 0, ((hi - lo + 1) * w) / 256, h)
    ctx.fillStyle = '#91f5d3'
    for (const i of [lo, hi + 1]) ctx.fillRect(Math.min(w - 1, (i * w) / 256), 0, 1, h)
    ctx.restore()
  }
}
export function histogramPreview(data, channel, range) {
  const canvas = surface(512, 216)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#202329'
  ctx.fillRect(0, 0, 512, 216)
  ctx.fillStyle = '#333842'
  for (let x = 64; x < 512; x += 64) ctx.fillRect(x, 0, 1, 196)
  for (let y = 49; y < 196; y += 49) ctx.fillRect(0, y, 512, 1)
  const keys = channel ? [channel] : data.components
  plotHistogram(
    ctx,
    512,
    196,
    keys.map((k) => data.table[k]),
    { overlay: keys.length > 1, range },
  )
  for (let x = 0; x < 256; x++) {
    ctx.fillStyle = 'rgb(' + [x, x, x] + ')'
    ctx.fillRect(x * 2, 200, 2, 16)
  }
  return canvas
}
