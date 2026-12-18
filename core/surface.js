// The same canvas operations run in WebKit, Chromium and Skia (Node).
import helpers from 'ag-psd/dist/helpers.js'

export function check(value, message) {
  if (!value) throw new Error(message)
}
export function number(v, min = -100000, max = 100000, int = false) {
  check(
    Number.isFinite(v) && (!int || Number.isInteger(v)) && v >= min && v <= max,
    '需要' + min + ' 到 ' + max + ' 之间的' + (int ? '整数' : '数值'),
  )
  return v
}
export const maxCanvasSide = 16384
export const maxCanvasPixels = 40_000_000
export function dimensions(w, h) {
  number(w, 1, maxCanvasSide, true)
  number(h, 1, maxCanvasSide, true)
  check(w * h <= maxCanvasPixels, '单张画布最多 4000 万像素')
}
export function surface(w, h) {
  dimensions(w, h)
  const c = helpers.createCanvas(w, h)
  // Internal layer canvases are repeatedly sampled by the compositor and
  // writer. Request a stable readback path from the first stroke. Switching
  // backends midway can change straight RGB by one unit at translucent edges.
  check(c.getContext('2d', { willReadFrequently: true }), '无法分配画布内存，请关闭其他文档')
  return c
}
export function color(c) {
  check(typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c), '颜色应为 #rrggbb')
  return c
}
export function copySurface(src) {
  const c = surface(src.width, src.height)
  c.getContext('2d').drawImage(src, 0, 0)
  return c
}
