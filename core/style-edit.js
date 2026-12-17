import { blendModes } from './blend.js'
import { number, check } from './surface.js'
import { hexColor, parseHex } from './colors.js'
import { validateContour } from './style-contour.js'
import { stylePaint, stylePaintInfo } from './style-paint.js'
import { effectKeys } from './styles.js'
import { firstEffectOrigin } from './pattern-origin.js'

const pixels = (value) => ({ value, units: 'Pixels' })
const linear = () => ({
  name: 'Linear',
  curve: [
    { x: 0, y: 0 },
    { x: 255, y: 255 },
  ],
})
export const multipleEffects = new Set([
  'dropShadow',
  'innerShadow',
  'solidFill',
  'stroke',
  'gradientOverlay',
])
export const bevelStyles = ['inner bevel', 'outer bevel', 'emboss', 'pillow emboss', 'stroke emboss']
export const bevelTechniques = ['smooth', 'chisel hard', 'chisel soft']
export const glowTechniques = ['softer', 'precise']
export const validBlend = blendModes.filter((m) => m !== 'dissolve')

export function gradientPair(from, to) {
  return {
    type: 'solid',
    name: 'PhotoSuper',
    smoothness: 0,
    colorStops: [
      { color: parseHex(from), location: 0, midpoint: 0.5 },
      { color: parseHex(to), location: 1, midpoint: 0.5 },
    ],
    opacityStops: [
      { opacity: 1, location: 0, midpoint: 0.5 },
      { opacity: 1, location: 1, midpoint: 0.5 },
    ],
  }
}
function defaults(kind) {
  const base = {
    enabled: true,
    present: true,
    showInDialog: true,
    blendMode: 'normal',
    color: parseHex('#171922'),
    opacity: 1,
  }
  switch (kind) {
    case 'dropShadow':
    case 'innerShadow':
      return {
        ...base,
        blendMode: 'multiply',
        opacity: 0.55,
        useGlobalLight: false,
        angle: 120,
        distance: pixels(10),
        size: pixels(14),
        choke: pixels(0),
        noise: 0,
        antialiased: true,
        contour: linear(),
        ...(kind === 'dropShadow' ? { layerConceals: true } : {}),
      }
    case 'stroke':
      return { ...base, position: 'outside', fillType: 'color', size: pixels(3) }
    case 'outerGlow':
    case 'innerGlow':
      return {
        ...base,
        blendMode: 'screen',
        color: parseHex('#fff4c8'),
        opacity: 0.75,
        technique: 'softer',
        size: pixels(16),
        choke: pixels(0),
        contour: linear(),
        range: 0.5,
        noise: 0,
        jitter: 0,
        ...(kind === 'innerGlow' ? { source: 'edge' } : {}),
      }
    case 'solidFill':
      return { ...base, color: parseHex('#408bff') }
    case 'gradientOverlay':
      return {
        enabled: true,
        present: true,
        showInDialog: true,
        blendMode: 'normal',
        opacity: 1,
        gradient: gradientPair('#18488a', '#78f4cc'),
        angle: 90,
        type: 'linear',
        reverse: false,
        dither: false,
        interpolationMethod: 'classic',
        align: true,
        scale: 1,
        offset: { x: 0, y: 0 },
      }
    case 'satin':
      return {
        ...base,
        blendMode: 'multiply',
        opacity: 0.4,
        size: pixels(12),
        distance: pixels(8),
        angle: 19,
        invert: true,
        contour: linear(),
        antialiased: true,
      }
    case 'bevel':
      return {
        enabled: true,
        present: true,
        showInDialog: true,
        size: pixels(6),
        angle: 120,
        altitude: 30,
        style: 'inner bevel',
        highlightBlendMode: 'screen',
        shadowBlendMode: 'multiply',
        highlightColor: parseHex('#ffffff'),
        shadowColor: parseHex('#000000'),
        highlightOpacity: 0.65,
        shadowOpacity: 0.65,
        technique: 'smooth',
        strength: 1,
        soften: pixels(0),
        useGlobalLight: false,
        direction: 'up',
        contour: linear(),
        antialiasGloss: true,
        useShape: false,
        useTexture: false,
      }
    case 'patternOverlay':
      return {
        enabled: true,
        present: true,
        showInDialog: true,
        opacity: 1,
        blendMode: 'normal',
        align: true,
        scale: 1,
        phase: { x: 0, y: 0 },
        angle: 0,
      }
    default:
      throw new Error('无法识别此图层样式')
  }
}
export function getStyle(l, kind, index = 0) {
  const value = l.effects?.[kind]
  const e = multipleEffects.has(kind) ? value?.[index] : value
  const current = e?.present !== false ? e : null
  return { ...defaults(kind), ...current, enabled: !!current && current.enabled !== false }
}
export function styleInfo(l) {
  if (!l.effects) return
  const result = []
  for (const kind of effectKeys) {
    const raw = l.effects[kind]
    if (!raw) continue
    const entries = Array.isArray(raw) ? raw : [raw]
    entries.forEach((e, index) => {
      if (e.present === false) return
      const o = {
        kind,
        index,
        enabled: e.enabled !== false,
        blendMode: e.blendMode,
        opacity: e.opacity,
        size: e.size?.value,
        distance: e.distance?.value,
        angle: e.angle,
        position: e.position,
        scale: e.scale,
      }
      Object.assign(o, stylePaintInfo(e, kind))
      if (e.choke) o.spread = e.choke.value
      if (e.soften) o.soften = e.soften.value
      if (kind === 'bevel') o.bevelStyle = e.style
      for (const k of ['highlightColor', 'shadowColor']) if (e[k]) o[k] = hexColor(e[k])
      for (const k of [
        'strength',
        'altitude',
        'direction',
        'useGlobalLight',
        'layerConceals',
        'antialiased',
        'invert',
        'contour',
        'range',
        'jitter',
        'noise',
        'technique',
        'source',
        'shapeContour',
        'antialiasGloss',
        'useShape',
        'useTexture',
        'textureDepth',
        'textureInvert',
        'highlightOpacity',
        'shadowOpacity',
        'highlightBlendMode',
        'shadowBlendMode',
        'overprint',
        'fillType',
      ])
        if (e[k] != null) o[k] = e[k]
      result.push(o)
    })
  }
  return result
}
const oneOf = (v, options) => {
  check(options.includes(v), '不支持此样式参数 ' + v)
  return v
}
const flag = (v) => {
  check(typeof v === 'boolean', '开关需要布尔值')
  return v
}
const glows = ['innerGlow', 'outerGlow']
const shadows = ['innerShadow', 'dropShadow']
const bevel = ['bevel']
const contourKinds = [...shadows, ...glows, 'satin', 'bevel']
const gradientKinds = ['gradientOverlay', 'stroke']
const patternKinds = ['patternOverlay', 'bevel', 'stroke']
const match = (keys, kinds) => Object.fromEntries(keys.split(' ').map((k) => [k, kinds]))
const keys = {
  color: ['solidFill', ...shadows, ...glows, 'stroke', 'satin'],
  size: [...contourKinds, 'stroke'],
  angle: [...shadows, 'satin', 'bevel', 'patternOverlay', ...gradientKinds],
  useGlobalLight: [...shadows, 'bevel'],
  distance: [...shadows, 'satin'],
  ...match('noise spread', [...shadows, ...glows]),
  ...match('antialiased contour', contourKinds),
  ...match('scale align', [...patternKinds, 'gradientOverlay']),
  ...match('patternId phaseX phaseY', patternKinds),
  ...match('from to gradient method', [...gradientKinds, ...glows]),
  ...match('style reverse dither offsetX offsetY', gradientKinds),
  ...match('position overprint', ['stroke']),
  layerConceals: ['dropShadow'],
  source: ['innerGlow'],
  range: [...glows, 'bevel'],
  technique: [...glows, 'bevel'],
  jitter: glows,
  fade: glows,
  invert: ['satin'],
  ...match(
    'bevelStyle strength altitude direction soften highlightColor shadowColor highlightOpacity shadowOpacity highlightBlendMode shadowBlendMode shapeContour useShape antialiasGloss useTexture textureDepth textureInvert',
    bevel,
  ),
}
function editControls(doc, e, o) {
  const { kind } = o
  if (o.enabled !== undefined) e.enabled = flag(o.enabled)
  if (o.opacity != null) {
    if (kind === 'bevel') e.shadowOpacity = e.highlightOpacity = number(o.opacity, 0, 1)
    else e.opacity = number(o.opacity, 0, 1)
  }
  if (o.blendMode !== undefined) {
    check(kind !== 'bevel', '浮雕高光和阴影分别使用独立混合模式')
    e.blendMode = oneOf(o.blendMode, validBlend)
  }
  if (o.size !== undefined) e.size = pixels(number(o.size, 0, 500))
  if (o.distance !== undefined)
    e.distance = pixels(Math.max(kind === 'satin' ? 1 : 0, number(o.distance, 0, 1000)))
  if (o.spread !== undefined) e.choke = pixels(number(o.spread, 0, 100))
  if (o.position !== undefined) e.position = oneOf(o.position, ['inside', 'center', 'outside'])
  if (o.strength !== undefined) e.strength = number(o.strength, 0.01, 10)
  if (o.altitude !== undefined) e.altitude = number(o.altitude, 0, 90)
  if (o.direction !== undefined) e.direction = oneOf(o.direction, ['up', 'down'])
  if (o.angle !== undefined && !gradientKinds.includes(kind) && kind !== 'patternOverlay') {
    e.angle = number(o.angle, -360, 360)
    if (keys.useGlobalLight.includes(kind)) e.useGlobalLight = false
  }
  if (o.altitude !== undefined) e.useGlobalLight = false
  for (const k of [
    'antialiased',
    'useGlobalLight',
    'invert',
    'layerConceals',
    'useShape',
    'antialiasGloss',
    'overprint',
  ])
    if (o[k] !== undefined) e[k] = flag(o[k])
  for (const k of ['range', 'noise', 'jitter', 'highlightOpacity', 'shadowOpacity'])
    if (o[k] !== undefined) e[k] = number(o[k], 0, 1)
  if (o.source !== undefined) e.source = oneOf(o.source, ['edge', 'center'])
  if (o.technique !== undefined)
    e.technique = oneOf(o.technique, kind === 'bevel' ? bevelTechniques : glowTechniques)
  if (o.bevelStyle !== undefined) e.style = oneOf(o.bevelStyle, bevelStyles)
  if (o.soften !== undefined) e.soften = pixels(number(o.soften, 0, 16))
  for (const k of ['highlightColor', 'shadowColor']) if (o[k] !== undefined) e[k] = parseHex(o[k])
  for (const k of ['highlightBlendMode', 'shadowBlendMode'])
    if (o[k] !== undefined) e[k] = oneOf(o[k], validBlend)
  if (o.contour !== undefined) e.contour = validateContour(o.contour)
  if (o.shapeContour !== undefined) {
    e.shapeContour = validateContour(o.shapeContour)
    e.useShape = o.useShape !== false
  }
  if (e.useShape && !e.shapeContour) e.shapeContour = linear()
  stylePaint(doc, e, o)
}
export function editStyle(doc, l, o, origin) {
  const { kind } = o
  check(effectKeys.includes(kind), '请输入有效的图层样式类型')
  const effects = { ...l.effects, disabled: !!l.effects?.disabled, scale: l.effects?.scale ?? 1 }
  const multiple = multipleEffects.has(kind)
  const entries = multiple ? [...(effects[kind] || [])] : effects[kind] ? [effects[kind]] : []
  const index = number(o.index ?? 0, 0, multiple ? Math.min(9, entries.length) : 0, true)
  const prior = entries[index]
  const active = prior && prior.present !== false
  const order = origin ? (origin.order?.[kind]?.slice() ?? entries.map((_, i) => i)) : null
  const move = o.moveTo !== undefined
  if (o.duplicate !== undefined) flag(o.duplicate)
  if (o.remove !== undefined) flag(o.remove)
  if (o.remove || move || o.duplicate) {
    check(active, '没有该样式')
    check(Number(!!o.remove) + Number(move) + Number(!!o.duplicate) === 1, '删除、移动和复制效果需分步操作')
    for (const key of Object.keys(o))
      if (o[key] !== undefined)
        check(
          ['op', 'id', 'kind', 'index', 'moveTo', 'remove', 'duplicate'].includes(key),
          '调整样式顺序时请单独修改参数',
        )
    if (o.remove) {
      entries.splice(index, 1)
      order?.splice(index, 1)
    } else {
      check(multiple, '此效果只能有一份')
      if (move) {
        const to = number(o.moveTo, 0, entries.length - 1, true)
        entries.splice(to, 0, entries.splice(index, 1)[0])
        if (order) order.splice(to, 0, order.splice(index, 1)[0])
      } else {
        check(entries.length < 10, '同类效果最多 10 份')
        entries.splice(index + 1, 0, { ...prior })
        if (order) order.splice(index + 1, 0, order[index])
      }
    }
  } else {
    if (order && index >= order.length) order.push(null)
    for (const [key, kinds] of Object.entries(keys))
      if (o[key] !== undefined) check(kinds.includes(kind), kind + ' 不包含 ' + key + ' 参数')
    if (o.reset !== undefined) flag(o.reset)
    const e = { ...(active && !o.reset ? prior : defaults(kind)) }
    editControls(doc, e, o)
    entries[index] = e
  }
  if (order) origin.order = { ...origin.order, [kind]: order }
  if (entries.length) effects[kind] = multiple ? entries : entries[0]
  else delete effects[kind]
  return effectKeys.some((key) => effects[key]) ? effects : undefined
}

export function applyEffect(doc, l, op, mark) {
  const origin = l.styleOrigin ? { ...l.styleOrigin } : undefined
  l.effects = editStyle(doc, l, op, origin)
  l.styleOrigin = origin
  if ((op.kind === 'patternOverlay' || op.patternId) && !op.remove && !l.referencePoint) {
    l.referencePoint = firstEffectOrigin(l)
    mark(l, 'fxrp')
  }
  mark(l, 'effects')
}
