import { surface, check } from './surface.js'
import { applyOperation, snapshot, renderDocument } from './document.js'

// Work on snapshots, including for the currently selected comp. Its stored
// appearance can differ from the current canvas while the user is editing.
export function renderComp(doc, ref) {
  const trial = snapshot(doc)
  applyOperation(trial, { op: 'comp', action: 'apply', ...ref })
  return renderDocument(trial)
}

export function proofSheet(items, aspect, render) {
  const count = items.length
  check(count && count <= 256, '单张联系表需要 1 至 256 个项目')
  const columns = Math.min(
    count,
    Math.max(1, Math.ceil(Math.sqrt((count * 1.4) / Math.max(0.75, Math.min(2, aspect))))),
  )
  const rows = Math.ceil(count / columns)
  const w = Math.min(640, Math.floor(5600 / columns) - 24)
  const h = Math.min(Math.round(w / Math.max(aspect, 0.65)), Math.floor(5600 / rows) - 68)
  const canvas = surface(columns * (w + 24) + 24, rows * (h + 68) + 18)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#eef0f3'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.imageSmoothingQuality = 'high'
  for (let i = 0; i < count; i++) {
    const item = items[i]
    const image = render(item, i)
    const scale = Math.min(w / image.width, h / image.height)
    const x = (i % columns) * (w + 24) + 24,
      y = Math.floor(i / columns) * (h + 68) + 22
    const width = Math.max(1, Math.round(image.width * scale)),
      height = Math.max(1, Math.round(image.height * scale))
    const left = x + Math.floor((w - width) / 2),
      top = y + Math.floor((h - height) / 2)
    ctx.fillStyle = '#fff'
    ctx.fillRect(left, top, width, height)
    ctx.drawImage(image, left, top, width, height)
    ctx.fillStyle = '#17212c'
    ctx.font = '600 18px "PingFang SC", "Helvetica Neue", sans-serif'
    ctx.fillText(String(i + 1).padStart(2, '0') + '   ' + item.name, x, y + h + 24, w)
    if (item.comment) {
      ctx.fillStyle = '#536272'
      ctx.font = '14px "PingFang SC", sans-serif'
      ctx.fillText(item.comment.replace(/[\n\r]+/g, ' '), x, y + h + 45, w)
    }
  }
  return canvas
}
export function compSheet(doc) {
  const list = doc.layerComps?.list
  check(list?.length, '请先创建图层复合')
  return proofSheet(list, doc.width / doc.height, ({ id }) => renderComp(doc, { compId: id }))
}
