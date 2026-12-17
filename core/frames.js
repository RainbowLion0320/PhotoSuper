// Native frame animation (mani/mfri and shmd/mlst). State rows belong to
// frame IDs, not to their current ordering on the timeline.
import { check, number } from './surface.js'
import {
  resolveLayerStates,
  applySavedState,
  captureLayer,
  offsetState,
  stateOrigin,
  sourceComp,
} from './layer-comps.js'
import { frameResources } from './frame-record.js'
import { metadataEntries } from './layer-metadata.js'

export const frameActions = [
  'create',
  'fromLayers',
  'apply',
  'add',
  'duplicate',
  'delete',
  'clear',
  'reverse',
  'reorder',
  'timing',
  'loop',
  'tween',
  'unify',
  'update',
  'show',
  'sequence',
]
export const disposalModes = ['auto', 'none', 'dispose']
const defaultFlags = {
  unifyLayerPosition: false,
  unifyLayerVisibility: false,
  unifyLayerStyle: false,
  propagateFrameOne: false,
}
export const flagNames = Object.keys(defaultFlags)
const layers = (d) => d.layers.flatMap((l) => (l.children ? [l, ...layers({ layers: l.children })] : [l]))
const zero = () => ({ x: 0, y: 0 })
const eq = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)
const update = (row, edits, values) => ({
  ...row,
  ...values,
  _edits: [...new Set([...(row._edits || []), ...edits])],
})
const delay = (v) => Math.round(number(v, 0, 655.35) * 100) / 100
const repeats = (v) => number(v, 0, 65535, true)
function dispose(s) {
  check(disposalModes.includes(s), '未知的帧处置方法')
  return s
}
export const sequence = (d) => d.animation?.animations[d.animation.activeAnimation ?? 0]
export const frameItems = (d) => {
  const a = d.animation,
    seq = sequence(d)
  if (!seq) return []
  const map = new Map(a.frames.map((f) => [f.id, f]))
  return seq.frames.map((id, index) => ({ ...map.get(id), id, index, name: '帧 ' + (index + 1) }))
}
const currentId = (d) => {
  const seq = sequence(d)
  return seq?.frames[seq.activeFrame || 0]
}
function allowedSize(n, count) {
  check(n > 0 && n <= 4096 && count * n <= 320000, '帧数或图层状态数量过多，请分段处理')
}
function frameIndex(d, o) {
  const seq = sequence(d)
  check(seq, '请先创建帧动画')
  check(o.frameId == null || o.index == null, '只需帧序号或 ID 中的一项')
  const index = o.frameId != null ? seq.frames.indexOf(o.frameId) : (o.index ?? seq.activeFrame)
  check(Number.isInteger(index) && index >= 0 && index < seq.frames.length, '找不到要操作的帧')
  return index
}
function frameById(d, id) {
  const f = d.animation.frames.find((f) => f.id === id)
  check(f, '动画索引未找到对应帧')
  return f
}
function capture(l, prior = {}, bits = 15) {
  const row = captureLayer(l, prior, bits)
  if (bits & 2 && prior.maskOffset) row.maskOffset = zero()
  if (bits & 2 && prior.vectorMaskOffset) row.vectorMaskOffset = zero()
  return row
}
const setStates = (l, states, mark) => {
  l.frameStates = states
  mark(l, 'frameData')
}
export function loadFrames(d, index, warn, scan) {
  let invalid = false
  try {
    if (scan) {
      const r = frameResources(d.original, scan)
      if (r.mani && !index) invalid = true
    }
    for (const l of layers(d)) {
      const table = scan?.records[l.source]?.blocks.find((b) => b.key === 'shmd')
      if (!table) continue
      const rows = metadataEntries(d.original, table)
      if (rows.filter((v) => v.key === 'mlst').length !== Number(!!l.animationFrames)) invalid = true
      if (l.animationFrames && !index) invalid = true
    }
  } catch {
    invalid = true
  }
  if (index) {
    const frames = index.frames.map((f, _origin) => ({ ...f, _origin }))
    const animations = index.animations.map((s, _origin) => ({ ...s, _origin }))
    const ids = new Set(frames.map((f) => f.id))
    if (ids.size !== frames.length || frames.length > 65535 || !animations[index.activeAnimation ?? 0])
      invalid = true
    for (const seq of animations) {
      if (
        !seq.frames.length ||
        seq.activeFrame < 0 ||
        seq.activeFrame >= seq.frames.length ||
        seq.frames.some((id) => !ids.has(id)) ||
        new Set(seq.frames).size !== seq.frames.length
      )
        invalid = true
    }
    d.animation = { ...index, frames, animations }
    for (const l of layers(d)) {
      if (!l.animationFrames) continue
      const seen = new Set()
      for (const row of l.animationFrames) {
        if (!Array.isArray(row.frames)) {
          invalid = true
          continue
        }
        for (const id of row.frames) {
          if (seen.has(id) || !ids.has(id)) invalid = true
          seen.add(id)
        }
      }
      const rows = l.animationFrames.map(({ enable, ...s }) =>
        enable === undefined ? s : { ...s, enabled: enable },
      )
      l.frameStates = resolveLayerStates(rows, (r) => r.frames || [])
    }
    // Many still PSDs have a one-frame placeholder with no layer states.
    d.frameMode = frames.length > 1 || layers(d).some((l) => l.frameStates)
    d.animationLight = { globalAngle: d.globalAngle, globalAltitude: d.globalAltitude }
  }
  if (invalid) {
    d.framesBlocked = true
    warn('帧动画索引不完整，原有时间信息已保护。')
  }
}
export function describeFrames(d) {
  if (!d.frameMode) return
  const s = sequence(d)
  return {
    blocked: d.framesBlocked || undefined,
    sequence: d.animation?.activeAnimation || 0,
    sequences: d.animation?.animations?.length,
    active: s?.activeFrame,
    repeats: s?.repeats,
    frames: frameItems(d).map(({ id, index, delay, dispose, globalAngle, globalAltitude }) => ({
      id,
      index,
      delay,
      dispose,
      globalAngle,
      globalAltitude,
    })),
  }
}
function saveIndex(d, animation) {
  d.animation = animation
  d.frameMode = !!animation
  d.framesChanged = true
}
function setSequence(d, s, frames = d.animation.frames) {
  const a = d.animation
  const animations = [...a.animations]
  animations[a.activeAnimation || 0] = s
  saveIndex(d, { ...a, animations, frames })
}
function changeSequence(d, params, fields, frames) {
  setSequence(d, update(sequence(d), fields, params), frames)
}
function translateState(v, dx, dy) {
  const next = offsetState(v, dx, dy)
  for (const key of ['maskOffset', 'vectorMaskOffset'])
    if (v[key]) next[key] = { x: v[key].x - dx, y: v[key].y - dy }
  return next
}
function applyFrame(d, i, api) {
  const seq = sequence(d),
    id = seq.frames[i],
    frame = frameById(d, id)
  const { mark } = api
  for (const l of layers(d)) {
    const target = l.frameStates?.[id]
    if (!target) continue
    applySavedState(d, l, target, 15, api)
    const { x, y } = target.offset || zero()
    if (x || y)
      setStates(
        l,
        Object.fromEntries(Object.entries(l.frameStates).map(([k, v]) => [k, translateState(v, x, y)])),
        mark,
      )
  }
  for (const k of ['globalAngle', 'globalAltitude']) d[k] = frame[k] ?? d.animationLight?.[k]
  changeSequence(d, { activeFrame: i }, ['AFrm'])
  d.recompose = true
}
function clipLayers(all, o) {
  if (o.ids == null) return all
  const set = new Set(o.ids)
  check(
    set.size && set.size === o.ids.length && all.filter((l) => set.has(l.id)).length === set.size,
    '未找到指定图层',
  )
  return all.filter((l) => set.has(l.id))
}
function start(d, o, api, all) {
  check(!d.frameMode || o.replace === true, '当前已有动画。请先清空或明确替换')
  check(!d.videoMode, '请先转换视频时间轴')
  const fromLayers = o.action === 'fromLayers'
  let chosen = fromLayers ? clipLayers(d.layers, o) : []
  if (fromLayers && o.reverse) chosen = chosen.slice().reverse()
  check(!fromLayers || chosen.length, '没有可以转换的图层')
  const n = fromLayers ? chosen.length : 1
  allowedSize(n, all.length)
  const frames = Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    delay: delay(o.delay ?? 0.1),
    dispose: dispose(o.dispose ?? 'auto'),
  }))
  // Photoshop identifies the initial frame set by AFSt=FsID=0. Its frame
  // IDs are independent and start at one.
  const s = { id: 0, frames: frames.map((f) => f.id), activeFrame: 0, repeats: repeats(o.repeats ?? 0) }
  saveIndex(d, { frames, animations: [s], activeAnimation: 0, _switch: true })
  d.animationLight = { globalAngle: d.globalAngle, globalAltitude: d.globalAltitude }
  const group = new Set(chosen)
  for (const l of all) {
    const map = {}
    for (const [i, f] of frames.entries()) {
      const v = capture(l)
      if (group.has(l)) v.enabled = chosen[i] === l
      map[f.id] = v
    }
    setStates(l, map, api.mark)
  }
  if (fromLayers) applyFrame(d, 0, api)
}
function changes(old, l, o) {
  const trackPosition = [
    'move',
    'transform',
    'smartTransform',
    'editShape',
    'editText',
    'vectorMask',
    'comp',
    'align',
    'distribute',
  ].includes(o.op)
  const [x, y] = stateOrigin(old),
    [u, v] = stateOrigin(l)
  const dx = trackPosition ? Math.round(u - x) : 0,
    dy = trackPosition ? Math.round(v - y) : 0
  const visible = !!l.hidden !== !!old.hidden
  const look =
    [
      'opacity',
      'fillOpacity',
      'blendMode',
      'knockoutDepth',
      'blendInteriorElements',
      'blendClippendElements',
      'effects',
    ].some((k) => l[k] !== old[k]) || !eq(l.text?.warp, old.text?.warp)
  const smart = sourceComp(l.placedLayer) !== sourceComp(old.placedLayer)
  return { dx, dy, bits: (dx || dy ? 2 : 0) | (visible ? 1 : 0) | (look ? 4 : 0) | (smart ? 8 : 0) }
}
function recaptureFrames(l, old, d, o, api, explicit = 0) {
  const { bits, dx, dy } = changes(old, l, o)
  if (!bits && !explicit) return
  const id = currentId(d),
    current = sequence(d).activeFrame
  const rules = { ...defaultFlags, ...l.animationFrameFlags }
  const fields = bits | explicit
  const propagate = rules.propagateFrameOne && current === 0
  const unified =
    Number(rules.unifyLayerVisibility) +
    2 * Number(rules.unifyLayerPosition) +
    4 * Number(rules.unifyLayerStyle)
  const map = {}
  for (const f of d.animation.frames) {
    const v = l.frameStates?.[f.id] || capture(old)
    const updating = f.id === id ? fields : unified & fields
    let row = v
    if ((dx || dy) && !propagate) row = translateState(row, dx, dy)
    if (propagate && f.id !== id) {
      const carry = fields & (1 | 4 | 8)
      if (carry) row = capture(l, row, carry)
    }
    if (updating) row = capture(l, row, updating)
    map[f.id] = row
  }
  setStates(l, map, api.mark)
}
export function noteFrameEdits(before, d, o, mark) {
  if (
    !before.frameMode ||
    before.framesBlocked ||
    [
      'frame',
      'timeline',
      'select',
      'guide',
      'channel',
      'path',
      'imageSize',
      'canvasSize',
      'rotateCanvas',
      'crop',
      'trim',
      'revealAll',
    ].includes(o.op)
  )
    return
  const old = new Map(layers(before).map((l) => [l.id, l]))
  const all = layers(d)
  for (const l of all) {
    const prev = old.get(l.id)
    if (!prev) {
      allowedSize(d.animation.frames.length, all.length)
      if (!l.frameStates) {
        const map = {}
        for (const f of d.animation.frames) map[f.id] = capture(l)
        setStates(l, map, mark)
      } else mark(l, 'frameData')
      continue
    }
    recaptureFrames(l, prev, d, o, { mark })
  }
}
function tweenState(a, b, t, o) {
  const mix = (x, y) => x + (y - x) * t
  const state = { ...a }
  if (o.position !== false)
    for (const k of ['offset', 'maskOffset', 'vectorMaskOffset']) {
      if (!a[k] && !b[k]) continue
      state[k] = {
        x: Math.round(mix(a[k]?.x || 0, b[k]?.x || 0)),
        y: Math.round(mix(a[k]?.y || 0, b[k]?.y || 0)),
      }
    }
  if (o.opacity !== false) {
    const aVisible = a.enabled !== false,
      bVisible = b.enabled !== false
    state.enabled = aVisible || bVisible
    state.opacity = mix(aVisible ? (a.opacity ?? 1) : 0, bVisible ? (b.opacity ?? 1) : 0)
    state.fillOpacity = mix(a.fillOpacity ?? 1, b.fillOpacity ?? 1)
    state._appearance = true
  }
  if (o.effects !== false && (a.effects || b.effects)) {
    state.effects = mixStyle(a.effects, b.effects, t)
    state._appearance = true
  }
  return state
}
export function mixStyle(a, b, t) {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t
  if (a == null || b == null) return a ?? b
  if (Array.isArray(a) && Array.isArray(b)) return a.map((v, i) => mixStyle(v, b[i], t))
  if (typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b))
    return Object.fromEntries(Object.keys(a).map((k) => [k, mixStyle(a[k], b[k], t)]))
  return t < 0.5 ? a : b
}
function insertFrames(d, o, api, all, index) {
  const seq = sequence(d)
  const tween = o.action === 'tween'
  const count = tween ? number(o.count ?? 1, 1, 512, true) : 1
  allowedSize(d.animation.frames.length + count, all.length)
  const id = seq.frames[index],
    first = frameById(d, id),
    next = seq.frames[(index + 1) % seq.frames.length]
  if (tween) check(id !== next && (index + 1 < seq.frames.length || o.wrap), '请选择相邻两帧之间的位置')
  const frames = [...d.animation.frames],
    ids = new Set(frames.map((f) => f.id)),
    added = []
  let fresh = 1
  for (let i = 0; i < count; i++) {
    while (ids.has(fresh)) fresh++
    const key = fresh++
    added.push(key)
    frames.push(
      update(first, ['FrID', 'FrDl', 'FrDs'], {
        id: key,
        delay: delay(o.delay ?? first.delay),
        dispose: dispose(o.dispose ?? first.dispose),
      }),
    )
  }
  const selected = new Set(clipLayers(all, o))
  for (const l of all) {
    const map = { ...l.frameStates }
    const a = map[id] || capture(l),
      b = map[next] || capture(l)
    for (const [i, key] of added.entries())
      map[key] =
        tween && selected.has(l)
          ? tweenState(a, b, (i + 1) / (count + 1), o)
          : o.action === 'add'
            ? capture(l)
            : { ...a }
    setStates(l, map, api.mark)
  }
  const order = [...seq.frames]
  order.splice(index + 1, 0, ...added)
  const target = tween ? index : index + 1
  changeSequence(d, { frames: order, activeFrame: target }, ['FsFr', 'AFrm'], frames)
  if (
    (o.action === 'duplicate' && id !== seq.frames[seq.activeFrame]) ||
    (tween && target !== seq.activeFrame)
  )
    applyFrame(d, target, api)
}
export function editFrame(d, o, api) {
  check(!d.framesBlocked, '原有时间信息受保护')
  check(!d.fixedChannels, '该颜色模式不支持帧动画')
  const { action } = o
  check(frameActions.includes(action), '未知帧动画操作')
  const all = layers(d)
  if (['create', 'fromLayers'].includes(action)) return start(d, o, api, all)
  const seq = sequence(d)
  check(seq, '请先创建帧动画')
  const idx = frameIndex(d, o),
    id = seq.frames[idx],
    active = currentId(d)
  if (action === 'apply') return applyFrame(d, idx, api)
  if (action === 'sequence') {
    const i = number(o.to, 0, d.animation.animations.length - 1, true)
    saveIndex(d, { ...d.animation, activeAnimation: i, _switch: true })
    applyFrame(d, sequence(d).activeFrame, api)
    return
  }
  if (action === 'clear') {
    for (const l of all) {
      if (l.frameStates || l.animationFrames) setStates(l, undefined, api.mark)
      if (l.animationFrameFlags) {
        l.animationFrameFlags = undefined
        api.mark(l, 'frameFlags')
      }
    }
    saveIndex(d, undefined)
    return
  }
  if (action === 'loop') return changeSequence(d, { repeats: repeats(o.repeats) }, ['LCnt'])
  if (action === 'timing') {
    const ids = new Set(
      o.all
        ? seq.frames
        : o.indices
          ? o.indices.map((i) => seq.frames[number(i, 0, seq.frames.length - 1, true)])
          : [id],
    )
    const keys = [],
      patch = {}
    for (const [k, field, parse] of [
      ['delay', 'FrDl', delay],
      ['dispose', 'FrDs', dispose],
      ['globalAngle', 'FrGA', (v) => number(v, -360, 360, true)],
      ['globalAltitude', 'FrGL', (v) => number(v, 0, 90, true)],
    ]) {
      if (o[k] != null) {
        keys.push(field)
        patch[k] = parse(o[k])
      }
    }
    check(keys.length && ids.size, '请选择帧及要修改的属性')
    const frames = d.animation.frames.map((f) => (ids.has(f.id) ? update(f, keys, patch) : f))
    saveIndex(d, { ...d.animation, frames })
    if (ids.has(active))
      for (const k of ['globalAngle', 'globalAltitude'])
        if (patch[k] != null) {
          d[k] = patch[k]
          d.recompose = true
        }
    return
  }
  if (['add', 'duplicate', 'tween'].includes(action)) return insertFrames(d, o, api, all, idx)
  if (action === 'reverse' || action === 'reorder') {
    const frames = [...seq.frames]
    if (action === 'reverse') {
      const start = o.index ?? 0,
        end = number(o.to ?? frames.length - 1, start, frames.length - 1, true)
      frames.splice(start, end - start + 1, ...frames.slice(start, end + 1).reverse())
    } else {
      const to = number(o.to, 0, frames.length - 1, true)
      frames.splice(idx, 1)
      frames.splice(to, 0, id)
    }
    changeSequence(d, { frames, activeFrame: frames.indexOf(active) }, ['FsFr', 'AFrm'])
    return
  }
  if (action === 'delete') {
    check(seq.frames.length > 1, '要移除最后一帧，请清空动画')
    const frames = seq.frames.filter((k) => k !== id)
    const target = id === active ? Math.min(idx, frames.length - 1) : frames.indexOf(active)
    if (id === active) applyFrame(d, seq.frames.indexOf(frames[target]), api)
    const shared = d.animation.animations.some(
      (s, i) => i !== (d.animation.activeAnimation || 0) && s.frames.includes(id),
    )
    if (!shared)
      for (const l of all) {
        if (!l.frameStates?.[id]) continue
        const map = { ...l.frameStates }
        delete map[id]
        setStates(l, map, api.mark)
      }
    changeSequence(
      d,
      { frames, activeFrame: target },
      ['FsFr', 'AFrm'],
      shared ? undefined : d.animation.frames.filter((f) => f.id !== id),
    )
    return
  }
  if (action === 'unify') {
    for (const l of clipLayers(all, o)) {
      const settings = { ...defaultFlags, ...l.animationFrameFlags }
      let bits = 0,
        valid = false
      for (const [i, key] of flagNames.entries())
        if (o[key] != null) {
          check(typeof o[key] === 'boolean', '统一选项需要开关')
          if (o[key]) bits |= [2, 1, 4, 0][i]
          settings[key] = o[key]
          valid = true
        }
      check(valid, '请指定统一项目')
      l.animationFrameFlags = settings
      api.mark(l, 'frameFlags')
      if (bits) recaptureFrames(l, l, d, o, api, bits)
    }
    return
  }
  if (action === 'update' || action === 'show') {
    const targets = clipLayers(all, o)
    if (action === 'show') check(typeof o.visible === 'boolean' && o.ids?.length, '请选择图层和可见性')
    for (const l of targets) {
      const map = { ...l.frameStates }
      for (const frame of o.all ? seq.frames : [id]) {
        const s = map[frame]
        if (action === 'update') map[frame] = capture(l, s)
        else {
          map[frame] = { ...(s || capture(l)), enabled: o.visible }
          if (frame === active) {
            l.hidden = !o.visible
            api.mark(l, 'hidden')
            d.recompose = true
          }
        }
      }
      setStates(l, map, api.mark)
    }
  }
}
export function framesForWriter(d, l) {
  if (!d.animation || !l.frameStates) return
  const rows = []
  let priorEffects
  for (const f of d.animation.frames) {
    const state = l.frameStates[f.id]
    if (!state) continue
    const row = { ...state, frames: [f.id], enable: state.enabled }
    if (!row.effects && priorEffects) row.effects = { disabled: true, scale: 1 }
    priorEffects = state.effects
    rows.push(row)
  }
  return rows.length ? rows : undefined
}
