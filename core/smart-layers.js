// Split one placement into independently editable layers. Always read
// the embedded source, never follow a path from an untrusted PSD.
import { check } from './surface.js'
import { extractAsset, pruneAssets } from './linked-data.js'
import { assetFormat, assetName, cachedSource } from './smart.js'
import { stackRecipe } from './stack-resource.js'
import { adjustmentSource } from './adjustment-source.js'
import { stackSources } from './stack-object.js'
import { selectChildComp } from './smart-comps.js'
import { transferStack } from './transfer.js'
import { openDocument, imageDocument, flatten } from './document.js'
import { asAffine, pixelsIn, translate } from './geometry-plan.js'
import { homography, checkedQuad, rectangleQuad, quadBounds } from './projective.js'
import { makeGeometry } from './paths.js'
import { deformationMesh } from './deformation.js'
import { refreshLocks } from './layer-options.js'

const raster = new Set(['jpg', 'png', 'webp', 'gif'])
export function needsSmartPixels(file) {
  return raster.has(assetFormat(file)) && !cachedSource(file)
}
function sourceFor(d, l) {
  const p = l.placedLayer,
    file = extractAsset(d, l),
    format = assetFormat(file)
  if (raster.has(format)) {
    const pixels = cachedSource(file)
    check(pixels, '请先载入嵌入图像的原始像素，或使用栅格化智能对象')
    return imageDocument(pixels, assetName(file))
  }
  check(
    ['psd', 'psb', 'tif', 'pdf', 'eps'].includes(format),
    '此对象无法直接展开，请导出原件，或在副本中栅格化',
  )
  if ((format === 'psd' || format === 'psb') && stackRecipe(file.data)) return stackSources(file)
  const child = openDocument(adjustmentSource(file.data) ?? file.data, {
    page: p.pageNumber || 1,
    workingProfile: d.workingProfile,
  })
  check(child.compatibility.editable && !child.missingLayers, '无法完整读取内部图层，请先导出原件检查')
  if (format === 'psd' || format === 'psb') return selectChildComp(child, p)
  return child
}
// Photoshop rounds an exact half-pixel toward an even coordinate.
function nearest(v) {
  const floor = Math.floor(v)
  return Math.abs(v - floor - 0.5) < 1e-8 ? floor + (floor & 1) : Math.round(v)
}
function placementFor(p, child, mode) {
  const { width: w, height: h } = child
  const quad = checkedQuad(p.nonAffineTransform || p.transform)
  if (mode === 'original') {
    // Photoshop centers the original canvas on the transformed placement.
    const box = quadBounds(quad)
    const left = nearest(box.x + (box.width - w) / 2),
      top = nearest(box.y + (box.height - h) / 2)
    return { matrix: translate(left, top), quad: rectangleQuad(left, top, w, h) }
  }
  check(!deformationMesh(p), '无法把网格变形直接应用到内部图层，请选「按原始尺寸居中」')
  const matrix = homography(quad).map((v, i) => v / (i % 3 === 0 ? w : i % 3 === 1 ? h : 1))
  if (!asAffine(matrix))
    check(
      !flatten(child.layers).some((l) => l.text),
      '透视变换不能直接应用到可编辑文字，请选「按原始尺寸居中」',
    )
  return { matrix, quad }
}
function needsFrame(src) {
  return flatten(src.layers).some((l) => {
    if (l.effects || (l.vectorFill && !l.vectorMask)) return true
    if (l.children) return false
    const r = pixelsIn(l, src)
    return r && (r.left < 0 || r.top < 0 || r.right > src.width || r.bottom > src.height)
  })
}
function frameMask(doc, q) {
  const knots = [0, 2, 4, 6].map((i) => q.slice(i, i + 2))
  return makeGeometry(doc, { kind: 'path', paths: [{ knots }] }).vectorMask
}
const outerKeys = [
  'hidden',
  'opacity',
  'fillOpacity',
  'blendMode',
  'clipping',
  'mask',
  'realMask',
  'vectorMask',
  'layerColor',
  'blendingRanges',
  'blendClippendElements',
  'blendInteriorElements',
  'knockout',
  'knockoutDepth',
  'layerMaskAsGlobalMask',
  'vectorMaskAsGlobalMask',
  'transparencyShapesLayer',
  'channelBlendingRestrictions',
  'referencePoint',
  'effects',
  'styleOrigin',
  'linkGroup',
  'linkGroupEnabled',
]
function simple(layer) {
  return (
    !layer.mask &&
    !layer.realMask &&
    !layer.vectorMask &&
    !layer.effects &&
    !layer.knockout &&
    !layer.blendingRanges?.channels?.length &&
    !layer.channelBlendingRestrictions?.length
  )
}
function singleChild(parent, stack) {
  const a = stack[0]
  return (
    stack.length === 1 &&
    !a.hidden &&
    !a.clipping &&
    a.opacity === 1 &&
    (a.fillOpacity ?? 1) === 1 &&
    a.blendMode === 'normal' &&
    a.type !== 'adjustment' &&
    a.type !== 'group' &&
    simple(parent) &&
    !a.linkGroup
  )
}

export function smartToLayers(doc, o, { locate, make, mark, assertText, nameOf }) {
  const { l, list, index } = locate(doc, o.id),
    p = l.placedLayer
  check(p, '请选择智能对象')
  check(!l.locked && !l.protected?.composite, '请先解锁智能对象')
  const { placement = 'current', keepOriginal = true, interpolation = 'bicubic' } = o
  check(placement === 'current' || placement === 'original', '请选择保持当前变换或按原始尺寸居中')
  check(typeof keepOriginal === 'boolean', '保留原对象需要布尔值')
  check(['nearest', 'bilinear', 'bicubic'].includes(interpolation), '请选择有效的插值方式')
  const child = sourceFor(doc, l)
  const { matrix, quad } = placementFor(p, child, placement)
  check(child.layers.length, '智能对象中没有可展开的图层')
  check(!child.layers.some((v) => v.artboard), '此对象包含画板，请先在内部文档中选择画板内的图层')
  const stacked = transferStack(child, doc, child.layers, 0, 0, {
    mark,
    make,
    assertText,
    placement: { matrix, interpolation },
  })
  const mask = placement === 'current' && needsFrame(child) ? frameMask(doc, quad) : null
  let result
  if (!mask && singleChild(l, stacked)) {
    result = stacked[0]
    result.name = nameOf(o.name ?? l.name)
    result.opacity = l.opacity
    if (l.fillOpacity != null) {
      result.fillOpacity = l.fillOpacity
      mark(result, 'fillOpacity')
    }
    result.blendMode = l.blendMode
    result.hidden = l.hidden
    result.clipping = !!l.clipping
    if (l.layerColor != null) {
      result.layerColor = l.layerColor
      mark(result, 'label')
    }
    mark(result, 'name', 'opacity', 'blendMode', 'hidden', 'clipping')
  } else {
    const props = { type: 'group', opened: true, children: stacked }
    for (const key of outerKeys) if (l[key] != null) props[key] = l[key]
    if (mask) {
      if (l.vectorMask)
        props.children = [
          make(doc, '原画布边界', { type: 'group', opened: true, children: stacked, vectorMask: mask }),
        ]
      else props.vectorMask = mask
    }
    result = make(doc, o.name ?? l.name.slice(0, 240) + ' - 智能对象组', props)
  }
  if (!keepOriginal && l.linkGroup) {
    result.linkGroup = l.linkGroup
    result.linkGroupEnabled = l.linkGroupEnabled
    doc.linksChanged = true
  }
  if (keepOriginal) {
    delete result.linkGroup
    delete result.linkGroupEnabled
    l.hidden = true
    mark(l, 'hidden')
    list.splice(index + 1, 0, result)
  } else {
    list.splice(index, 1, result)
    pruneAssets(doc, [l], flatten(doc.layers))
  }
  refreshLocks([result])
  doc.recompose = true
  return result.id
}
