import { check, dimensions } from './surface.js'
import { alignmentPlan } from './align-plan.js'
import { checkCurved, projectLayer } from './align-project.js'
import { rectangularCoverage } from './coverage-rect.js'

export const extentChoices = ['keep', 'extend', 'bounds', 'common']
export const lockedPosition = (l) => !!(l.locked || l.protected?.position)
export function alignmentInputs(doc, o, locate) {
  check(!doc.fixedChannels, '此颜色模式请先转为分层文档')
  check(
    Array.isArray(o.ids) && o.ids.length >= 2 && o.ids.length <= 64 && new Set(o.ids).size === o.ids.length,
    '请选择 2 到 64 个不同的图层',
  )
  const layers = o.ids.map((id) => locate(doc, id).l)
  for (const l of layers)
    check(l.canvas && !l.children && !l.adjustment, '「' + l.name + '」没有可供对齐的像素')
  const locked = layers.filter(lockedPosition)
  check(locked.length <= 1, '只可锁定一个参考图层的位置')
  const reference = o.reference ?? locked[0]?.id
  check(!locked.length || locked[0].id === reference, '请使用已锁定的图层作为参考')
  const extent = o.extent ?? 'extend'
  check(extentChoices.includes(extent), '未知的对齐画布范围')
  const mode = o.interpolation || 'bicubic'
  check(['nearest', 'bilinear', 'bicubic'].includes(mode), '请使用近邻、双线性或双三次插值')
  let planar = locked.length > 0
  if (o.projection === 'spherical' || o.projection === 'cylindrical')
    for (const layer of layers) checkCurved(doc, layer)
  else
    for (const l of layers) {
      try {
        checkCurved(doc, l)
      } catch {
        planar = true
      }
    }
  return { layers, reference, planar, extent, mode }
}

export function alignDocument(doc, o, { locate, applyOperation, mark, snapshot }, session) {
  const { layers, reference, planar, extent, mode } = alignmentInputs(doc, o, locate)
  const plan = alignmentPlan(layers, { ...o, reference, planar })
  const next = snapshot(doc)
  const { left, top, right, bottom } = plan.area
  let x = extent === 'extend' ? Math.min(left, 0) : left,
    y = extent === 'extend' ? Math.min(top, 0) : top
  let width = (extent === 'extend' ? Math.max(right, doc.width) : right) - x
  let height = (extent === 'extend' ? Math.max(bottom, doc.height) : bottom) - y
  if (extent === 'keep') {
    x = y = 0
    width = doc.width
    height = doc.height
  }
  if (extent !== 'common') dimensions(width, height)
  if (plan.poses.some((p) => p.camera)) {
    for (const pose of plan.poses) projectLayer(next, locate(next, pose.id).l, pose, mode, mark)
    next.recompose = next.layersChanged = next.dirty = true
  } else {
    for (const pose of plan.poses) {
      if (plan.reference === pose.id) continue
      applyOperation(next, {
        op: 'transform',
        id: pose.id,
        quad: pose.quad,
        linked: false,
        interpolation: mode,
        scaleStyles: !!o.scaleStyles,
      })
    }
  }
  if (extent === 'common') {
    const area = rectangularCoverage(
      o.ids.map((id) => locate(next, id).l),
      true,
    )
    ;({ x, y, width, height } = area)
  }
  if (x || y || width !== doc.width || height !== doc.height)
    applyOperation(next, { op: 'crop', x, y, width, height, keepSelection: true, deletePixels: false })
  Object.assign(doc, next)
  if (session) session.alignment = { ...plan, canvas: { x, y, width, height } }
  return plan.reference
}
