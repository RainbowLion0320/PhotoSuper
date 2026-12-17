import { devicePlanes, separatedMode, attachProcess } from './process-pixels.js'
import { processImage, layerFrame } from './component-edit.js'
import { hasPattern } from './pattern-origin.js'
import { transformSlices } from './slice-layout.js'
import { transformAnalysis } from './analysis-edit.js'
import { moveBoardOrigin, shiftGuides } from './artboard-guides.js'
import { check, dimensions, surface, color } from './surface.js'
import {
  pagePlan,
  pageRect,
  layerBounds,
  projectPoints,
  imageBounds,
  boundsQuad,
  asAffine,
  resamplers,
  enclosingBounds,
} from './geometry-plan.js'
import { quadForChange, quadBounds, placementTransforms } from './projective.js'
import { changeMatrix, transformedBounds, translatedBy } from './transform-plane.js'
import { maskSamples, filterSource } from './filter-resources.js'
import { composeMatrix, choice } from './paths.js'
import { sampleMap, gridTransform } from './raw-transform.js'
import { shapePixels } from './shape-paint.js'
import { transformPixels, transformMask, scalarTransform } from './geometry-samples.js'
import {
  movedPaths,
  movedOrigins,
  movePagePaths,
  styleFactor,
  scaleEffects,
  moveVectorPaint,
} from './geometry-paths.js'
import { transformGuides, setResolution } from './page-settings.js'
import { plateSamples, originalPlane, plateCanvas } from './channels.js'
import { layerBytes } from './pixel-preservation.js'
import { maxSample, readPlane } from './channel-bytes.js'
import { scanPSD } from './preserve.js'
import { quantizeFixed } from './fixed-mode.js'
import { transformSmart, refreshMovedFilters } from './smart.js'
import { readFrame, writeFrame } from './smart-filter.js'
import { projectTracks } from './timeline-keys.js'
import { reprojectComps } from './layer-comps.js'
import { expandedLinks } from './layer-options.js'
import { userMask, setUserMask } from './user-mask.js'
import { selectedLayer } from './selection.js'
import { selectionWeight, selectionBounds, packedSelection } from './selection-mask.js'

function targetLayers(d, o, locate) {
  const ids = o.ids ?? [o.id]
  check(Array.isArray(ids) && ids.length && new Set(ids).size === ids.length, '请指定要变换的图层')
  const explicit = ids.map((id) => locate(d, id).l)
  const selected =
    o.linked === false || o.target === 'selection' || o.target === 'mask'
      ? explicit
      : expandedLinks(d, explicit)
  const covered = new Set()
  function include(l) {
    if (covered.has(l)) return
    covered.add(l)
    l.children?.forEach(include)
  }
  for (const a of selected) a.children?.forEach(include)
  return selected.filter((l) => !covered.has(l))
}
export function transformBox(d, o, locate) {
  const layers = targetLayers(d, o, locate)
  if (o.target === 'selection') {
    check(layers.length === 1 && d.selection, '请选择单个像素图层中的区域')
    return selectionBounds(d.selection)
  }
  if (o.target === 'mask') {
    check(layers.length === 1, '请选择单个图层蒙版')
    const mask = userMask(layers[0])
    check(mask?.canvas && !mask.fromVectorData, '请选择一个像素蒙版')
    return imageBounds(mask)
  }
  return layerBounds(d, layers)
}
function selectionAfter(s, d, m, mode) {
  if (!s) return null
  const source = { ...selectionBounds(s), depth: 8 },
    bounds = transformedBounds(source, m)
  const left = Math.max(0, bounds.left),
    right = Math.min(d.width, bounds.right)
  const top = Math.max(0, bounds.top),
    bottom = Math.min(d.height, bounds.bottom)
  if (left >= right || top >= bottom) return null
  const width = right - left,
    height = bottom - top
  if (!s.mask && gridTransform(m)) return { x: left, y: top, width, height }
  const data = s.mask || new Uint8ClampedArray(s.width * s.height).fill(255)
  const a = scalarTransform(source, data, m, { left, right, top, bottom }, 0, mode)
  return packedSelection(d, {
    x: left,
    y: top,
    width,
    height,
    mask: new Uint8ClampedArray(a.buffer, a.byteOffset, a.length),
  })
}
function moveSelectionPixels(d, l, m, o, mode, mark) {
  check(
    l.type === 'pixel' &&
      l.canvas &&
      !l.protected?.composite &&
      !l.protected?.transparency &&
      !l.transparencyProtected,
    '请在未锁定的像素图层中变换选区内容',
  )
  const s = d.selection
  const src = selectedLayer(d, l)
  const dest = transformPixels(src, m, d.depth, mode)
  const { left, top, right, bottom } = enclosingBounds([imageBounds(l), imageBounds(dest)])
  const width = right - left,
    height = bottom - top
  dimensions(width, height)
  const box = { x: left, y: top, w: width, h: height }
  const a = readFrame(l, box),
    b = readFrame(dest, box)
  for (let y = top, i = 0; y < bottom; y++)
    for (let x = left; x < right; x++, i += 4) {
      const sourceAlpha = o.copy ? 1 : 1 - selectionWeight(s, x, y) / 255
      const sa = b[i + 3],
        da = a[i + 3] * sourceAlpha * (1 - sa)
      const alpha = sa + da
      for (let k = i; k < i + 3; k++) a[k] = alpha ? (b[k] * sa + a[k] * da) / alpha : 0
      a[i + 3] = alpha
    }
  if (l.source != null && !l.resampled && !l.prePaint)
    l.prePaint = { left: l.left, top: l.top, canvas: l.canvas }
  Object.assign(l, writeFrame(a, box, d.depth))
  mark(l, 'pixels')
  d.previousSelection = d.selection
  d.selection = selectionAfter(s, d, m, mode)
}
function positioned(v, dx, dy) {
  return { ...v, left: v.left + dx, top: v.top + dy, right: v.right + dx, bottom: v.bottom + dy }
}
function smartRecords(d, l, m, mode, all, mark) {
  const p = l.placedLayer,
    delta = translatedBy(m)
  check(p?.transform, '原智能对象缺少变换信息')
  const q = projectPoints(m, p.nonAffineTransform || p.transform)
  if (!all && !delta) {
    transformSmart(d, l, { quad: q, interpolation: mode === 'area' ? 'bilinear' : mode }, mark)
    return true
  }
  l.placedLayer = { ...p, ...placementTransforms(q) }
  mark(l, 'smartTransform')
  if (l.filterInput) {
    if (delta) l.filterInput = positioned(l.filterInput, ...delta)
    else l.filterInput = transformPixels(filterSource(d, l.filterInput), m, d.depth, mode)
  }
  const mask = l.filterPixels
  if (mask && (all || p.filter?.maskLinked)) {
    if (delta) l.filterPixels = positioned(mask, ...delta)
    else {
      const bounds = transformedBounds(mask, m)
      const samples = scalarTransform(
        mask,
        maskSamples(mask),
        m,
        bounds,
        p.filter?.maskExtendWithWhite === false ? 0 : maxSample(mask.depth),
        mode,
      )
      l.filterPixels = { ...bounds, depth: mask.depth, samples }
    }
  }
  return false
}
// Resample the plates themselves, including edited K and out-of-gamut
// Lab colors. For fractional coverage interpolate premultiplied ink,
// then unassociate it. Integer maps preserve hidden color samples too.
function transformDevice(d, l, image, m, mode) {
  const p = layerFrame(l, d.depth),
    channels = devicePlanes(d, l, p)
  const source = { ...imageBounds(l), depth: d.depth },
    bounds = imageBounds(image)
  const target = layerFrame(image, d.depth)
  const max = maxSample(d.depth)
  const exact = mode === 'nearest' || gridTransform(m)
  let alpha
  if (!exact) {
    const a = new Float32Array(p.width * p.height)
    for (let i = 0; i < a.length; i++) a[i] = p.data[i * 4 + 3] / max
    alpha = scalarTransform({ ...source, depth: 32 }, a, m, bounds, 0, mode)
  }
  const output = channels.map((plane) => {
    if (exact) return scalarTransform(source, plane, m, bounds, 0, mode)
    const v = new Float32Array(plane.length)
    for (let i = 0; i < v.length; i++) v[i] = (plane[i] * p.data[i * 4 + 3]) / max
    const values = scalarTransform({ ...source, depth: 32 }, v, m, bounds, 0, mode)
    const data = new plane.constructor(values.length)
    for (let i = 0; i < values.length; i++)
      if (alpha[i] > 1e-6) data[i] = Math.round(Math.max(0, Math.min(max, values[i] / alpha[i])))
    return data
  })
  image.canvas = processImage(d, target, output)
}
function moveRaster(d, l, m, mode, limit, mark) {
  const image = transformPixels(l, m, d.depth, mode, limit) ?? {
    left: 0,
    top: 0,
    right: 1,
    bottom: 1,
    canvas: surface(1, 1),
  }
  if (l.canvas === image.canvas) {
    if (l.left !== image.left || l.top !== image.top) {
      if (l.prePaint)
        l.prePaint = {
          ...l.prePaint,
          left: l.prePaint.left + image.left - l.left,
          top: l.prePaint.top + image.top - l.top,
        }
      mark(l, 'position')
    }
  } else {
    let map
    if (l.source != null || l.cloneSource != null) {
      const prior = l.sampleMap?.canvas === l.canvas ? l.sampleMap : null
      if (prior || (!l.fields.includes('pixels') && !l.fields.includes('text')))
        map = sampleMap(m, l, image, prior)
    }
    if (separatedMode(d) && !map && l.type === 'pixel') transformDevice(d, l, image, m, mode)
    if (l.extraLayerChannels?.length) {
      const { width: w, height: h } = l.canvas
      l.extraLayerChannels = l.extraLayerChannels.map((c) => {
        if (!c.samples && c.length <= 2) return c
        const data =
          c.samples ||
          readPlane(layerBytes(l.carried?.bytes ?? d.original, c, w, h, d.depth, d.psb), d.depth, w, h)
        const src = { ...imageBounds(l), depth: d.depth }
        const samples = scalarTransform(src, data, m, imageBounds(image), 0, mode)
        return { ...c, samples }
      })
    }
    l.sampleMap = map ? { ...map, canvas: image.canvas } : null
    l.prePaint = null
    l.resampled = true
    mark(l, 'pixels')
  }
  Object.assign(l, image)
}
function regularLayer(d, l, mark) {
  if (
    l.background &&
    l.canvas &&
    (l.left !== 0 ||
      l.top !== 0 ||
      l.canvas.width !== d.width ||
      l.canvas.height !== d.height ||
      l.fields.includes('pixels'))
  ) {
    // A PSD Background without transparency must cover the entire image.
    // Its original color samples can stay encoded when only the bounds move.
    l.background = false
    mark(l, 'regularLayer', 'position')
  }
}
// Layer state metadata already lists each child's own translation.
// Move only a group's local masks here, without translating its children twice.
export function moveRecordedLayer(d, l, dx, dy, mark) {
  const children = l.children
  try {
    if (children) l.children = undefined
    moveLayer(d, l, {
      old: d,
      m: [1, 0, dx, 0, 1, dy, 0, 0, 1],
      mode: 'nearest',
      all: true,
      mark,
      scale: 1,
      o: {},
      recorded: true,
    })
  } finally {
    if (children) l.children = children
  }
}
// Moving an entire board transforms the contents, including attached masks,
// alternate states and animated paths in board coordinates.
export function transformBoard(d, l, { m, guideMatrix, overrides }, mark, o) {
  shiftGuides(d, l, guideMatrix)
  const scale = o.scaleStyles !== false ? styleFactor(m) : 1
  moveLayer(d, l, { old: d, m, all: true, scale, mark, mode: 'bicubic', o, overrides })
}
// A pasted stack uses the source page for canvas-aligned gradients and the
// destination page for normalized vector mask coordinates.
export function translateStack(d, old, layers, dx, dy, mark, placement) {
  const m = placement?.matrix ?? [1, 0, dx, 0, 1, dy, 0, 0, 1]
  const shift = translatedBy(m)
  if (shift && !shift[0] && !shift[1] && old.width === d.width && old.height === d.height) return
  const mode = placement?.interpolation ?? 'nearest'
  const scale = shift ? 1 : styleFactor(m)
  const projectShape = !!placement && !shift
  for (const l of layers) moveLayer(d, l, { old, m, mode, all: true, scale, mark, o: {}, projectShape })
}
function moveLayer(d, l, state) {
  const mapped = state.overrides?.get(l)
  if (mapped) state = { ...state, m: mapped, scale: state.o.scaleStyles !== false ? styleFactor(mapped) : 1 }
  const { old, m, mode, all, mark, scale, limit, o } = state
  const src = { ...l }
  if (all && !state.recorded && ((l.compStates && d.layerComps?.list.length) || l.frameStates))
    reprojectComps(l, m, scale, mark)
  if (all && !state.recorded && l.timeline?.tracks?.length) projectTracks(l, m, scale, mark)
  if (!all) check(!l.locked && !l.protected?.position, '所选图层或组的位置受保护')
  if (!all && o.target === 'mask') {
    const updated = transformMask(userMask(l), m, d.depth, mode)
    setUserMask(d, l, updated, mark)
    return
  }
  if (!all && o.target === 'selection') {
    moveSelectionPixels(d, l, m, o, mode, mark)
    regularLayer(d, l, mark)
    return
  }
  if (l.referencePoint) {
    const [x, y] = projectPoints(m, [l.referencePoint.x, l.referencePoint.y])
    if (x !== l.referencePoint.x || y !== l.referencePoint.y) {
      l.referencePoint = { x, y }
      mark(l, 'fxrp')
    }
  }
  if (l.artboard?.rect) {
    if (!all) shiftGuides(d, l, m)
    const { x, y, width, height } = quadBounds(projectPoints(m, boundsQuad(l.artboard.rect)))
    l.artboard = { ...l.artboard, rect: { left: x, top: y, right: x + width, bottom: y + height } }
    mark(l, 'artboardBounds')
  }
  if (l.children) for (const child of l.children) moveLayer(d, child, state)
  if (l.text) {
    const a = asAffine(m)
    check(a, '文字图层只能直接做仿射变换。请将所选内容转为智能对象以保留可编辑文字，再进行透视变换。')
    check(l.text.transform?.length === 6, '原文字变换记录不完整，无法安全变换')
    l.text = { ...l.text, transform: composeMatrix(a, l.text.transform) }
    mark(l, 'textPosition')
  } else if (l.type === 'text') throw Error('旧版文字图层缺少可变换的文字描述')
  const moveVector = !!l.vectorMask && (all || !l.vectorMask.notLink || l.type === 'vector')
  if (moveVector) {
    l.vectorMask = movedPaths(d, l.vectorMask, m)
    l.vectorOrigination = movedOrigins(l.vectorOrigination, m)
    mark(l, 'vectorMask')
    if (l.vectorOrigination) mark(l, 'vectorOrigin')
  }
  if (l.vectorFill || l.vectorStroke) moveVectorPaint(old, src, d, l, m, scale, mark)
  if (l.effects && Math.abs(1 - scale) > 1e-8) {
    l.effects = scaleEffects(l.effects, scale)
    mark(l, 'effects')
  }
  for (const key of ['mask', 'realMask']) {
    const mask = l[key]
    if (!mask || (mask.fromVectorData && !moveVector && !all)) continue
    const updated = transformMask(mask, m, d.depth, mode)
    if (scale !== 1)
      for (const p of ['userMaskFeather', 'vectorMaskFeather']) if (mask[p]) updated[p] = mask[p] * scale
    l[key] = updated
    mark(l, 'mask')
  }
  if (l.mask?.fromVectorData && l.realMask && !moveVector && !all) setUserMask(d, l, userMask(l), mark)
  if (l.placedLayer && smartRecords(d, l, m, mode, all, mark)) return
  if (
    l.vectorFill &&
    (!l.canvas ||
      // Even an integer translation can move a quarter-turn repeat
      // across a sampling boundary. Rebuild the native pattern, not
      // a translated copy of Photoshop's optional byte raster cache.
      hasPattern(l) ||
      (!l.vectorMask && (!translatedBy(m) || old.width !== d.width || old.height !== d.height)) ||
      state.projectShape ||
      (!all && !gridTransform(m)))
  ) {
    try {
      Object.assign(l, shapePixels(d, l))
      mark(l, 'pixels')
      return
    } catch (error) {
      if (!l.canvas) throw error
    }
  }
  if (l.canvas) {
    moveRaster(d, l, m, mode, l.type === 'pixel' ? limit : null, mark)
    regularLayer(d, l, mark)
  }
  if (l.placedLayer && !all) refreshMovedFilters(d, l, mark)
}
function movePlates(old, d, m, mode) {
  if (!old.plates?.length) return
  const src = { ...pageRect(old), depth: d.depth }
  d.plates = old.plates.map((p, i) => {
    const values = plateSamples(old, i)
    const outside = p.kind === 'spot' || old.mode === 'Multichannel' ? maxSample(d.depth) : 0
    return { ...p, samples: scalarTransform(src, values, m, pageRect(d), outside, mode) }
  })
  d.platesDirty = true
}
function fixedImage(old, d, m, mode, mark) {
  const l = d.layers[0]
  if (d.mode === 'Multichannel') {
    l.canvas = plateCanvas(d, 0, true)
  } else {
    const box = pageRect(d)
    if (d.mode === 'Indexed' && (mode === 'nearest' || gridTransform(m))) {
      const src = old.indices || originalPlane(d.original, scanPSD(d.original), 0)
      d.indices = scalarTransform(
        { ...pageRect(old), depth: 8 },
        src,
        m,
        box,
        d.transparencyIndex ?? 0,
        'nearest',
      )
    } else d.indices = null
    const image = transformPixels(l, m, d.depth, mode, box)
    const c = surface(d.width, d.height)
    if (image) c.getContext('2d').drawImage(image.canvas, image.left, image.top)
    l.canvas = quantizeFixed(d, c)
  }
  Object.assign(l, { left: 0, top: 0, right: d.width, bottom: d.height })
  mark(l, 'pixels')
}
function savedComposite(old, d, m, mode) {
  d.composite = null
  d.compositeMap = null
  d.recompose = true
  if (
    !old.original ||
    old.recompose ||
    !old.composite ||
    old.layers.length !== old.baseCount ||
    d.fixedChannels
  )
    return
  const map = sampleMap(m, old, d, old.compositeMap)
  if (!map || (old.pageTransformed && !old.compositeMap)) return
  const image = transformPixels({ left: 0, top: 0, canvas: old.composite }, m, d.depth, mode, pageRect(d))
  if (!image || image.left || image.top || image.canvas.width !== d.width || image.canvas.height !== d.height)
    return
  if (separatedMode(d) && image.canvas !== old.composite) {
    const src = devicePlanes(
      old,
      { left: 0, top: 0, canvas: old.composite },
      layerFrame({ canvas: old.composite }, old.depth),
    )
    const before = { ...pageRect(old), depth: old.depth }
    attachProcess(
      image.canvas,
      src.map((plane) => scalarTransform(before, plane, m, pageRect(d), 0, 'nearest')),
      d.depth,
    )
  }
  d.composite = image.canvas
  d.compositeMap = map
  d.recompose = false
}
export function editGeometry(d, o, { locate, mark, make }) {
  const old = { ...d }
  const mode = choice(o.interpolation ?? (d.fixedChannels ? 'nearest' : 'bicubic'), resamplers)
  if (o.op === 'transform') {
    const layers = targetLayers(d, o, locate)
    const before = boundsQuad(transformBox(d, o, locate))
    const q = quadForChange(before, o)
    if (before.every((v, i) => Math.abs(v - q[i]) < 1e-8)) return o.ids?.at(-1) ?? o.id
    const m = changeMatrix(before, q)
    const scale = o.scaleStyles ? styleFactor(m) : 1
    for (const l of layers) moveLayer(d, l, { old, m, mode, all: false, mark, scale, o })
    d.recompose = true
    return o.ids?.at(-1) ?? o.id
  }
  const { width, height, m: matrix, clip } = pagePlan(d, o)
  const m = gridTransform(matrix) || matrix
  const shift = translatedBy(m)
  const noMovement = shift && shift[0] === 0 && shift[1] === 0
  setResolution(d, o.resolution)
  if (width === d.width && height === d.height && noMovement && !clip && o.op !== 'crop') return
  const scale = (o.scaleStyles ?? o.op === 'imageSize') ? styleFactor(m) : 1
  transformGuides(d, m)
  moveBoardOrigin(d, m)
  d.width = width
  d.height = height
  movePagePaths(d, m)
  transformSlices(d, m)
  transformAnalysis(d, m)
  movePlates(old, d, m, mode)
  if (old.selection) d.selection = selectionAfter(old.selection, d, m, mode)
  if (old.previousSelection) d.previousSelection = selectionAfter(old.previousSelection, d, m, mode)
  if (o.op === 'crop' && o.keepSelection !== true) {
    if (d.selection) d.previousSelection = d.selection
    d.selection = null
  }
  const limit = clip ? pageRect(d) : null
  if (d.fixedChannels) fixedImage(old, d, m, mode, mark)
  else {
    for (const l of d.layers) moveLayer(d, l, { old, m, mode, all: true, scale, mark, o, limit })
    if (o.background && o.background !== 'transparent') {
      const canvas = surface(width, height),
        ctx = canvas.getContext('2d')
      ctx.fillStyle = color(o.background)
      ctx.fillRect(0, 0, width, height)
      if (o.op === 'canvasSize' && shift) ctx.clearRect(shift[0], shift[1], old.width, old.height)
      d.layers.unshift(make(d, '画布底色', { canvas }))
      d.recompose = true
    }
  }
  savedComposite(old, d, m, mode)
  if (o.background && o.background !== 'transparent') d.recompose = true
  d.pageTransformed = true
  d.layersChanged = true
}
