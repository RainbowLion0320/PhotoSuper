import { check, number } from './surface.js'
import { hexColor, parseHex } from './colors.js'
import { enclosingBounds, pageRect } from './geometry-plan.js'
import {
  automatic,
  isLayerSlice,
  sliceItems,
  userSlices,
  sliceRect,
  sliceBounds,
  sliceForLayer,
  sliceData,
  allocateSlices,
  updateSlices,
  grid,
  guideGrid,
  moveBy,
  arranged,
  clipped,
} from './slice-layout.js'

export const sliceActions = [
  'add',
  'fromLayer',
  'fromGuides',
  'grid',
  'update',
  'duplicate',
  'promote',
  'divide',
  'combine',
  'remove',
  'clear',
  'order',
  'align',
  'distribute',
  'link',
  'unlink',
  'baseName',
]
export const sliceTypes = ['image', 'noImage']
export const slicePositions = ['front', 'back', 'forward', 'backward']
export const sliceEdges = ['left', 'centerX', 'right', 'top', 'centerY', 'bottom', 'gapX', 'gapY']
export const hAlign = ['default', 'left', 'center', 'right']
export const vAlign = ['default', 'top', 'middle', 'bottom', 'baseline']
export const sliceTextKeys = ['name', 'url', 'target', 'message', 'altTag', 'cellText']
function requireText(v, n = 4096) {
  check(typeof v === 'string' && v.length <= n && !v.includes('\0'), '切片文字长度或格式无效')
  return v
}
export function sliceBackground(s) {
  return s.backgroundColorType === 'color' ? hexColor(s.backgroundColor) : s.backgroundColorType || 'none'
}
export function sliceInfo(s) {
  const result = {
    sliceId: s.id,
    groupId: s.groupId,
    origin: s.origin,
    type: s.type,
    ...sliceRect(s.bounds),
    background: sliceBackground(s),
    cellTextIsHTML: !!s.cellTextIsHTML,
    horizontalAlignment: s.horizontalAlignment ?? 'default',
    verticalAlignment: s.verticalAlignment ?? 'default',
  }
  if (isLayerSlice(s)) result.layerId = s.associatedLayerId
  for (const k of sliceTextKeys) result[k] = s[k] || ''
  for (const k of ['leftOutset', 'topOutset', 'rightOutset', 'bottomOutset']) if (s[k]) result[k] = s[k]
  return result
}
export function describeSlices(d) {
  const group = d.slices?.[0]
  if (!group) return
  const rows = sliceItems(d)
  return { baseName: group.groupName || '', bounds: group.bounds, items: rows.map(sliceInfo) }
}
export function findSlice(d, id) {
  const s = sliceItems(d).find((s) => s.id === id)
  check(s, '找不到切片 ' + id)
  return s
}
function option(v, allowed) {
  check(allowed.includes(v), '不支持的切片属性')
  return v
}
function patch(s, o) {
  const r = { ...s }
  for (const k of sliceTextKeys)
    if (o[k] != null) r[k] = requireText(o[k], k === 'name' ? 255 : k === 'cellText' ? 65535 : 4096)
  if (o.type != null) r.type = option(o.type, sliceTypes)
  if (o.cellTextIsHTML != null) {
    check(typeof o.cellTextIsHTML === 'boolean', '请指定 HTML 文字开关')
    r.cellTextIsHTML = o.cellTextIsHTML
  }
  if (o.horizontalAlignment != null) r.horizontalAlignment = option(o.horizontalAlignment, hAlign)
  if (o.verticalAlignment != null) r.verticalAlignment = option(o.verticalAlignment, vAlign)
  if (o.background != null) {
    const none = o.background === 'none',
      matte = o.background === 'matte'
    r.backgroundColorType = none ? 'none' : matte ? 'matte' : 'color'
    r.backgroundColor = none
      ? { r: 0, g: 0, b: 0, a: 0 }
      : matte
        ? { r: 255, g: 255, b: 255, a: 0 }
        : { ...parseHex(o.background), a: 255 }
  }
  return r
}
function rectangle(o, b) {
  const left = number(o.x ?? b?.left, -1000000, 1000000, true),
    top = number(o.y ?? b?.top, -1000000, 1000000, true)
  const width = number(o.width ?? b?.right - b?.left, 1, 1000000, true),
    height = number(o.height ?? b?.bottom - b?.top, 1, 1000000, true)
  return sliceBounds({ x: left, y: top, width, height })
}
function selected(d, o) {
  const ids = o.sliceIds || [o.sliceId ?? d.activeSlice]
  check(ids.length && new Set(ids).size === ids.length && ids.length <= 4096, '请先选择切片')
  return ids.map((id) => findSlice(d, id))
}
function allowed(rows) {
  check(
    rows.every((s) => !isLayerSlice(s)),
    '图层切片会跟随图层，请先转换为用户切片',
  )
}
export function editSlices(d, o, locate) {
  const k = option(o.action, sliceActions),
    ids = allocateSlices(d)
  let users = userSlices(d)
  const take = (s) => (d.activeSlice = s?.id)
  const make = (b, data = o) => patch(sliceData(ids.id(), ids.group(), 'userGenerated', b), data)
  const appendNew = (rows, replace = false) => {
    if (!rows.length) return
    users = replace ? rows : [...users, ...rows]
    take(rows[0])
  }
  let base = d.slices?.[0]?.groupName || ''
  if (o.baseName != null) base = requireText(o.baseName, 255)
  if (k === 'baseName') base = requireText(o.baseName, 255)
  else if (k === 'add') {
    const b = rectangle(o)
    check(clipped(b, d), '新切片应与画布相交')
    appendNew([make(b)])
  } else if (k === 'fromLayer') {
    check(!d.fixedChannels, '固定通道模式不能保存原生图层切片')
    const l = locate(d, o.id).l
    check(!users.some((s) => s.associatedLayerId === l.id && isLayerSlice(s)), '此图层已有切片')
    const row = make(sliceForLayer(d, l), { ...o, name: o.name ?? l.name.slice(0, 255) })
    appendNew([{ ...row, origin: 'layer', associatedLayerId: l.id }])
  } else if (k === 'grid' || k === 'fromGuides') {
    const cells = k === 'grid' ? grid(rectangle(o, pageRect(d)), o) : guideGrid(d, o.boardId)
    const label = o.name ?? base
    const rows = cells.map((b, i) =>
      make(b, { ...o, name: label ? label + '_' + String(i + 1).padStart(2, '0') : '' }),
    )
    check(
      rows.every((r) => clipped(r.bounds, d)),
      '切片网格超出画布',
    )
    appendNew(rows, o.replace !== false)
  } else if (k === 'clear') {
    users = []
    take()
  } else {
    const rows = selected(d, o)
    check(rows.length === 1 || !rows.some(automatic), '请先将自动切片提升为用户切片')
    const a = rows[0]
    const chosen = new Set(rows)
    const replace = (fn) => {
      users = users.map((s) => (chosen.has(s) ? fn(s) : s))
    }
    take(a)
    if (k === 'promote' || (k === 'update' && automatic(a))) {
      check(rows.length === 1 && (automatic(a) || isLayerSlice(a)), '请选择一个自动或图层切片')
      const b = rectangle(o, a.bounds)
      if (automatic(a)) {
        const copied = {
          ...a,
          id: a.id || ids.id(),
          origin: 'userGenerated',
          groupId: ids.group(),
          bounds: b,
        }
        appendNew([patch(copied, o)])
      } else replace((s) => patch({ ...s, origin: 'userGenerated', associatedLayerId: 0, bounds: b }, o))
    } else {
      check(!rows.some(automatic), '请先提升自动切片')
      switch (k) {
        case 'update': {
          const geometry = [o.x, o.y, o.width, o.height].some((n) => n != null)
          if (geometry) allowed(rows)
          const box = rectangle(o, a.bounds)
          if (rows.length > 1) check(o.width == null && o.height == null, '只能单独修改切片尺寸')
          const dx = box.left - a.bounds.left,
            dy = box.top - a.bounds.top
          replace((s) => patch(geometry ? { ...s, bounds: s === a ? box : moveBy(s.bounds, dx, dy) } : s, o))
          break
        }
        case 'remove':
          users = users.filter((s) => !chosen.has(s))
          take(users.at(-1))
          break
        case 'duplicate': {
          const x = number(o.x ?? a.bounds.left + 8),
            y = number(o.y ?? a.bounds.top + 8)
          check(Number.isInteger(x) && Number.isInteger(y), '切片位置必须是像素整数')
          appendNew(
            rows.map((s) =>
              patch(
                {
                  ...s,
                  id: ids.id(),
                  origin: 'userGenerated',
                  associatedLayerId: 0,
                  groupId: ids.group(),
                  name: s.name ? s.name.slice(0, 245) + ' 副本' : '',
                  bounds: moveBy(s.bounds, x - a.bounds.left, y - a.bounds.top),
                },
                o,
              ),
            ),
          )
          break
        }
        case 'combine': {
          allowed(rows)
          check(rows.length >= 2, '请至少选择两个切片')
          const merged = patch({ ...a, bounds: enclosingBounds(rows.map((s) => s.bounds)) }, o)
          users = users.filter((s) => !chosen.has(s) || s === a).map((s) => (s === a ? merged : s))
          break
        }
        case 'divide': {
          allowed(rows)
          check((o.columns ?? 1) > 1 || (o.rows ?? 1) > 1, '请设置分割行数或列数')
          let count = 0
          users = users.flatMap((s) => {
            if (!chosen.has(s)) return [s]
            const cells = grid(s.bounds, o)
            check((count += cells.length) <= 4096, '分割产生的切片过多')
            return cells.map((bounds, i) => ({
              ...s,
              id: i ? ids.id() : s.id,
              bounds,
              groupId: i ? ids.group() : s.groupId,
              name: s.name ? s.name.slice(0, 245) + '_' + String(i + 1).padStart(2, '0') : '',
            }))
          })
          break
        }
        case 'link':
        case 'unlink': {
          if (k === 'link') check(rows.length > 1, '请选择两个以上的切片')
          const group = ids.group()
          replace((s) => ({ ...s, groupId: k === 'link' ? group : ids.group() }))
          break
        }
        case 'order': {
          check(rows.length === 1, '请选择一个要调整顺序的切片')
          const i = users.indexOf(a)
          option(o.where, slicePositions)
          users.splice(i, 1)
          const n = { front: users.length, back: 0, forward: i + 1, backward: Math.max(0, i - 1) }
          users.splice(n[o.where], 0, a)
          break
        }
        case 'align':
        case 'distribute': {
          allowed(rows)
          const dist = k === 'distribute'
          check(rows.length >= (dist ? 3 : 2), dist ? '请选择至少三个切片' : '请选择至少两个切片')
          const changes = arranged(rows, k, option(o.edge, dist ? sliceEdges : sliceEdges.slice(0, 6)))
          replace((s) => changes.get(s))
          break
        }
        default:
          throw Error('请选择切片操作')
      }
    }
  }
  updateSlices(d, users, ids, base)
  d.dirty = true
}
