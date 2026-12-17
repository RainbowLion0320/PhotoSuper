import { deviceComposite } from './component-edit.js'
import { separatedMode } from './process-pixels.js'
import { check, surface } from './surface.js'
import { attachData } from './precision.js'
import { layerBounds, pageRect } from './geometry-plan.js'
import { selectionBounds } from './selection-mask.js'
import { editGeometry } from './geometry.js'
import { renderDocument, renderPrecise } from './compositor.js'
import { pruneAssets } from './linked-data.js'
import { refreshLocks, pruneSingleLinks } from './layer-options.js'

export const stackOps = [
  'group',
  'ungroup',
  'reorder',
  'align',
  'distribute',
  'mergeLayers',
  'deleteLayers',
  'emptyGroup',
]
export const orders = ['above', 'below', 'insideTop', 'insideBottom', 'front', 'back', 'up', 'down']
export const alignments = ['left', 'centerX', 'right', 'top', 'centerY', 'bottom']
export const distributes = [...alignments, 'gapX', 'gapY']
export const mergeModes = ['selected', 'down', 'visible', 'stamp', 'flatten', 'active']

function walk(list, fn, parent = null) {
  for (const [index, l] of list.entries()) {
    fn({ l, index, list, parent })
    if (l.children) walk(l.children, fn, l)
  }
}
function descendants(list) {
  const out = []
  walk(list, (r) => out.push(r.l))
  return out
}
// Traversal order gives stable bottom-to-top stacking across different groups.
// An explicitly selected group already contains all its selected descendants.
export function topRows(d, ids) {
  check(
    Array.isArray(ids) && ids.length > 0 && ids.length <= 4096 && new Set(ids).size === ids.length,
    '请指定不重复的图层',
  )
  const requested = new Set(ids)
  const result = [],
    children = new Set()
  walk(d.layers, (r) => {
    const under = r.parent && children.has(r.parent)
    if (under) children.add(r.l)
    if (requested.delete(r.l.id) && !under) {
      result.push(r)
      children.add(r.l)
    }
  })
  check(!requested.size, '找不到图层 ' + [...requested].join(', '))
  return result
}
function removable(rows) {
  check(
    rows.every((r) => !r.l.locked && !r.parent?.locked),
    '图层或父组已锁定',
  )
}
function movable(rows) {
  removable(rows)
  check(
    rows.every((r) => !r.l.background),
    '原始背景层必须留在底部，请先解锁或复制背景层',
  )
}
function sameList(rows) {
  const list = rows[0].list
  check(
    rows.every((v) => v.list === list),
    '请先选择同级图层',
  )
  return list
}
function removeRows(rows) {
  for (const { list, index } of [...rows].reverse()) list.splice(index, 1)
}
function fixClipping(lists, mark) {
  for (const list of new Set(lists)) {
    if (list[0]?.clipping) {
      list[0].clipping = false
      mark(list[0], 'clipping')
    }
  }
}
function deleted(d, removed) {
  const ls = descendants(removed)
  if (d.txtCache && !d.textDocument)
    check(!ls.some((l) => l.type === 'text'), '此操作会破坏无法重建的全局文字索引')
  check(d.layers.length, '至少保留一个图层')
  pruneAssets(d, ls, descendants(d.layers))
  if (ls.some((l) => l.linkGroup)) pruneSingleLinks(d)
}
function group(d, o, rows, { make, mark }) {
  movable(rows)
  const children = rows.map((r) => r.l)
  check(!children.some((c) => c.artboard), '画板必须位于顶层')
  const list = sameList(rows)
  const index = rows.at(-1).index - rows.length + 1
  const result = make(d, o.name ?? '组 ' + d.nextId, { type: 'group', children, blendMode: 'pass through' })
  removeRows(rows)
  list.splice(index, 0, result)
  fixClipping([list, children], mark)
  return result.id
}
function ungroup(d, o, rows, { mark }) {
  movable(rows)
  let active = null
  for (const { l, list, index, parent } of [...rows].reverse()) {
    check(l.children && !l.artboard, '请选择普通图层组')
    const styled =
      l.effects ||
      l.mask ||
      l.vectorMask ||
      l.clipping ||
      (l.opacity ?? 1) < 1 ||
      (l.fillOpacity ?? 1) < 1 ||
      l.knockout ||
      l.channelBlendingRestrictions?.length
    check(
      !styled || o.discardGroupEffects === true,
      '该组包含独立蒙版或混合属性。解组将丢弃组属性，请确认或先复制',
    )
    if (l.hidden)
      for (const c of l.children) {
        c.hidden = true
        mark(c, 'hidden')
      }
    list.splice(index, 1, ...l.children)
    active ??= l.children.at(-1)?.id ?? list[index]?.id ?? list[index - 1]?.id ?? parent?.id
  }
  check(d.layers.length, '至少保留一个图层')
  if (rows.some((r) => r.l.linkGroup)) pruneSingleLinks(d)
  fixClipping(
    rows.map((r) => r.list),
    mark,
  )
  return active ?? d.layers.at(-1).id
}
function arrange(d, o, rows, { locate, mark }) {
  movable(rows)
  const where = o.where
  check(orders.includes(where), '未知图层顺序')
  const layers = rows.map((r) => r.l),
    moving = new Set(layers)
  let dest
  if (['above', 'below', 'insideTop', 'insideBottom'].includes(where)) {
    const target = locate(d, o.relativeTo)
    check(!descendants(layers).includes(target.l), '不能将组移入自身或自己的子组')
    const inside = where.startsWith('inside')
    check(!inside || target.l.children, '拖放目标不是图层组')
    const parent = inside ? target.l : topRows(d, [target.l.id])[0].parent
    check(!parent?.locked, '目标组已锁定')
    dest = inside ? target.l.children : target.list
    check(dest === d.layers || !layers.some((l) => l.artboard), '画板必须位于顶层')
    check(!parent || !layers.some((l) => l.protected?.artboards && parent.artboard), '图层已锁定画板嵌套')
    removeRows(rows)
    const i = inside
      ? where === 'insideTop'
        ? dest.length
        : 0
      : dest.indexOf(target.l) + Number(where === 'above')
    check(!dest[0]?.background || i !== 0, '无法放到背景下方')
    dest.splice(i, 0, ...layers)
  } else {
    dest = sameList(rows)
    const first = Number(!!dest[0]?.background)
    if (where === 'front' || where === 'back') {
      removeRows(rows)
      dest.splice(where === 'front' ? dest.length : first, 0, ...layers)
    } else {
      const step = where === 'up' ? 1 : -1
      for (let i = step > 0 ? dest.length - 2 : first + 1; i >= first && i < dest.length; i -= step) {
        const j = i + step
        if (j >= first && j < dest.length && moving.has(dest[i]) && !moving.has(dest[j]))
          [dest[i], dest[j]] = [dest[j], dest[i]]
      }
    }
  }
  fixClipping([dest, ...rows.map((r) => r.list)], mark)
  return o.ids?.at(-1) ?? o.id
}
function position(d, o, rows, api) {
  const distribute = o.op === 'distribute',
    edge = o.edge
  check((distribute ? distributes : alignments).includes(edge), '未知的对齐方式')
  const x = ['left', 'centerX', 'right', 'gapX'].includes(edge),
    gap = edge.startsWith('gap')
  const low = x ? 'left' : 'top',
    high = x ? 'right' : 'bottom'
  const coord = (b) =>
    gap ? b[low] : edge === low ? b[low] : edge === high ? b[high] : (b[low] + b[high]) / 2
  const frames = rows.map(({ l }) => {
    const b = layerBounds(d, [l])
    return { l, b, start: coord(b), len: b[high] - b[low] }
  })
  const target = o.relative ?? (d.selection ? 'selection' : rows.length > 1 ? 'layers' : 'canvas')
  check(['selection', 'layers', 'canvas'].includes(target), '未知的对齐参考范围')
  if (target === 'selection') check(d.selection, '请先建立选区')
  const bounds =
    target === 'selection'
      ? selectionBounds(d.selection)
      : target === 'canvas'
        ? pageRect(d)
        : layerBounds(
            d,
            rows.map((r) => r.l),
          )
  if (distribute) {
    check(frames.length >= (target === 'layers' ? 3 : 2), '分布操作需要更多图层')
    frames.sort((a, b) => a.start - b.start)
    const start = gap || target !== 'layers' ? bounds[low] : frames[0].start
    const end = gap || target !== 'layers' ? bounds[high] : frames.at(-1).start
    const interval = (end - start - (gap ? frames.reduce((s, v) => s + v.len, 0) : 0)) / (frames.length - 1)
    let cursor = start
    for (const v of frames) {
      v.delta = Math.round(cursor - v.start)
      cursor += interval + (gap ? v.len : 0)
    }
  } else for (const v of frames) v.delta = Math.round(coord(bounds) - v.start)
  for (const { l, delta } of frames) {
    if (delta === 0) continue
    editGeometry(
      d,
      { op: 'transform', id: l.id, linked: false, matrix: [1, 0, 0, 1, x ? delta : 0, x ? 0 : delta] },
      api,
    )
  }
  return o.ids?.at(-1) ?? o.id
}
function mergedPixels(d, layers, flatten, composite) {
  const visible = composite ? d : { ...d, layers, baseCount: 0, recompose: true, composite: null }
  let view = visible
  if (flatten) {
    const canvas = surface(d.width, d.height),
      g = canvas.getContext('2d')
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, canvas.width, canvas.height)
    view = {
      ...visible,
      layers: [{ type: 'pixel', canvas, left: 0, top: 0, opacity: 1, blendMode: 'normal' }, ...layers],
      baseCount: 0,
      recompose: true,
      composite: null,
    }
  }
  if (separatedMode(d)) return deviceComposite(view)
  const result = renderDocument(view)
  if (d.depth > 8) attachData(result, renderPrecise(view))
  return result
}
function mergeLayers(d, o, api) {
  const mode =
    o.mode === 'active' ? (api.locate(d, o.id).l.children ? 'selected' : 'down') : (o.mode ?? 'selected')
  check(mergeModes.includes(mode), '未知合并方式')
  const stamp = mode === 'stamp',
    all = stamp || mode === 'flatten' || mode === 'visible'
  const rows = all
    ? d.layers.flatMap((l, index) => (l.hidden && mode !== 'flatten' ? [] : [{ list: d.layers, index, l }]))
    : topRows(d, o.ids ?? [o.id])
  check(rows.length, '没有可见图层')
  const list = sameList(rows)
  if (mode === 'down') {
    check(rows.length === 1 && rows[0].index > 0, '请选择下方有图层的单个图层')
    const index = rows[0].index - 1
    rows.unshift({ index, list, l: list[index] })
  }
  const ls = rows.map((r) => r.l)
  if (!stamp) {
    removable(rows)
    check(!descendants(ls).some((l) => l.locked), '所选图层包含锁定的内容')
    check(!ls.some((l) => l.artboard), '请先单独处理画板或改用盖印可见图层')
  }
  const solo = ls.length === 1 && !all
  const input = solo ? [{ ...ls[0], hidden: false, clipping: false }] : ls
  check(all || !input[0].clipping, '请包含剪贴蒙版的基底图层')
  check(!solo || !ls[0].adjustment, '调整图层需要和受影响的图层一起合并')
  const canvas = mergedPixels(d, input, mode === 'flatten', all && mode !== 'flatten')
  const name =
    o.name ??
    (stamp ? '盖印图层' : mode === 'flatten' ? '背景' : mode === 'down' ? ls[0].name : ls.at(-1).name)
  const made = api.make(d, name, { canvas, hidden: (solo && ls[0].hidden) || false })
  if (stamp) {
    list.push(made)
    d.recompose = true
  } else {
    const index = rows.at(-1).index - rows.length + 1
    removeRows(rows)
    list.splice(index, 0, made)
    deleted(d, ls)
    fixClipping([list], api.mark)
    d.recompose = true
  }
  return made.id
}
export function editStack(d, o, api) {
  if (o.op === 'mergeLayers') return mergeLayers(d, o, api)
  if (o.op === 'emptyGroup') {
    const result = api.make(d, o.name ?? '组 ' + d.nextId, {
      type: 'group',
      children: [],
      blendMode: 'pass through',
    })
    if (o.above != null) {
      const r = topRows(d, [o.above])[0]
      check(!r.parent?.locked, '目标组已锁定')
      r.list.splice(r.index + 1, 0, result)
    } else d.layers.push(result)
    d.recompose = true
    return result.id
  }
  const rows = topRows(d, o.ids ?? [o.id])
  d.recompose = true
  let selected
  switch (o.op) {
    case 'group':
      selected = group(d, o, rows, api)
      break
    case 'ungroup':
      selected = ungroup(d, o, rows, api)
      break
    case 'reorder':
      selected = arrange(d, o, rows, api)
      break
    case 'align':
    case 'distribute':
      selected = position(d, o, rows, api)
      break
    case 'deleteLayers': {
      removable(rows)
      const { list, index, parent } = rows[0]
      removeRows(rows)
      deleted(
        d,
        rows.map((r) => r.l),
      )
      fixClipping(
        rows.map((r) => r.list),
        api.mark,
      )
      selected = list[index]?.id ?? list[index - 1]?.id ?? parent?.id ?? d.layers.at(-1).id
      break
    }
    default:
      throw Error('无法识别的图层操作')
  }
  refreshLocks(d.layers)
  return selected
}
