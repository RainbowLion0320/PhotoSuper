import { parseHex, hexColor } from './colors.js'
import { gradientFill, gradientMethods, gradientStyles, paintInfo } from './shape-edit.js'
import { number, check } from './surface.js'
import { flag, choice } from './paths.js'

const glowKinds = ['innerGlow', 'outerGlow']
const geometryKeys = [
  'angle',
  'scale',
  'offsetX',
  'offsetY',
  'align',
  'reverse',
  'style',
  'dither',
  'aspectRatio',
]
const geometry = [
  'angle',
  'scale',
  'offset',
  'align',
  'reverse',
  'dither',
  'aspectRatio',
  'interpolationMethod',
]
function effectGradient(e, kind) {
  if (!e.gradient) return
  if (kind === 'stroke') return { ...e.gradient }
  const fill = { ...e.gradient }
  if (kind === 'gradientOverlay') {
    fill.style = e.type
    for (const k of geometry) if (e[k] != null) fill[k] = e[k]
  } else fill.interpolationMethod = e.interpolationMethod
  return fill
}
export function stylePaintInfo(e, kind) {
  const o = {}
  if (e.pattern) {
    const style = kind === 'stroke' ? e.pattern : e
    o.patternId = e.pattern.id
    o.align = style.align !== false && style.linked !== false
    o.phaseX = style.phase?.x ?? 0
    o.phaseY = style.phase?.y ?? 0
    o.scale = style.scale ?? 1
    if (kind !== 'bevel') o.angle = style.angle ?? 0
  }
  if (e.gradient) {
    const fill = effectGradient(e, kind)
    o.gradient = paintInfo(fill).gradient
    if (fill.colorStops?.length) {
      o.from = hexColor(fill.colorStops[0].color)
      o.to = hexColor(fill.colorStops.at(-1).color)
    }
    if (fill.style) o.style = fill.style
    for (const k of ['reverse', 'dither', 'align', 'scale', 'angle']) if (fill[k] != null) o[k] = fill[k]
    o.method = fill.interpolationMethod
    if (fill.offset) {
      o.offsetX = fill.offset.x
      o.offsetY = fill.offset.y
    }
  }
  if (e.color) o.color = hexColor(e.color)
  return o
}
function pattern(doc, e, o) {
  const stroke = o.kind === 'stroke'
  const fill = stroke ? { ...e.pattern } : e
  if (o.patternId !== undefined || !e.pattern) {
    const p = doc.patterns?.find((p) => o.patternId == null || o.patternId === p.id)
    check(p, '当前文档没有该图案，请从嵌入图案中选择')
    if (stroke) Object.assign(fill, { name: p.name, id: p.id })
    else e.pattern = { name: p.name, id: p.id }
  }
  if (o.scale != null) fill.scale = number(o.scale, 0.01, 10)
  if (o.angle != null && o.kind !== 'bevel') fill.angle = number(o.angle, -360, 360)
  if (o.align != null) {
    if (stroke) fill.linked = flag(o.align)
    if (!stroke || fill.align != null) fill.align = flag(o.align)
  }
  if (o.phaseX != null || o.phaseY != null)
    fill.phase = { x: number(o.phaseX ?? fill.phase?.x ?? 0), y: number(o.phaseY ?? fill.phase?.y ?? 0) }
  if (stroke) {
    e.pattern = fill
    e.fillType = 'pattern'
    delete e.gradient
    delete e.color
  }
}
function gradient(e, o) {
  const kind = o.kind,
    stroke = kind === 'stroke',
    g = { ...o.gradient }
  const glow = glowKinds.includes(kind)
  if (glow) check(!geometryKeys.some((k) => g[k] != null), '发光渐变的形状由范围和等高线决定')
  if (g.aspectRatio != null && !stroke) throw Error('只有渐变描边可以设置长宽比')
  if (g.type === 'solid') check(!g.noise, '实色渐变不接受杂色参数')
  if (g.type === 'noise') g.noise ??= {}
  const before = effectGradient(e, kind)
  const next = before ? { ...before } : undefined
  const shape = o.style ?? g.style ?? before?.style
  if (shape === 'shapeburst') {
    check(stroke, '形状迸发仅用于渐变描边')
    if (next) next.style = 'linear'
    g.style = 'linear'
  }
  if (o.method != null) g.method = choice(o.method, gradientMethods)
  for (const k of geometryKeys)
    if (o[k] != null && k !== 'style') {
      if (k === 'scale') number(o.scale, 0.01, 10)
      if (k === 'angle') number(o.angle, -360, 360)
      g[k] = o[k]
    }
  if (shape != null && shape !== 'shapeburst') g.style = choice(shape, gradientStyles)
  if (!before && !g.noise && !g.stops) {
    g.stops = [{ color: o.from ?? (e.color ? hexColor(e.color) : '#000000') }, { color: o.to ?? '#ffffff' }]
  }
  if (o.fade !== undefined) {
    const fade = choice(o.fade, ['out', 'in', 'opaque'])
    check(
      g.stops == null || (Array.isArray(g.stops) && g.stops.every((s) => s && typeof s === 'object')),
      '渐变色标无效',
    )
    check(g.noise == null && (g.stops || before?.type !== 'noise'), '杂色渐变没有独立的透明度标记')
    check(
      g.opacityStops == null && !g.stops?.some((s) => s.opacity != null),
      '请在渐隐预设和透明度标记之间选择一种',
    )
    g.opacityStops = [
      { offset: 0, opacity: fade === 'in' ? 0 : 1 },
      { offset: 1, opacity: fade === 'out' ? 0 : 1 },
    ]
  }
  const f = gradientFill(g, next)
  if (shape === 'shapeburst') f.style = shape
  if (o.from != null || o.to != null) {
    check(f.type === 'solid' && f.colorStops?.length >= 2, '此渐变没有可编辑的色标')
    const stops = f.colorStops.slice()
    if (o.from != null) stops[0] = { ...stops[0], color: parseHex(o.from) }
    if (o.to != null) stops[stops.length - 1] = { ...stops.at(-1), color: parseHex(o.to) }
    f.colorStops = stops
  }
  if (stroke) {
    e.fillType = 'gradient'
    e.gradient = f
    delete e.pattern
  } else {
    if (!glow) e.type = f.style
    delete f.style
    for (const k of geometry) {
      if (f[k] != null && (!glow || k === 'interpolationMethod')) e[k] = f[k]
      delete f[k]
    }
    e.gradient = f
  }
  delete e.color
}

export function glowFade(gradient) {
  const stops = gradient?.opacityStops
  if (!stops?.length || stops.every((s) => s.opacity === 1)) return 'opaque'
  const [first, last] = stops
  if (stops.length === 2 && first.location === 0 && last.location === 1 && (last.midpoint ?? 0.5) === 0.5) {
    if (first.opacity === 1 && last.opacity === 0) return 'out'
    if (first.opacity === 0 && last.opacity === 1) return 'in'
  }
  return 'custom'
}

const gradientKeys = [
  'gradient',
  'from',
  'to',
  'style',
  'offsetX',
  'offsetY',
  'method',
  'reverse',
  'dither',
  'fade',
]
export function stylePaint(doc, e, o) {
  const { kind } = o
  const stroke = kind === 'stroke'
  const hasGradient = gradientKeys.some((k) => o[k] !== undefined)
  const hasPattern = o.patternId != null || o.phaseX != null || o.phaseY != null
  const generic = stroke && (o.scale != null || o.angle != null || o.align != null)
  check(Number(hasGradient) + Number(hasPattern) + Number(o.color != null) <= 1, '请只选一种填充方式')
  if (kind === 'bevel') {
    if (o.useTexture !== undefined) e.useTexture = flag(o.useTexture)
    if (o.textureDepth != null) e.textureDepth = number(o.textureDepth, -10, 10)
    if (o.textureInvert != null) e.textureInvert = flag(o.textureInvert)
    if (
      o.useTexture ||
      hasPattern ||
      o.scale != null ||
      o.align != null ||
      o.textureDepth != null ||
      o.textureInvert != null
    ) {
      e.useTexture = o.useTexture !== false
      e.textureDepth ??= 1
      e.textureInvert ??= false
      e.align ??= true
      e.scale ??= 1
      e.phase ??= { x: 0, y: 0 }
      pattern(doc, e, o)
    }
  } else if (o.color != null) {
    check(!generic, '颜色描边不使用图案或渐变参数')
    e.color = parseHex(o.color)
    if (stroke) e.fillType = 'color'
    delete e.gradient
    delete e.pattern
  } else if (
    kind === 'patternOverlay' ||
    hasPattern ||
    (generic && !hasGradient && e.fillType === 'pattern')
  ) {
    pattern(doc, e, o)
  } else if (
    hasGradient ||
    generic ||
    (kind === 'gradientOverlay' && geometryKeys.some((k) => o[k] != null))
  ) {
    check(!generic || hasGradient || e.fillType === 'gradient', '请先选择渐变或图案描边')
    gradient(e, o)
  }
}
