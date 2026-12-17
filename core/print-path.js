import { check } from './surface.js'
import { dec } from './pdf-writer.js'
export function pathClip(doc, postscript = false) {
  const op = postscript ? [' moveto', ' curveto', 'closepath', 'eoclip newpath'] : [' m', ' c', 'h', 'W* n']
  const path = doc.savedPaths?.find((p) => doc.clippingPath && p.name === doc.clippingPath.name)
  check(path?.paths?.length, '请在路径面板指定剪贴路径')
  const lines = []
  const xy = (x, y) => dec(x / doc.width) + ' ' + dec(1 - y / doc.height)
  for (const curve of path.paths) {
    check(!curve.open && curve.knots.length > 1, '剪贴路径仅支持闭合子路径')
    check(
      !curve.operation || ['combine', 'exclude', 'subtract'].includes(curve.operation),
      '此剪贴路径运算不适合印刷奇偶填充',
    )
    const pts = curve.knots.map((p) => p.points)
    lines.push(xy(pts[0][2], pts[0][3]) + op[0])
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i],
        b = pts[(i + 1) % pts.length]
      lines.push(xy(a[4], a[5]) + ' ' + xy(b[0], b[1]) + ' ' + xy(b[2], b[3]) + op[1])
    }
    lines.push(op[2])
  }
  if (postscript) lines.unshift('newpath')
  return lines.join('\n') + '\n' + op[3] + '\n'
}
