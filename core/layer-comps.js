// Photoshop stores the index (1065) separately from per-layer state
// (shmd/cmls). In particular, absent enab values inherit the previous row.
// https://github.com/storytold/photocraft/issues/8093
import { resources } from './resources.js'
import { metadataEntries } from './layer-metadata.js'
import { check, number } from './surface.js'
import { knockoutNames } from './layer-options.js'
import { moveRecordedLayer } from './geometry.js'
import { scaleEffects } from './geometry-paths.js'
import { project } from './projective.js'
import { pathBounds } from './paths.js'
import { textPixels } from './type-layout.js'

export const compActions = [
  'add',
  'apply',
  'restore',
  'update',
  'duplicate',
  'remove',
  'options',
  'reorder',
  'clear',
]
export const captureFlags = { visibility: 1, position: 2, appearance: 4, smart: 8 }
const flags = (bits) =>
  Object.fromEntries(Object.entries(captureFlags).map(([k, bit]) => [k, !!(bits & bit)]))
function captureBits(o, bits = 7) {
  for (const [k, bit] of Object.entries(captureFlags))
    if (o[k] != null) {
      check(typeof o[k] === 'boolean', '复合记录开关必须为布尔值')
      bits = o[k] ? bits | bit : bits & ~bit
    }
  return bits
}
const zero = () => ({ x: 0, y: 0 })
const layers = (d) => d.layers.flatMap((l) => (l.children ? [l, ...layers({ layers: l.children })] : [l]))
const label = (s) => {
  check(typeof s === 'string' && s.trim() && !s.includes('\0') && s.length <= 255, '名称应为 1 至 255 个字符')
  return s.trim()
}
const comment = (s) => {
  check(typeof s === 'string' && s.length <= 8192 && !s.includes('\0'), '备注应在 8192 个字符以内')
  return s
}
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)
export const sourceComp = (p) => p?.compInfo?.compID ?? p?.comp ?? -1
const plainWarp = ({ style, value, rotate, perspective, perspectiveOther } = {}) => ({
  style: style || 'none',
  value: value || 0,
  rotate: rotate || 'horizontal',
  perspective: perspective || 0,
  perspectiveOther: perspectiveOther || 0,
})
export function appearanceOf(l) {
  const out = {
    blendMode: l.blendMode,
    opacity: l.opacity ?? 1,
    fillOpacity: l.fillOpacity ?? 1,
    blendInteriorElements: l.blendInteriorElements ?? false,
    blendClippedElements: l.blendClippendElements ?? true,
    knockout: knockoutNames[l.knockoutDepth ?? Number(!!l.knockout)] || 'none',
    effects: l.effects,
  }
  if (l.text?.warp) out.text = { warp: plainWarp(l.text.warp), warpRect: [0, 0, 0, 0] }
  else if (l.text) out.text = { warp: plainWarp(), warpRect: [0, 0, 0, 0] }
  return out
}
export function captureLayer(l, prior = {}, bits = 15) {
  const out = { ...prior }
  if (bits & 1) out.enabled = !l.hidden
  if (bits & 2) out.offset = zero()
  if (bits & 4) {
    Object.assign(out, appearanceOf(l))
    if (out.effectsReferencePoint) out.effectsReferencePoint = zero()
    out._appearance = true
  }
  if (bits & 8 && l.placedLayer) {
    out.placedLayerCompId = sourceComp(l.placedLayer)
    out._smart = true
  }
  return out
}
export function resolveLayerStates(rows, ids) {
  let state = { enabled: true, offset: zero() }
  const map = {}
  for (const [index, row] of rows.entries()) {
    state = { ...state, ...row, _origin: index }
    for (const id of ids(row)) map[id] = { ...state }
  }
  return map
}
export function loadComps(d, info, warn, scan) {
  let invalid = false
  try {
    const indexes = scan && resources(d.original, scan).filter((r) => r.standard && r.id === 1065)
    if (indexes?.length > 1 || (!info && indexes?.length)) invalid = true
    for (const l of layers(d)) {
      const tables = scan?.records[l.source]?.blocks.filter((r) => r.key === 'shmd') || []
      if (!tables.length) continue
      const count = metadataEntries(d.original, tables[0]).filter((e) => e.key === 'cmls').length
      if (tables.length > 1 || count > 1 || (count && (!info || !l.comps?.settings))) invalid = true
    }
  } catch {
    invalid = true
  }
  if (invalid) {
    d.compBlocked = true
    warn('原稿的复合记录不完整，已保护索引与图层元数据。')
  }
  if (!info) return
  d.layerComps = { ...info, list: info.list.map((item, _origin) => ({ ...item, _origin })) }
  let broken = false
  const ids = new Set()
  for (const c of info.list) {
    if (!c.id || ids.has(c.id)) broken = true
    ids.add(c.id)
  }
  for (const l of layers(d)) {
    if (!l.comps?.settings) continue
    const seen = new Set()
    for (const state of l.comps.settings) {
      if (!Array.isArray(state.compList)) {
        broken = true
        continue
      }
      for (const id of state.compList) {
        if ((id !== 0 && !ids.has(id)) || seen.has(id)) broken = true
        seen.add(id)
      }
    }
    l.compStates = resolveLayerStates(l.comps.settings, (s) => s.compList || [])
    if (!l.compStates[0]) l.compStates[0] = captureLayer(l)
  }
  if (broken) {
    d.compBlocked = true
    warn('复合索引存在缺失或重复引用，已保护复合列表。')
  }
}
export function describeComps(d) {
  const index = d.layerComps
  if (!index?.list.length) return
  const all = layers(d)
  return {
    lastApplied: index.lastApplied,
    hasRestore: all.some((l) => l.compStates?.[0]),
    list: index.list.map(({ id, name, capturedInfo, comment }, i) => ({
      id,
      name,
      index: i,
      comment,
      ...flags(capturedInfo),
      missing: d.compWarnings?.[id] || 0,
      unrecorded: all.reduce((n, l) => n + Number(!l.compStates?.[id]), 0),
    })),
  }
}
function nextId(list) {
  const set = new Set(list.map((c) => c.id))
  let id = 1
  while (set.has(id)) id++
  return id
}
export function compByRef(d, o) {
  const list = d.layerComps?.list || []
  check([o.compId, o.index, o.ref].filter((v) => v != null).length <= 1, '请只指定一个复合索引、名称或 ID')
  let index
  if (o.compId != null) index = list.findIndex((c) => c.id === o.compId)
  else if (o.ref != null) {
    const matches = list.filter((c) => c.name === o.ref)
    check(matches.length <= 1, '有多个同名复合，请用 compId 指定')
    index = list.indexOf(matches[0])
  } else index = o.index ?? list.findIndex((c) => c.id === d.layerComps?.lastApplied)
  check(Number.isInteger(index) && !!list[index], '找不到指定图层复合')
  return { index, comp: list[index] }
}
function setIndex(d, list, lastApplied) {
  d.layerComps = { list, lastApplied }
  d.compIndexChanged = true
}
function compState(l, states, mark) {
  l.compStates = states
  mark(l, 'compData')
}
export function offsetState(v, dx, dy) {
  return { ...v, offset: { x: (v.offset?.x || 0) - dx, y: (v.offset?.y || 0) - dy } }
}
// Moving a path or type baseline changes the recording. Growing the
// raster preview for wider strokes or new characters does not.
export function stateOrigin(l) {
  if (l.text?.transform) return l.text.transform.slice(4, 6)
  const p = l.placedLayer
  if (p?.transform) return (p.nonAffineTransform || p.transform).slice(0, 2)
  if (l.artboard?.rect) return [l.artboard.rect.left, l.artboard.rect.top]
  const box = l.vectorMask && !l.vectorMask.notLink && pathBounds(l.vectorMask.paths)
  if (box) return [box.x, box.y]
  if (l.children && l.mask) return [l.mask.left || 0, l.mask.top || 0]
  return [l.left || 0, l.top || 0]
}
export function rebase(l, dx, dy, mark) {
  if (!l.compStates || (!dx && !dy)) return
  const values = Object.fromEntries(Object.entries(l.compStates).map(([k, v]) => [k, offsetState(v, dx, dy)]))
  compState(l, values, mark)
}
function captureLast(d, mark) {
  for (const l of layers(d)) {
    compState(l, { ...l.compStates, 0: captureLayer(l, l.compStates?.[0]) }, mark)
  }
}
export function reprojectComps(l, m, scale, mark) {
  const comps = projectStates(l, l.compStates, m, scale)
  if (comps) compState(l, comps, mark)
  const frames = projectStates(l, l.frameStates, m, scale)
  if (frames) {
    l.frameStates = frames
    mark(l, 'frameData')
  }
}
function projectStates(l, states, m, scale) {
  if (!states) return
  const changed = {}
  let update = false
  for (const [key, v] of Object.entries(states)) {
    const { x, y } = v.offset || zero()
    let item = v
    if (x || y) {
      const [u, w] = project(m, l.left + x, l.top + y),
        [a, b] = project(m, l.left, l.top)
      const offset = { x: Math.round(u - a), y: Math.round(w - b) }
      if (offset.x !== x || offset.y !== y) {
        item = { ...item, offset }
        update = true
      }
    }
    if (Math.abs(1 - scale) > 1e-7 && v.effects) {
      item = { ...item, effects: scaleEffects(v.effects, scale), _appearance: true }
      update = true
    }
    changed[key] = item
  }
  if (update || l.vectorMask) return changed
}
export function noteCompEdits(before, d, o, mark) {
  if (
    !before.layerComps?.list.length ||
    before.compBlocked ||
    ['comp', 'select', 'guide', 'path', 'channel'].includes(o.op)
  )
    return
  if (['imageSize', 'canvasSize', 'rotateCanvas', 'crop', 'trim', 'revealAll'].includes(o.op)) return
  const old = new Map(layers(before).map((l) => [l.id, l])),
    current = layers(d)
  let changed = old.size !== current.length
  for (const l of current) {
    const prev = old.get(l.id)
    if (!prev) {
      if (l.compStates && l.cloneSource != null) mark(l, 'compData')
      changed = true
      continue
    }
    if (
      [
        'move',
        'transform',
        'smartTransform',
        'editShape',
        'editText',
        'vectorMask',
        'frame',
        'timeline',
        'align',
        'distribute',
      ].includes(o.op)
    ) {
      const [x, y] = stateOrigin(prev),
        [u, v] = stateOrigin(l)
      const dx = Math.round(u - x),
        dy = Math.round(v - y)
      if (dx || dy) {
        rebase(l, dx, dy, mark)
        changed = true
      }
    }
    if (
      [
        'hidden',
        'opacity',
        'fillOpacity',
        'blendMode',
        'effects',
        'knockoutDepth',
        'blendClippendElements',
        'blendInteriorElements',
      ].some((k) => prev[k] !== l[k]) ||
      sourceComp(prev.placedLayer) !== sourceComp(l.placedLayer) ||
      !same(prev.text?.warp, l.text?.warp)
    )
      changed = true
  }
  const ids = new Map(current.map((l) => [l.id, l.type]))
  const missing = Array.from(old.values()).filter((l) => ids.get(l.id) !== l.type)
  if (missing.length) {
    const warnings = { ...before.compWarnings }
    for (const { id } of before.layerComps.list) {
      const lost = missing.filter((l) => l.compStates?.[id]).length
      if (lost) warnings[id] = (warnings[id] || 0) + lost
    }
    d.compWarnings = warnings
    changed = true
  }
  if (changed && before.layerComps.lastApplied != null) setIndex(d, before.layerComps.list, undefined)
}
function opacity(v) {
  return Math.min(1, Math.max(0, v))
}
export function applyAppearance(d, l, v, mark) {
  const assign = (k, value, field = k) => {
    if (value !== undefined && value !== l[k]) {
      l[k] = value
      mark(l, field)
    }
  }
  assign('opacity', opacity(v.opacity ?? 1))
  if ((l.fillOpacity ?? 1) !== (v.fillOpacity ?? 1)) assign('fillOpacity', opacity(v.fillOpacity ?? 1))
  assign('blendMode', v.blendMode ?? (l.children ? 'pass through' : 'normal'))
  if ((l.blendClippendElements ?? true) !== (v.blendClippedElements ?? true))
    assign('blendClippendElements', v.blendClippedElements ?? true, 'clbl')
  if (!!l.blendInteriorElements !== !!v.blendInteriorElements)
    assign('blendInteriorElements', !!v.blendInteriorElements, 'infx')
  const depth = knockoutNames.indexOf(v.knockout || 'none')
  if (depth >= 0 && depth !== (l.knockoutDepth || 0)) {
    l.knockoutDepth = depth
    l.knockout = !!depth
    mark(l, 'knko')
  }
  const effects =
    v.effects?.disabled && !Object.keys(v.effects).some((k) => !['scale', 'disabled'].includes(k))
      ? undefined
      : v.effects
  if (!same(effects, l.effects)) {
    if (l.styleOrigin?.order) l.styleOrigin = { ...l.styleOrigin, order: undefined }
    l.effects = effects
    mark(l, 'effects')
  }
  if (v.text?.warp && l.text && !same(plainWarp(l.text.warp), plainWarp(v.text.warp))) {
    check(!l.textProtected && (!d.txtCache || d.textDocument), '旧版文字变形受保护')
    const warp = v.text.warp
    Object.assign(
      l,
      textPixels(
        {
          warp: warp.style,
          bend: warp.value,
          perspective: warp.perspective,
          perspectiveOther: warp.perspectiveOther,
        },
        l.text,
        { doc: d },
      ),
    )
    mark(l, 'text', 'pixels')
  }
}
export function applySavedState(d, l, state, bits, api) {
  const { mark } = api
  if (!state) return
  if (bits & 1 && state.enabled !== undefined && !!l.hidden === !!state.enabled) {
    l.hidden = !state.enabled
    mark(l, 'hidden')
  }
  if (bits & 4) applyAppearance(d, l, state, mark)
  if (
    bits & 8 &&
    l.placedLayer &&
    state.placedLayerCompId != null &&
    state.placedLayerCompId !== sourceComp(l.placedLayer)
  ) {
    check(api.smart, '当前环境无法读取智能对象复合')
    api.smart(d, l, { compId: state.placedLayerCompId }, mark, api.depth || 0)
  }
  if (bits & 2 && state.offset) {
    const { x, y } = state.offset
    if (x || y) moveRecordedLayer(d, l, x, y, mark)
  }
}
export function applyComp(d, o, api) {
  const restore = o.action === 'restore'
  const { comp } = restore ? { comp: { id: 0, capturedInfo: 15 } } : compByRef(d, o)
  const all = layers(d)
  const { mark } = api
  if (restore)
    check(
      all.some((l) => l.compStates?.[0]),
      '尚未记录上一个文档状态',
    )
  else if (d.layerComps?.lastApplied == null) captureLast(d, mark)
  for (const l of all) {
    const state = l.compStates?.[comp.id]
    if (!state) continue
    applySavedState(d, l, state, comp.capturedInfo, api)
    if (comp.capturedInfo & 2 && state.offset) rebase(l, state.offset.x, state.offset.y, mark)
  }
  // Older files may keep a last state (ID zero) and an empty index.
  // Restoring it must not remove that index and orphan the state.
  if (d.layerComps?.list.length) setIndex(d, d.layerComps.list, restore ? undefined : comp.id)
  d.recompose = true
}
export function editComp(d, o, api) {
  check(!d.compBlocked, '原有复合索引异常，不能安全修改')
  check(!d.fixedChannels, '该颜色模式不支持图层复合')
  const action = o.action,
    list = [...(d.layerComps?.list || [])]
  check(compActions.includes(action), '未知的图层复合操作')
  if (action === 'apply' || action === 'restore') return applyComp(d, o, api)
  const { mark } = api
  const all = layers(d)
  let last = d.layerComps?.lastApplied
  const set = o.ids && new Set(o.ids)
  if (set)
    check(
      action === 'update' &&
        o.ids.length &&
        o.ids.length === set.size &&
        all.filter((l) => set.has(l.id)).length === set.size,
      '请选择要更新的图层',
    )
  if (action === 'clear') {
    for (const l of all) if (l.comps || l.compStates) compState(l, undefined, mark)
    d.compWarnings = undefined
    setIndex(d, [], undefined)
    return
  }
  const adding = action === 'add'
  const selected = adding ? null : compByRef(d, o)
  const previous = selected?.comp
  if (adding || action === 'duplicate') {
    check(list.length < 4096 && all.length * (list.length + 2) <= 300000, '复合与图层数量超过当前文档容量')
    if (adding && last == null) captureLast(d, mark)
    const id = nextId(list)
    const name = label(
      o.name ?? (adding ? '图层复合 ' + (list.length + 1) : previous.name.slice(0, 250) + ' 副本'),
    )
    const info = adding
      ? { capturedInfo: captureBits(o), expanded: false }
      : { ...previous, _changes: ['compID', 'Nm  '] }
    info.id = id
    info.name = name
    if (o.comment !== undefined) {
      info.comment = comment(o.comment)
      info._changes = [...(info._changes || []), 'comment']
    }
    list.splice(adding ? list.length : selected.index + 1, 0, info)
    for (const l of all) {
      const map = { ...l.compStates }
      if (!map[0]) map[0] = captureLayer(l)
      if (adding) map[id] = captureLayer(l)
      else if (map[previous.id]) map[id] = { ...map[previous.id] }
      compState(l, map, mark)
    }
    if (adding) last = id
    else if (d.compWarnings?.[previous.id])
      d.compWarnings = { ...d.compWarnings, [id]: d.compWarnings[previous.id] }
  } else if (action === 'remove') {
    list.splice(selected.index, 1)
    for (const l of all) {
      if (!l.compStates) continue
      const map = { ...l.compStates }
      delete map[previous.id]
      compState(l, list.length ? map : undefined, mark)
    }
    if (previous.id === last) last = undefined
    if (d.compWarnings) d.compWarnings = { ...d.compWarnings, [previous.id]: 0 }
  } else if (action === 'reorder') {
    const to = number(o.to, 0, list.length - 1, true)
    list.splice(selected.index, 1)
    list.splice(to, 0, previous)
  } else {
    const info = { ...previous, _changes: [...(previous._changes || [])] }
    if (o.name !== undefined) {
      info.name = label(o.name)
      info._changes.push('Nm  ')
    }
    if (o.comment !== undefined) {
      info.comment = comment(o.comment)
      info._changes.push('comment')
    }
    const bits = captureBits(o, info.capturedInfo)
    let taking = action === 'update' ? bits : bits & ~previous.capturedInfo
    if (o.record != null) {
      check(
        action === 'update' &&
          Array.isArray(o.record) &&
          o.record.length &&
          o.record.every((k) => Object.hasOwn(captureFlags, k)),
        '请选择要记录的项目',
      )
      taking &= o.record.reduce((v, k) => v | captureFlags[k], 0)
      check(taking, '未启用选定的记录项目')
    }
    if (bits !== info.capturedInfo) {
      info.capturedInfo = bits
      info._changes.push('capturedInfo')
    }
    if (taking)
      for (const l of all)
        if (!set || set.has(l.id)) {
          const map = { ...l.compStates }
          map[info.id] = captureLayer(l, map[info.id], taking)
          if (!map[0]) map[0] = captureLayer(l)
          compState(l, map, mark)
        }
    if (action === 'update' && !set && taking === bits) {
      last = previous.id
      if (d.compWarnings) d.compWarnings = { ...d.compWarnings, [previous.id]: 0 }
    }
    list[selected.index] = info
  }
  setIndex(d, list, last)
}
export function compForWriter(d, l) {
  if (!l.compStates || !d.layerComps?.list.length) return
  const rows = []
  const vb = pathBounds(l.vectorMask?.paths)
  let lastPoint, priorEffects
  for (const comp of [...d.layerComps.list, { id: 0 }]) {
    const state = l.compStates[comp.id]
    if (!state) continue
    const row = { ...state, compList: [comp.id] }
    if (vb) {
      const point = { x: Math.round(vb.x + (row.offset?.x || 0)), y: Math.round(vb.y + (row.offset?.y || 0)) }
      row.vectorMaskOffset = lastPoint ? { x: point.x - lastPoint.x, y: point.y - lastPoint.y } : point
      lastPoint = point
    }
    if (!row.effects && priorEffects) row.effects = { disabled: true, scale: 1 }
    priorEffects = state.effects
    rows.push(row)
  }
  return rows.length
    ? { originalEffectsReferencePoint: l.comps?.originalEffectsReferencePoint || zero(), settings: rows }
    : undefined
}
