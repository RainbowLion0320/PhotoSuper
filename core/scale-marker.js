import { defaultScale, scaleFactor } from './measurements.js'
import { surface, check, number, color } from './surface.js'

// The visible scale bar is made of a real shape and text, so another
// editor can change its label independently or hide the group for export.
export function scaleMarker(d, o, { applyOperation, locate }) {
  check(!d.fixedChannels, '添加比例标记需要可以分层的图像模式')
  const scale = d.measureScale || defaultScale
  const length = number(o.length, 1e-12, 1e12),
    pixels = length / scaleFactor(scale)
  check(pixels >= 1 && pixels <= d.width, '比例标记长度需要介于 1 像素与画布宽度之间')
  const thickness = number(o.thickness ?? Math.max(1, Math.round(d.height / 200)), 1, 1024, true)
  const size = number(o.fontSize ?? Math.max(9, Math.min(80, Math.round(d.height / 34))), 1, 1024)
  const font = o.font || 'ArialMT'
  const label = o.text ?? length + ' ' + scale.units
  check(label.trim() && !/[\n\r]/.test(label), '标尺文本不能为空或包含换行')
  const margin = o.margin ?? Math.min(20, Math.floor(d.width * 0.04), Math.floor(d.height * 0.04))
  const gap = Math.max(2, Math.round(size * 0.35))
  const pen = color(o.color || '#ffffff')
  const caption = o.caption !== false
  const ids = []
  let textWidth = 0
  if (caption) {
    const ctx = surface(1, 1).getContext('2d')
    ctx.font = size + 'px "' + font.replaceAll('"', '') + '", sans-serif'
    textWidth = ctx.measureText(label).width
  }
  const groupWidth = Math.max(textWidth, pixels)
  const x = o.x ?? (o.corner?.endsWith('left') ? margin : Math.floor(d.width - groupWidth - margin))
  const y =
    o.y ??
    (o.corner?.startsWith('top')
      ? margin + (caption ? Math.ceil(size) + gap : 0)
      : d.height - margin - thickness)
  check(
    x >= 0 && x + groupWidth <= d.width + 0.5 && y >= (caption ? gap + size : 0) && y + thickness <= d.height,
    '比例标记超出画布，请调整长度、文字或边距',
  )
  const center = x + groupWidth * 0.5
  const line = applyOperation(d, {
    op: 'shape',
    kind: 'rectangle',
    x: center - pixels * 0.5,
    y,
    width: pixels,
    height: thickness,
    color: pen,
    name: '比例线',
  })
  ids.push(line)
  if (!caption) return line
  const textId = applyOperation(d, {
    op: 'text',
    name: '比例文字',
    font,
    size,
    color: pen,
    x: Math.round(x),
    y: y - gap,
    text: label,
  })
  const l = locate(d, textId).l
  const dx = Math.round(center - (l.left + l.canvas.width * 0.5))
  if (dx) applyOperation(d, { op: 'transform', ids: [textId], target: 'layers', matrix: [1, 0, 0, 1, dx, 0] })
  ids.push(textId)
  return applyOperation(d, { op: 'group', ids, name: o.name || '比例标记 · ' + label.slice(0, 80) })
}
