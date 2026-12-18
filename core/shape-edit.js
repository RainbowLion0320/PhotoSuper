import { check, number } from './surface.js'
import { readStopColor, stopSwatch, vectorStopColors } from './stop-color.js'
import { shapeColor, shapeHex, shapeValues } from './shape-color.js'
import { patternForEdit } from './pattern-tool.js'
import { patternLinked, hasPattern } from './pattern-origin.js'
import { paintBounds } from './fills.js'
import { grayStop } from './gradient-device.js'
import { blendModes } from './blend.js'
import {
  frameOf,
  choice,
  flag,
  booleanOps,
  makeGeometry,
  moveOrigins,
  transformPaths,
  validatePaths,
} from './paths.js'
import { dropVectorMask } from './user-mask.js'
import { shapePixels, maskCache, unitPixels } from './shape-paint.js'
import { dashAppearance } from './stroke-pattern.js'
import { dashPixels } from './units.js'

export const strokePositions = ['inside', 'center', 'outside']
export const strokeCaps = ['butt', 'round', 'square']
export const strokeJoins = ['miter', 'round', 'bevel']
export const gradientStyles = ['linear', 'radial', 'angle', 'reflected', 'diamond']
export const gradientMethods = ['classic', 'perceptual', 'linear', 'smooth']
const unit = (value) => ({ units: 'Pixels', value })
function solid(d, c, prior) {
  const color = shapeColor(d, c, prior?.color)
  // Store a native gray swatch so reopening the file on a workstation
  // with a different RGB working space cannot recolor the shape.
  return { type: 'color', color: grayStop(d, color) }
}
const keys = (obj, list) => list.split(' ').some((key) => obj[key] !== undefined)
export function gradientFill(options, source, doc) {
  const g = options
  check(g && typeof g === 'object', '渐变参数无效')
  const noisy = g.noise != null || (source?.type === 'noise' && g.stops == null)
  const current = (noisy ? source?.type === 'noise' : source?.type === 'solid') ? source : null
  const f = { type: noisy ? 'noise' : 'solid', name: 'PhotoSuper', ...current }
  if (g.name != null) {
    check(typeof g.name === 'string' && g.name.length <= 1024, '无效渐变名称')
    f.name = g.name
  }
  if (noisy) {
    check(!g.stops && !g.opacityStops, '杂色渐变不能同时指定色标')
    const n = g.noise || {}
    f.roughness = number(n.roughness ?? f.roughness ?? 0.5, 0, 1)
    f.colorModel = choice(n.colorModel ?? f.colorModel ?? 'rgb', ['rgb', 'hsb', 'lab', 'hsl'])
    f.randomSeed = number(n.randomSeed ?? f.randomSeed ?? 12345, -2147483648, 2147483647, true)
    for (const k of ['restrictColors', 'addTransparency']) f[k] = flag(n[k] ?? f[k] ?? false)
    for (const k of ['min', 'max']) {
      const a = n[k] ?? f[k] ?? Array(4).fill(k === 'min' ? 0 : 1)
      check(Array.isArray(a) && a.length === 4, '杂色范围需四个分量')
      f[k] = a.map((v) => number(v, 0, 1))
    }
    check(
      f.min.every((v, i) => v <= f.max[i]),
      '杂色最小值超过最大值',
    )
  } else if (g.stops != null || !current) {
    f.smoothness ??= 0
    const stops = g.stops
    check(Array.isArray(stops) && stops.length >= 2 && stops.length <= 256, '渐变需 2 到 256 个色标')
    f.colorStops = stops
      .map((s, i) => ({
        color: readStopColor(s, doc),
        ...(s.type ? { type: choice(s.type, ['foreground', 'background', 'user']) } : {}),
        location: number(s.offset ?? i / (stops.length - 1), 0, 1),
        midpoint: number(s.midpoint ?? 0.5, 0.01, 0.99),
      }))
      .sort((a, b) => a.location - b.location)
    vectorStopColors(f.colorStops, current?.colorStops, doc)
    f.opacityStops = stops
      .map((s, i) => ({
        opacity: number(s.opacity ?? 1, 0, 1),
        location: number(s.offset ?? i / (stops.length - 1), 0, 1),
        midpoint: number(s.midpoint ?? 0.5, 0.01, 0.99),
      }))
      .sort((a, b) => a.location - b.location)
  }
  if (g.opacityStops != null) {
    check(
      Array.isArray(g.opacityStops) && g.opacityStops.length >= 2 && g.opacityStops.length <= 256,
      '渐变需 2 到 256 个透明度标记',
    )
    f.opacityStops = g.opacityStops
      .map((s) => ({
        opacity: number(s.opacity, 0, 1),
        location: number(s.offset, 0, 1),
        midpoint: number(s.midpoint ?? 0.5, 0.01, 0.99),
      }))
      .sort((a, b) => a.location - b.location)
  }
  f.style = choice(g.style ?? f.style ?? 'linear', gradientStyles)
  f.interpolationMethod = choice(g.method ?? f.interpolationMethod ?? 'classic', gradientMethods)
  if (g.angle != null || !current) f.angle = number(g.angle ?? 90, -3600, 3600)
  if (g.scale != null || !current) f.scale = number(g.scale ?? 1, 0.00001, 1000)
  if (g.aspectRatio != null) f.aspectRatio = number(g.aspectRatio, 0.01, 100)
  if (g.smoothness != null) f.smoothness = number(g.smoothness, 0, 1)
  for (const k of ['dither', 'reverse', 'align']) if (g[k] != null) f[k] = flag(g[k])
  if (g.offsetX != null || g.offsetY != null)
    f.offset = {
      x: number(g.offsetX ?? f.offset?.x ?? 0, -100, 100),
      y: number(g.offsetY ?? f.offset?.y ?? 0, -100, 100),
    }
  return f
}
function choosePaint(d, o, source) {
  const pattern = keys(o, 'patternId patternScale patternAngle patternX patternY patternLinked')
  check(
    Number(o.color !== undefined) + Number(o.gradient !== undefined) + Number(pattern) <= 1,
    '请选择纯色、渐变或图案中的一种',
  )
  if (o.color != null) return solid(d, o.color, source)
  if (o.gradient != null) {
    const f = gradientFill(o.gradient, source, d)
    // Only the Classic ramp interpolates the single gray component.
    // Keep the original RGB stops for perceptual and linear methods
    // and leave all imported stop records intact on an unrelated edit.
    if (d.mode === 'Grayscale' && f.interpolationMethod === 'classic' &&
        f.colorStops && f.colorStops !== source?.colorStops) {
      const retained = new Set(source?.colorStops?.map((s) => s.color))
      for (const s of f.colorStops) if (!retained.has(s.color)) s.color = grayStop(d, s.color)
    }
    // Photoshop seeds new dithered fill layers. Effect gradients and
    // presets store their noise parameters outside the color ramp.
    if (f.dither && f.type === 'solid' && !source?.dither) f.noisePreSeed ??= 10001
    return f
  }
  if (pattern) {
    const old = source?.type === 'pattern' ? source : null
    const ref = d.patterns?.find((v) => v.id === (o.patternId ?? old?.id))
    check(ref, '找不到文稿内的图案')
    const linked = o.patternLinked == null ? patternLinked(old) : flag(o.patternLinked)
    return {
      ...old,
      type: 'pattern',
      name: ref.name,
      id: ref.id,
      linked,
      align: linked,
      phase: { x: number(o.patternX ?? old?.phase?.x ?? 0), y: number(o.patternY ?? old?.phase?.y ?? 0) },
      scale: number(o.patternScale ?? old?.scale ?? 1, 0.01, 100),
      angle: number(o.patternAngle ?? old?.angle ?? 0, -3600, 3600),
    }
  }
  return source ?? solid(d, '#4685d0')
}
const strokePaintFields =
  'strokeColor strokeGradient strokePatternId strokePatternScale strokePatternAngle strokePatternX strokePatternY strokePatternLinked'
export function strokeOptions(d, l, o) {
  const line = l?.vectorMask?.paths?.every((p) => p.open)
  const current = l?.vectorStroke
  const s = {
    fillEnabled: !line,
    strokeEnabled: !!line,
    lineWidth: unit(line ? 2 : 1),
    lineAlignment: line ? 'center' : 'inside',
    miterLimit: 4,
    lineCapType: 'butt',
    lineJoinType: 'miter',
    lineDashOffset: unit(0),
    lineDashSet: [],
    blendMode: 'normal',
    opacity: 1,
    content: solid(d, line && o.color ? o.color : '#141517'),
    resolution: d.resolution || 72,
    ...current,
  }
  if (o.fillEnabled != null) s.fillEnabled = flag(o.fillEnabled)
  if (o.strokeWidth != null) {
    s.lineWidth = unit(number(o.strokeWidth, 0, 4096))
    s.strokeEnabled = o.strokeWidth > 0
  }
  if (o.strokeEnabled != null) s.strokeEnabled = flag(o.strokeEnabled)
  if (o.strokeEnabled === true && !(s.lineWidth.value > 0)) s.lineWidth = unit(1)
  if (keys(o, strokePaintFields)) {
    const paint = choosePaint(
      d,
      {
        color: o.strokeColor,
        gradient: o.strokeGradient,
        patternId: o.strokePatternId,
        patternAngle: o.strokePatternAngle,
        patternScale: o.strokePatternScale,
        patternX: o.strokePatternX,
        patternY: o.strokePatternY,
        patternLinked: o.strokePatternLinked,
      },
      s.content,
    )
    s.content = patternForEdit(d, paint, s.content)
    if (o.strokeEnabled == null && o.strokeWidth == null) s.strokeEnabled = true
  }
  if (o.strokeOpacity != null) {
    s.opacity = number(o.strokeOpacity, 0, 1)
    delete s.descriptorOpacity
  }
  if (o.strokeMode != null) s.blendMode = choice(o.strokeMode, blendModes)
  if (o.position != null) s.lineAlignment = choice(o.position, strokePositions)
  if (o.cap != null) s.lineCapType = choice(o.cap, strokeCaps)
  if (o.join != null) s.lineJoinType = choice(o.join, strokeJoins)
  if (o.miter != null) s.miterLimit = number(o.miter, 1, 1000)
  check(o.dashUnit === undefined || o.dashes !== undefined, '请同时提供虚线序列和它的单位')
  if (o.dashes !== undefined) {
    check(Array.isArray(o.dashes) && o.dashes.length <= 64, '虚线最多使用 64 个数值')
    const units = choice(o.dashUnit ?? 'pixels', ['pixels', 'width']) === 'width' ? 'None' : 'Pixels'
    s.lineDashSet = o.dashes.map((v) => ({ units, value: number(v, 0, 4096) }))
    check(!o.dashes.length || o.dashes.some((v) => v > 0), '虚线间距不能全为零')
  }
  if (o.dashOffset != null) s.lineDashOffset = unit(number(o.dashOffset, -4096, 4096))
  return s
}

function geometry(d, l, o) {
  const current = l.vectorMask
  if (o.sourcePath != null) {
    const ref = o.sourcePath === -1 ? d.workPath : d.savedPaths?.[o.sourcePath]
    check(ref?.paths?.length, '路径不存在')
    o = { ...o, kind: 'path', paths: ref.paths }
  }
  const old = frameOf(l)
  const lineEdit = keys(o, 'lineWeight arrowStart arrowEnd arrowWidth arrowLength arrowConcavity')
  if (lineEdit) check((o.kind ?? old.kind) === 'line', '请选择直线形状调整粗细和箭头')
  const edits = lineEdit || keys(o, 'kind x y width height radius sides ratio x2 y2 paths rotation')
  if (edits) {
    let result
    if (old.kind === 'path' && !o.kind && !o.paths) {
      const sx = o.width == null ? 1 : number(o.width, 0.001, 16384) / (old.width || 1)
      const sy = o.height == null ? 1 : number(o.height, 0.001, 16384) / (old.height || 1)
      const m = [sx, 0, 0, sy, (o.x ?? old.x) - old.x * sx, (o.y ?? old.y) - old.y * sy]
      result = {
        vectorMask: { ...current, paths: transformPaths(current.paths, m) },
        vectorOrigination: moveOrigins(l.vectorOrigination, m),
      }
    } else {
      const kind = o.kind ?? (o.paths ? 'path' : old.kind)
      result = makeGeometry(d, {
        ...old,
        ...o,
        kind,
        centerline: lineEdit ? false : (o.centerline ?? old.centerline),
      })
    }
    if (o.append || o.action === 'add') {
      check(result.vectorMask, '不能追加无限填充路径')
      const paths = result.vectorMask.paths.slice()
      paths[0] = {
        ...paths[0],
        operation: choice(o.operation ?? paths[0].operation ?? 'combine', booleanOps),
      }
      const items =
        l.vectorOrigination?.keyDescriptorList ||
        current?.paths.filter((p, i) => !i || p.operation).map(() => ({ keyShapeInvalidated: true })) ||
        []
      l.vectorMask = { ...current, paths: [...(current?.paths || []), ...paths] }
      l.vectorOrigination = { keyDescriptorList: [...items, ...result.vectorOrigination.keyDescriptorList] }
    } else {
      l.vectorMask = result.vectorMask ? { ...current, ...result.vectorMask } : undefined
      l.vectorOrigination = result.vectorOrigination
    }
  }
  if (o.matrix != null) {
    check(l.vectorMask?.paths?.length, '该图层没有可变换的路径')
    l.vectorMask = { ...l.vectorMask, paths: transformPaths(l.vectorMask.paths, o.matrix) }
    l.vectorOrigination = moveOrigins(l.vectorOrigination, o.matrix)
  }
  if (o.operation !== undefined && !edits) {
    check(l.vectorMask?.paths?.length, '无可修改的子路径')
    const paths = l.vectorMask.paths.slice()
    const i = number(o.component ?? 0, 0, paths.length - 1, true)
    paths[i] = { ...paths[i], operation: choice(o.operation, booleanOps) }
    l.vectorMask = { ...l.vectorMask, paths }
  }
  if (l.vectorMask?.paths?.length) validatePaths(d, l.vectorMask.paths)
  if (keys(o, 'invert disabled linked density feather')) {
    check(l.vectorMask, '请先创建矢量蒙版')
    const vm = { ...l.vectorMask }
    if (o.invert != null) vm.invert = flag(o.invert)
    if (o.disabled != null) vm.disable = flag(o.disabled)
    if (o.linked != null) vm.notLink = !flag(o.linked)
    l.vectorMask = vm
    if (o.density != null || o.feather != null) {
      const mask = { defaultColor: 255, ...l.mask }
      if (o.density != null) mask.vectorMaskDensity = number(o.density, 0, 1)
      if (o.feather != null) mask.vectorMaskFeather = number(o.feather, 0, 1000)
      l.mask = mask
    }
  }
  return edits || o.matrix != null || o.operation !== undefined
}
function fallback(d, l, changed) {
  const m = l.mask
  if (!changed) return false
  if (!l.vectorMask) return dropVectorMask(l)
  if (!m?.fromVectorData) return false
  l.mask = { ...m, ...maskCache(d, l, !!l.realMask) }
  return true
}
function initialPatternOrigin(d, l) {
  if (!l.vectorMask || l.referencePoint || !hasPattern(l)) return false
  const { x, y } = paintBounds(l, d)
  l.referencePoint = { x, y }
  return true
}
function alignment(l, o) {
  if (o.alignPixels === undefined) return false
  check(l.vectorMask?.paths?.length, '对齐像素需要形状路径')
  l.usingAlignedRendering = flag(o.alignPixels)
  return true
}
export function newShape(d, o, mask) {
  const l = { type: 'vector', left: 0, top: 0 }
  check(o.kind || o.paths || o.sourcePath != null, '请选择形状或提供路径')
  if (o.kind === 'line' && o.lineWeight == null) {
    const centerline = !!(
      o.dashes?.length ||
      (o.cap && o.cap !== 'butt') ||
      o.strokeMode ||
      o.strokeOpacity != null ||
      o.strokeGradient ||
      o.strokePatternId ||
      o.fillEnabled === false
    )
    if (centerline && !o.arrowStart && !o.arrowEnd) o = { ...o, centerline: true }
    else
      o = {
        ...o,
        lineWeight: o.strokeWidth || 2,
        color: o.strokeColor ?? o.color,
        strokeWidth: 0,
        strokeEnabled: false,
      }
  }
  geometry(d, l, o)
  alignment(l, o)
  if (mask) l.mask = mask
  l.vectorFill = choosePaint(d, o)
  if (l.vectorMask) l.vectorStroke = strokeOptions(d, l, o)
  initialPatternOrigin(d, l)
  return { ...l, ...shapePixels(d, l) }
}
export function editShape(d, l, o, mark) {
  check(l.vectorFill && l.type === 'vector', '请选择可编辑的形状或填充图层')
  const priorStroke = l.vectorStroke
  const hadPattern = hasPattern(l)
  const before =
    hadPattern && l.vectorMask && keys(o, 'x y matrix') && o.operation == null ? paintBounds(l, d) : null
  const geom = geometry(d, l, o)
  if (alignment(l, o)) mark(l, 'vectorAlignment')
  if (geom) check(!l.protected?.position, '图层位置已锁定')
  const newFill = patternForEdit(d, choosePaint(d, o, l.vectorFill), l.vectorFill)
  if (newFill !== l.vectorFill) {
    l.vectorFill = newFill
    mark(l, 'vectorFill')
  }
  if (
    keys(
      o,
      strokePaintFields +
        ' strokeEnabled fillEnabled strokeWidth strokeOpacity strokeMode position cap join miter dashes dashUnit dashOffset',
    )
  ) {
    check(l.vectorMask, '独立填充图层没有可描边的路径')
    l.vectorStroke = strokeOptions(d, l, o)
    // Legacy lines have a geometric weight independent from stroke width.
    mark(l, 'vectorStroke')
    if (!priorStroke) mark(l, 'vectorFill', 'vectorMask')
  }
  if (priorStroke && !l.vectorMask) {
    delete l.vectorStroke
    mark(l, 'vectorFill', 'vectorStroke')
  }
  if (!hadPattern && initialPatternOrigin(d, l)) mark(l, 'fxrp')
  if (before && l.vectorMask && hasPattern(l)) {
    const after = paintBounds(l, d)
    const x = after.x - before.x,
      y = after.y - before.y
    if (x || y) {
      l.referencePoint = { x: (l.referencePoint?.x || 0) + x, y: (l.referencePoint?.y || 0) + y }
      mark(l, 'fxrp')
    }
  }
  if (geom) mark(l, 'vectorMask', 'vectorOrigin')
  if (keys(o, 'invert linked disabled')) mark(l, 'vectorMask')
  const repaintMask = geom || keys(o, 'invert disabled feather density alignPixels') ||
    (l.usingAlignedRendering && l.vectorStroke !== priorStroke)
  if (fallback(d, l, repaintMask) || keys(o, 'density feather'))
    mark(l, 'mask')
  Object.assign(l, shapePixels(d, l))
  mark(l, 'pixels')
}
export function editVectorMask(d, l, o, mark) {
  if (o.action === 'remove') {
    check(l.vectorMask, '没有矢量蒙版')
    if (l.vectorFill) return editShape(d, l, { kind: 'fill' }, mark)
    delete l.vectorMask
    delete l.vectorOrigination
    if (fallback(d, l, true)) mark(l, 'mask')
    mark(l, 'vectorMask', 'vectorOrigin')
    return
  }
  if (o.action != null) choice(o.action, ['set', 'add', 'options'])
  if (l.vectorFill) return editShape(d, l, o, mark)
  const geom = geometry(d, l, o)
  if (geom) check(!l.protected?.position, '图层位置已锁定')
  check(l.vectorMask, '请提供矢量蒙版路径')
  mark(l, 'vectorMask')
  if (geom) mark(l, 'vectorOrigin')
  if (fallback(d, l, geom || keys(o, 'invert disabled feather density')) || keys(o, 'density feather'))
    mark(l, 'mask')
}
export function paintInfo(f, doc) {
  if (!f) return {}
  if (f.type === 'color') {
    const nativeColor = shapeValues(doc, f.color)
    return { color: shapeHex(doc, f.color), ...(nativeColor && { nativeColor }) }
  }
  if (f.type === 'pattern')
    return {
      patternId: f.id,
      patternScale: f.scale ?? 1,
      patternAngle: f.angle ?? 0,
      patternX: f.phase?.x || 0,
      patternY: f.phase?.y || 0,
      patternLinked: patternLinked(f),
    }
  const stops = f.colorStops?.map((s) => ({
    ...stopSwatch(s.color, doc),
    ...(s.type ? { type: s.type } : {}),
    offset: s.location,
    midpoint: s.midpoint,
  }))
  const opacityStops = f.opacityStops?.map((s) => ({
    opacity: s.opacity,
    offset: s.location,
    midpoint: s.midpoint,
  }))
  return {
    gradient: {
      type: f.type,
      name: f.name,
      ...(f.type === 'noise'
        ? {
            noise: {
              roughness: f.roughness,
              colorModel: f.colorModel,
              randomSeed: f.randomSeed,
              restrictColors: f.restrictColors,
              addTransparency: f.addTransparency,
              min: f.min,
              max: f.max,
            },
          }
        : {}),
      style: f.style,
      angle: f.angle,
      scale: f.scale,
      method: f.interpolationMethod,
      reverse: f.reverse,
      dither: f.dither,
      align: f.align,
      smoothness: f.smoothness,
      aspectRatio: f.aspectRatio,
      offsetX: f.offset?.x,
      offsetY: f.offset?.y,
      stops,
      opacityStops,
    },
  }
}
export function shapeInfo(d, l) {
  if (!l.vectorFill && !l.vectorMask) return
  const s = l.vectorStroke,
    content = paintInfo(s?.content, d)
  const relative = s?.lineDashSet?.length && s.lineDashSet.every(v => v.units === 'None')
  const dashes = relative ? s.lineDashSet.map(v => v.value) : dashPixels(s, d)
  const center = s?.lineAlignment === 'center' || l.vectorMask?.paths?.every((p) => p.open)
  return {
    ...frameOf(l),
    alignPixels: l.vectorMask && l.vectorFill ? !!l.usingAlignedRendering : undefined,
    ...paintInfo(l.vectorFill, d),
    strokeEnabled: !!s?.strokeEnabled,
    fillEnabled: s?.fillEnabled !== false,
    strokeColor: content.color,
    ...(content.nativeColor && { nativeStrokeColor: content.nativeColor }),
    strokeGradient: content.gradient,
    strokePatternId: content.patternId,
    strokePatternScale: content.patternScale,
    strokePatternAngle: content.patternAngle,
    strokePatternX: content.patternX,
    strokePatternY: content.patternY,
    strokePatternLinked: content.patternLinked,
    strokeWidth: unitPixels(s?.lineWidth, d),
    strokeOpacity: s?.opacity ?? 1,
    position: s?.lineAlignment,
    cap: s?.lineCapType,
    join: s?.lineJoinType,
    dashes,
    dashUnit: dashes?.length ? (relative ? 'width' : 'pixels') : undefined,
    dashPreview: dashes?.length
      ? dashAppearance(dashes, s.lineCapType, center, relative ? unitPixels(s.lineWidth, d) : 1)
      : undefined,
    dashOffset: unitPixels(s?.lineDashOffset, d),
    strokeMode: s?.blendMode,
    invert: !!l.vectorMask?.invert,
    disabled: !!l.vectorMask?.disable,
    linked: !l.vectorMask?.notLink,
    density: l.mask?.vectorMaskDensity ?? 1,
    feather: l.mask?.vectorMaskFeather ?? 0,
  }
}
