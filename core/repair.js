import { check, number, surface } from './surface.js'
import { alphaLocked } from './layer-options.js'
import { calculateSelection } from './selection.js'
import { packedSelection } from './selection-mask.js'
import { pixelWriter } from './ink.js'
import { calculateRepair, repairRotations } from './repair-calc.js'
export { repairRotations } from './repair-calc.js'
import { retouchCanvas, sourceReader, sourceModes } from './retouch-source.js'

export const repairNames = {
  fill: '内容识别填充',
  patch: '修补',
  move: '内容感知移动',
  extend: '内容感知扩展',
}
export const repairOutputs = { new: '新建图层', current: '当前图层', duplicate: '复制图层' }
export const repairMethods = { auto: '自动', texture: '纹理合成', smooth: '平滑延伸' }

function validate(o) {
  for (const [key, options] of Object.entries({
    action: repairNames,
    output: repairOutputs,
    method: repairMethods,
    sample: sourceModes,
    rotation: repairRotations,
  })) {
    if (o[key] != null) check(Object.hasOwn(options, o[key]), '未知的修补参数 ' + key)
  }
  for (const key of ['opacity', 'structure', 'colorAdapt']) if (o[key] != null) number(o[key], 0, 1)
  for (const key of ['ignoreAdjustments', 'mirror', 'scale', 'transparent', 'moveSelection'])
    if (o[key] != null) check(typeof o[key] === 'boolean', key + ' 应为布尔值')
  if (o.seed != null) number(o.seed, 0, 2147483647, true)
  if (o.sourceArea && o.sourceChannel != null) throw Error('请指定取样范围或通道中的一项')
  if (o.method === 'smooth' && (o.sourceId != null || o.sourceCanvas)) throw Error('平滑延伸不接受参考图层')
  if ((o.sourceArea || o.sourceChannel != null) && ['patch', 'extend'].includes(o.action))
    throw Error('直接修补使用偏移量取样，请移除取样范围')
  if (o.above != null && o.output !== 'new') throw Error('只有新建图层才能指定上方位置')
  if (o.action && o.action !== 'fill') {
    check(Array.isArray(o.offset) && o.offset.length === 2, '请拖动选区或指定偏移量')
    o.offset.forEach((v) => number(v, -32768, 32768, true))
    check(o.offset[0] || o.offset[1] || o.sourceId != null, '请移动取样位置')
  }
}

// Resolve every patch from the immutable input. In particular, a short move
// must not sample from the hole it just filled, even when the areas overlap.
export const preparedRepair = Symbol('preview')
export function repairPlan(doc, layer, o) {
  validate(o)
  const s = o.selection && packedSelection(doc, o.selection)
  check(s, '请先选中要修补的区域')
  const sample = o.sample ?? (o.output === 'current' || o.output === 'duplicate' ? 'current' : 'all')
  const base = sourceReader(retouchCanvas(doc, layer, { sample, ignoreAdjustments: o.ignoreAdjustments }))
  const source =
    o.sourceId == null && !o.sourceCanvas
      ? base
      : sourceReader(retouchCanvas(doc, layer, { sourceId: o.sourceId, sourceCanvas: o.sourceCanvas }))
  const sourceArea =
    o.sourceChannel != null
      ? calculateSelection(doc, { kind: 'channel', index: o.sourceChannel })
      : o.sourceArea && packedSelection(doc, o.sourceArea)
  if (o.sourceArea || o.sourceChannel != null) check(sourceArea, '取样范围为空')
  check(!sourceArea || o.method !== 'smooth', '平滑延伸只使用边缘像素，请取消取样范围或使用纹理合成')
  return calculateRepair(doc, s, o, base, source, sourceArea)
}

// Write only the covered areas and keep negative origins and off-canvas pixels.
export function repairResult(plan, layer, opacity = 1) {
  check(opacity > 0, '不透明度需大于 0')
  const { fields } = plan
  const left = Math.min(...fields.map((f) => f.x), layer?.canvas ? layer.left : Infinity)
  const top = Math.min(...fields.map((f) => f.y), layer?.canvas ? layer.top : Infinity)
  const right = Math.max(
    ...fields.map((f) => f.x + f.width),
    layer?.canvas ? layer.left + layer.canvas.width : -Infinity,
  )
  const bottom = Math.max(
    ...fields.map((f) => f.y + f.height),
    layer?.canvas ? layer.top + layer.canvas.height : -Infinity,
  )
  const canvas = surface(right - left, bottom - top)
  const ctx = canvas.getContext('2d')
  if (layer?.canvas) ctx.drawImage(layer.canvas, layer.left - left, layer.top - top)
  const locked = layer && alphaLocked(layer)
  const write = pixelWriter('normal', locked)
  for (const { x, y, width, height, mask, pixels } of fields) {
    const image = ctx.getImageData(x - left, y - top, width, height)
    let touched = false
    for (let i = 0, j = 0; i < mask.length; i++, j += 4) {
      if (!mask[i] || !pixels[j + 3] || (locked && !image.data[j + 3])) continue
      touched = true
      write(
        image.data,
        j,
        pixels[j],
        pixels[j + 1],
        pixels[j + 2],
        (opacity * mask[i] * pixels[j + 3]) / 65025,
      )
    }
    check(touched, '修补没有覆盖有效像素，请检查取样位置和透明度锁定')
    ctx.putImageData(image, x - left, y - top)
  }
  return { left, top, canvas }
}

export function editRepair(doc, o, { locate, mark, command }) {
  const l = locate(doc, o.id).l
  const output = o.output ?? (doc.fixedChannels ? 'current' : 'new')
  const fresh = output === 'new'
  check(!doc.fixedChannels || (!fresh && output === 'current'), '此颜色模式只能输出到当前图层')
  if (!fresh)
    check(
      l.type === 'pixel' && !l.locked && !l.protected?.composite,
      '请选择未锁定的像素图层或输出到新建图层',
    )
  const plan = o[preparedRepair] ?? repairPlan(doc, l, { action: 'fill', ...o, output })
  const result = repairResult(plan, fresh ? null : l, o.opacity)
  const name = o.name ?? repairNames[plan.action]
  let id = l.id
  if (fresh) {
    id = command(doc, {
      op: 'image',
      name,
      canvas: result.canvas,
      x: result.left,
      y: result.top,
      above: o.above ?? (o.sample === 'below' || doc.artboards ? l.id : undefined),
    })
  } else {
    if (output === 'duplicate')
      id = command(doc, { op: 'duplicate', id: l.id, name: o.name ?? l.name.slice(0, 230) + ' · ' + name })
    const target = locate(doc, id).l
    Object.assign(target, result)
    mark(target, 'pixels')
  }
  if (
    (plan.action === 'move' || plan.action === 'extend') &&
    (o.moveSelection ?? doc.selection === o.selection)
  ) {
    doc.previousSelection = doc.selection
    doc.selection = plan.dest
  }
  return id
}
