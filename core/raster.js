import { check, number, color, surface, copySurface } from './surface.js'
export { check, number, dimensions, color, surface, copySurface } from './surface.js'
export { blendModes } from './blend.js'
export { renderDocument } from './compositor.js'

export { fontCSS } from './text-style.js'
export { textPixels } from './type-layout.js'

export function stroke(ctx, points, size, ink, erase = false) {
  check(Array.isArray(points) && points.length > 0 && points.length <= 100000, '笔迹点数无效')
  ctx.save()
  ctx.lineWidth = number(size, 0.1, 4096)
  ctx.strokeStyle = color(ink)
  ctx.lineJoin = ctx.lineCap = 'round'
  if (erase) ctx.globalCompositeOperation = 'destination-out'
  ctx.beginPath()
  points.forEach(([x, y], i) => (i ? ctx.lineTo(number(x), number(y)) : ctx.moveTo(number(x), number(y))))
  if (points.length === 1) ctx.lineTo(points[0][0] + 0.01, points[0][1])
  ctx.stroke()
  ctx.restore()
}
export function filterPixels(canvas, filter, value = 1) {
  const ctx = canvas.getContext('2d')
  if (filter === 'blur') {
    number(value, 0, 100)
    check('filter' in ctx, '当前渲染引擎不支持高斯模糊')
    const original = copySurface(canvas)
    ctx.save()
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.filter = 'blur(' + value + 'px)'
    ctx.drawImage(original, 0, 0)
    ctx.restore()
    return
  }
  number(value, 0, 4)
  check(['grayscale', 'invert', 'saturate', 'contrast', 'brightness'].includes(filter), '未知滤镜')
  const p = ctx.getImageData(0, 0, canvas.width, canvas.height),
    a = p.data
  for (let i = 0; i < a.length; i += 4) {
    const gray = 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2]
    for (let j = i; j < i + 3; j++) {
      const v = a[j]
      a[j] =
        filter === 'grayscale'
          ? gray
          : filter === 'invert'
            ? 255 - v
            : filter === 'saturate'
              ? gray + (v - gray) * value
              : filter === 'contrast'
                ? 128 + (v - 128) * value
                : v * value
    }
  }
  ctx.putImageData(p, 0, 0)
}
