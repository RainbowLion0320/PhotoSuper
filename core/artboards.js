import { layoutMapping, contentFits } from './artboard-layout.js'
import { check, number, dimensions } from './surface.js'
import { parseHex, hexColor } from './colors.js'
import { boardLayers, guideIds, updateBoardIndex, duplicateGuides, pruneGuides } from './artboard-guides.js'
import { enclosingBounds, layerBounds, pageRect, pixelsIn } from './geometry-plan.js'
import { editGeometry, transformBoard } from './geometry.js'
import { topRows, editStack } from './layer-stack.js'

export const boardActions = [
  'create',
  'fromLayers',
  'convert',
  'update',
  'duplicate',
  'variants',
  'release',
  'layout',
  'fit',
  'settings',
]
export const backgrounds = ['white', 'black', 'transparent', 'custom']
export const boardFlags = [
  'autoExpandEnabled',
  'autoNestEnabled',
  'autoPositionEnabled',
  'shrinkwrapOnSaveEnabled',
]
const white = { r: 255, g: 255, b: 255 }
const origin = { horizontal: 0, vertical: 0 }
const defaults = () => ({
  count: 0,
  origin,
  autoExpandOffset: origin,
  autoExpandEnabled: true,
  autoNestEnabled: true,
  autoPositionEnabled: true,
  shrinkwrapOnSaveEnabled: false,
  docDefaultNewArtboardBackgroundType: 1,
  docDefaultNewArtboardBackgroundColor: white,
})
const label = (type, c) => (type === 4 ? hexColor(c || white) : backgrounds[type - 1])
const integer = (n) => number(n, -100000, 100000, true)
const size = (n) => number(n, 1, 16384, true)
const text = (v) => {
  check(typeof v === 'string' && v.length <= 255 && !v.includes('\0'), '画板预设名称不正确')
  return v
}
const asRect = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height })
export function boardRegion(l) {
  const r = l.artboard.rect
  const x = Math.floor(r.left),
    y = Math.floor(r.top)
  return { x, y, width: Math.ceil(r.right) - x, height: Math.ceil(r.bottom) - y }
}
export function describeBoard(l) {
  const b = l.artboard
  if (!b) return
  return {
    ...boardRegion(l),
    background: label(b.backgroundType, b.color),
    preset: b.presetName,
    guideIndices: guideIds(l),
  }
}
export function describeBoards(d) {
  const b = d.artboards
  if (!b) return
  return {
    count: b.count,
    origin: b.origin,
    autoExpandOffset: b.autoExpandOffset,
    ...Object.fromEntries(boardFlags.map((k) => [k, b[k]])),
    background: label(b.docDefaultNewArtboardBackgroundType, b.docDefaultNewArtboardBackgroundColor),
  }
}
function settings(d, o) {
  const changes = {}
  for (const k of boardFlags)
    if (o[k] != null) {
      check(typeof o[k] === 'boolean', '请指定画板开关')
      changes[k] = o[k]
    }
  if (o.background != null) {
    const bg = fill(o.background)
    changes.docDefaultNewArtboardBackgroundType = bg.backgroundType
    changes.docDefaultNewArtboardBackgroundColor = bg.color
  }
  check(Object.keys(changes).length, '请选择要调整的画板选项')
  updateBoardIndex(d, changes)
}
function fill(value) {
  const type = backgrounds.indexOf(value) + 1
  if (type >= 1 && type <= 3)
    return { backgroundType: type, color: type === 2 ? { r: 0, g: 0, b: 0 } : white }
  return { backgroundType: 4, color: parseHex(value) }
}
function ensure(d) {
  if (!d.artboards) updateBoardIndex(d, defaults(), ['Cnt '])
}
export function findBoard(d, id) {
  const l = d.layers.find((l) => l.id === id)
  check(l?.artboard && l.children, '请选择画板')
  return l
}
export function boardOf(d, id) {
  const has = (list) => list.some((l) => l.id === id || (l.children && has(l.children)))
  return boardLayers(d).find((l) => has([l]))
}
function bounds(d, layers) {
  if (!layers.length || !layers.some((l) => pixelsIn(l, d)))
    return { x: 0, y: 0, width: d.width, height: d.height }
  const b = layerBounds(d, layers)
  return boardRegion({ artboard: { rect: b } })
}
function originFor(d, o) {
  const boards = boardLayers(d)
  if (!boards.length || d.artboards.autoPositionEnabled === false) return [0, 0]
  const gap = number(o.gap ?? 64, 0, 8192, true)
  return [
    Math.ceil(Math.max(...boards.map((l) => l.artboard.rect.right))) + gap,
    Math.floor(boards.at(-1).artboard.rect.top),
  ]
}
function placement(d, l, o, api) {
  const before = boardRegion(l)
  const x = integer(o.x ?? before.x),
    y = integer(o.y ?? before.y)
  const width = size(o.width ?? before.width),
    height = size(o.height ?? before.height)
  const dx = x - before.x,
    dy = y - before.y
  dimensions(width, height)
  const mode = o.contentFit ?? (o.scaleContents ? 'stretch' : 'keep')
  check(contentFits.includes(mode), '未知画板内容适配方式')
  if (dx || dy || width !== before.width || height !== before.height) {
    check(!l.protected?.position, '画板位置已保护')
    if (mode !== 'keep' || ((dx || dy) && o.moveContents !== false)) {
      const mapping = layoutMapping(d, l, before, { x, y, width, height }, mode, o.focus)
      transformBoard(d, l, mapping, api.mark, o)
    }
    l.artboard = { ...l.artboard, rect: asRect(x, y, width, height) }
    api.mark(l, 'artboardBounds')
    d.recompose = true
  }
  if (o.name !== undefined) {
    l.name = api.nameOf(o.name)
    api.mark(l, 'name')
  }
  if (o.background != null || o.preset != null) {
    const b = { ...l.artboard }
    const edits = new Set(b._edits || [])
    if (o.background != null) {
      Object.assign(b, fill(o.background))
      edits.add('artboardBackgroundType')
      edits.add('Clr ')
      d.recompose = true
    }
    if (o.preset != null) {
      b.presetName = text(o.preset)
      edits.add('artboardPresetName')
    }
    l.artboard = { ...b, _edits: [...edits] }
    api.mark(l, 'boardData')
  }
}
function add(d, o, api) {
  const wrap = o.action === 'fromLayers',
    convert = o.action === 'convert'
  let l
  if (convert) {
    l = api.locate(d, o.id).l
    check(l.children && !l.artboard && d.layers.includes(l) && !l.locked, '选择顶层的普通图层组')
  } else if (wrap) {
    const rows = topRows(d, o.ids || [o.id])
    check(
      rows.every((row) => !row.parent && !row.l.artboard),
      '请先选择画板外的顶层图层',
    )
    for (const { l: child } of rows)
      if (child.background) {
        check(!child.locked, '背景图层已锁定')
        child.background = false
        api.mark(child, 'regularLayer')
      }
    const id = editStack(
      d,
      { op: 'group', ids: rows.map((r) => r.l.id), name: o.name || '画板 ' + (boardLayers(d).length + 1) },
      api,
    )
    l = api.locate(d, id).l
    // Native artboards isolate their contents. Preserve the explicit mode
    // when converting an existing group, and isolate newly wrapped layers.
    l.blendMode = 'normal'
  } else {
    l = api.make(d, o.name ?? '画板 ' + (boardLayers(d).length + 1), {
      type: 'group',
      children: [],
      blendMode: 'normal',
    })
    d.layers.push(l)
  }
  const fit = wrap || convert
  const local = fit && [o.x, o.y, o.width, o.height].some((v) => v == null) ? bounds(d, l.children) : {}
  const [left, top] = fit ? [local.x, local.y] : originFor(d, o)
  const width = size(o.width ?? local.width ?? d.width),
    height = size(o.height ?? local.height ?? d.height)
  dimensions(width, height)
  const rect = asRect(integer(o.x ?? left), integer(o.y ?? top), width, height)
  const b = d.artboards
  const background =
    o.background != null
      ? fill(o.background)
      : {
          backgroundType: b.docDefaultNewArtboardBackgroundType ?? 1,
          color: b.docDefaultNewArtboardBackgroundColor || white,
        }
  l.artboard = {
    rect,
    guideIndices: [],
    presetName: text(o.preset ?? ''),
    ...background,
    _edits: ['artboardRect', 'guideIndeces', 'artboardPresetName', 'artboardBackgroundType', 'Clr '],
  }
  if (o.name != null) {
    l.name = api.nameOf(o.name)
    api.mark(l, 'name')
  }
  api.mark(l, 'boardData')
  d.recompose = true
  return l
}
export function fitBoards(d, api, all = false) {
  const boards = boardLayers(d)
  if (!boards.length) return
  const b = enclosingBounds([...boards.map((l) => l.artboard.rect), ...(all ? [] : [pageRect(d)])])
  const { x, y, width, height } = boardRegion({ artboard: { rect: b } })
  if (width === d.width && height === d.height && !x && !y) return
  editGeometry(d, { op: 'crop', x, y, width, height, deletePixels: false, keepSelection: true }, api)
}
function arrange(d, o, api) {
  const items = o.ids ? o.ids.map((id) => findBoard(d, id)) : boardLayers(d)
  check(items.length && new Set(items).size === items.length, '请选择不重复的画板')
  const columns = number(o.columns ?? Math.ceil(Math.sqrt(items.length)), 1, 4096, true)
  const gap = number(o.gap ?? 64, 0, 8192, true)
  let x = integer(o.x ?? 0),
    y = integer(o.y ?? 0),
    row = 0
  for (const [i, l] of items.entries()) {
    check(!l.locked, '画板已锁定')
    if (i > 0 && i % columns === 0) {
      x = integer(o.x ?? 0)
      y += row + gap
      row = 0
    }
    placement(d, l, { x, y }, api)
    const box = boardRegion(l)
    row = Math.max(row, box.height)
    x += box.width + gap
  }
}
export function editBoard(d, o, api) {
  const { action } = o
  check(boardActions.includes(action), '未知画板操作')
  check(!d.fixedChannels, '此模式不支持画板')
  if (action === 'fit') {
    check(boardLayers(d).length, '请先创建画板')
    return fitBoards(d, api, true)
  }
  ensure(d)
  if (action === 'settings') {
    check(boardLayers(d).length, '请先创建画板')
    return settings(d, o)
  }
  let l
  if (action === 'variants') l = variants(d, o, api)
  else if (action === 'layout') arrange(d, o, api)
  else if (['create', 'convert', 'fromLayers'].includes(action)) l = add(d, o, api)
  else {
    l = findBoard(d, o.id)
    if (action === 'duplicate') {
      const id = api.command(d, { op: 'duplicate', id: l.id, independent: o.independent, name: o.name })
      const [x, y] = originFor(d, o)
      l = findBoard(d, id)
      duplicateGuides(d, l, api.mark)
      placement(d, l, { ...o, x: o.x ?? x, y: o.y ?? y }, api)
    } else {
      check(!l.locked, '画板已锁定')
      if (action === 'release') {
        delete l.artboard
        api.mark(l, 'boardData')
        d.recompose = true
        return l.id
      }
      placement(d, l, o, api)
    }
  }
  if (o.fit === true || (action === 'layout' && o.fit !== false)) fitBoards(d, api, true)
  else if (o.expand ?? d.artboards.autoExpandEnabled ?? true) fitBoards(d, api)
  return l?.id
}
export function noteBoards(old, d, o, api) {
  if (!old.artboards && !d.artboards && o.op !== 'artboard') return
  nestMovedLayer(d, o, api)
  const boards = boardLayers(d)
  if (
    boards.length !== boardLayers(old).length ||
    (o.op === 'artboard' && d.artboards?.count !== boards.length)
  ) {
    if (!boards.length) d.artboards = undefined
    else {
      ensure(d)
      updateBoardIndex(d, { count: boards.length }, ['Cnt '])
    }
    d.boardsChanged = true
  }
  if (['delete', 'deleteLayers'].includes(o.op)) {
    const remaining = new Set(boards.map((l) => l.id))
    const removed = new Set(
      boardLayers(old)
        .filter((l) => !remaining.has(l.id))
        .flatMap(guideIds),
    )
    for (const l of boards) for (const i of guideIds(l)) removed.delete(i)
    pruneGuides(d, removed, api.mark)
  }
  if (o.op === 'duplicate' && old.artboards) {
    const prior = new Set(old.layers.map((l) => l.id))
    for (const l of boards) if (!prior.has(l.id)) duplicateGuides(d, l, api.mark)
  }
  if (
    o.op === 'transform' &&
    d.artboards?.autoExpandEnabled &&
    (o.ids ?? [o.id]).some((id) => boards.some((l) => l.id === id))
  )
    fitBoards(d, api)
}

// Only a freely movable top-level layer or a direct child of a board can
// cross a board boundary automatically. Never split masks or clipping stacks.
export function nestMovedLayer(d, o, api) {
  if (!d.artboards || d.artboards.autoNestEnabled === false || o.autoNest === false) return
  if (o.target === 'selection' || o.target === 'mask' || !['move', 'transform'].includes(o.op)) return
  const ids = o.ids ?? [o.id]
  if (ids.length !== 1) return
  const { l, parent, list, index } = topRows(d, ids)[0]
  if (
    l.artboard ||
    l.background ||
    l.locked ||
    l.clipping ||
    list[index + 1]?.clipping ||
    l.protected?.artboards ||
    (parent && !parent.artboard)
  )
    return
  const box = pixelsIn(l, d)
  if (!box) return
  const inside = (r, b) => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top
  if (parent && inside(parent.artboard.rect, box)) return
  const centerX = (box.left + box.right) / 2,
    centerY = (box.top + box.bottom) / 2
  const match = boardLayers(d)
    .reverse()
    .find((a) => {
      const r = a.artboard.rect
      return (
        !a.hidden &&
        !a.locked &&
        a !== parent &&
        centerX >= r.left &&
        centerX < r.right &&
        centerY >= r.top &&
        centerY < r.bottom
      )
    })
  if (match || parent)
    editStack(
      d,
      { op: 'reorder', ids, relativeTo: (match || parent).id, where: match ? 'insideTop' : 'above' },
      api,
    )
}

function variants(d, o, api) {
  const base = findBoard(d, o.id)
  check(Array.isArray(o.sizes) && o.sizes.length > 0 && o.sizes.length <= 24, '请选择 1 到 24 个派生尺寸')
  const gap = number(o.gap ?? 64, 0, 8192, true)
  const columns = number(o.columns ?? Math.ceil(Math.sqrt(o.sizes.length)), 1, 24, true)
  const start = integer(o.x ?? Math.ceil(Math.max(...boardLayers(d).map((l) => l.artboard.rect.right))) + gap)
  let x = start,
    y = integer(o.y ?? 0),
    row = 0
  const items = o.sizes.map((v, i) => {
    const width = size(v.width),
      height = size(v.height)
    if (i && !(i % columns)) {
      x = start
      y += row + gap
      row = 0
    }
    const rect = asRect(integer(x), integer(y), width, height)
    x += width + gap
    row = Math.max(row, height)
    return {
      rect,
      name: v.name ?? base.name.slice(0, 220) + ' · ' + width + ' × ' + height,
      preset: v.preset ?? '',
      width,
      height,
    }
  })
  const e = enclosingBounds([pageRect(d), ...items.map((item) => item.rect)])
  dimensions(Math.ceil(e.right - e.left), Math.ceil(e.bottom - e.top))
  let last
  for (const { name, preset, width, height, rect } of items) {
    const id = api.command(d, { op: 'duplicate', id: base.id, name, independent: o.independent })
    last = findBoard(d, id)
    duplicateGuides(d, last, api.mark)
    placement(
      d,
      last,
      {
        x: rect.left,
        y: rect.top,
        width,
        height,
        preset,
        contentFit: o.contentFit ?? 'adaptive',
        focus: o.focus,
        scaleStyles: o.scaleStyles,
      },
      api,
    )
  }
  return last
}
