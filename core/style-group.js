import { applyPreset } from './style-library.js'
import { check, number } from './surface.js'
import { scaleEffects } from './geometry-paths.js'
import { firstEffectOrigin } from './pattern-origin.js'

export const styleActions = ['clear', 'visibility', 'scale', 'copy', 'apply', 'globalLight']
export function styleTargets(d, o, locate) {
  check(o.id == null || o.ids == null, '请指定 id 或 ids 其中之一')
  const ids = o.ids ?? (o.id == null ? [] : [o.id])
  check(
    Array.isArray(ids) && ids.length > 0 && ids.length <= 10000 && new Set(ids).size === ids.length,
    '请指定不重复的目标图层',
  )
  return ids.map((id) => {
    const l = locate(d, id).l
    check(!l.locked, '图层已锁定 ' + l.name)
    return l
  })
}
export function setLayerStyle(l, effects, origin, mark) {
  l.effects = effects
  l.styleOrigin = origin
  if (
    !l.referencePoint &&
    (effects?.patternOverlay || effects?.bevel?.pattern || effects?.stroke?.some((e) => e.pattern))
  ) {
    l.referencePoint = firstEffectOrigin(l)
    mark(l, 'fxrp')
  }
  mark(l, 'effects')
}
export function layerStyle(d, o, { locate, mark, command }) {
  const { action } = o
  check(styleActions.includes(action), '未知图层样式操作')
  const props = {
    clear: [],
    visibility: ['visible'],
    scale: ['factor'],
    copy: ['sourceId'],
    apply: ['index', 'library', 'blending'],
    globalLight: ['angle', 'altitude'],
  }
  const common = action === 'globalLight' ? [] : ['id', 'ids']
  for (const key of Object.keys(o))
    if (o[key] !== undefined)
      check(['op', 'action', ...common, ...props[action]].includes(key), '此样式操作不支持 ' + key)
  d.recompose = true
  if (action === 'globalLight') {
    check(o.angle != null || o.altitude != null, '请设置全局光角度或高度')
    if (o.angle != null) d.globalAngle = number(o.angle, -360, 360, true)
    if (o.altitude != null) d.globalAltitude = number(o.altitude, 0, 90, true)
    d.lightChanged = true
    return
  }
  const layers = styleTargets(d, o, locate)
  if (action === 'apply') return applyPreset(d, o, layers, { locate, mark, command, setLayerStyle })
  const src = action === 'copy' ? locate(d, o.sourceId).l : null
  if (src) check(src.effects, '来源图层没有样式')
  if (action === 'visibility') check(typeof o.visible === 'boolean', '请设置样式可见性')
  if (action === 'scale') number(o.factor, 0.01, 10)
  let changed = false
  for (const l of layers) {
    if (l === src || (!l.effects && !src)) continue
    let { effects, styleOrigin } = l
    if (action === 'copy') {
      effects = src.effects
      styleOrigin = src.styleOrigin
    } else if (action === 'clear') {
      effects = undefined
      styleOrigin = undefined
    } else if (action === 'visibility') effects = { ...effects, disabled: !o.visible }
    else {
      effects = scaleEffects(effects, o.factor)
      const scaled = (e) => ({ ...e, scale: Math.max(0.01, Math.min(10, (e.scale ?? 1) * o.factor)) })
      if (effects.patternOverlay) effects.patternOverlay = scaled(effects.patternOverlay)
      if (effects.bevel?.pattern) effects.bevel = scaled(effects.bevel)
      if (effects.stroke)
        effects.stroke = effects.stroke.map((e) => (e.pattern ? { ...e, pattern: scaled(e.pattern) } : e))
    }
    setLayerStyle(l, effects, styleOrigin, mark)
    changed = true
  }
  check(changed, src ? '请选择来源以外的目标图层' : '目标图层没有样式')
  return layers[0].id
}
