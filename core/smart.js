import { placementBox } from './pdf-placement.js'
import {
  rectangleQuad,
  placementTransforms,
  quadForChange,
  projectedPixels,
  homography,
  inverseMatrix,
  project,
} from './projective.js'
import { scaledWarp, deformationMesh, editWarp } from './deformation.js'
import { changeFilterMask, transformFilterMask } from './filter-mask.js'
import { maxSample } from './channel-bytes.js'
import { filterSource, blankFilterMask, maskSamples } from './filter-resources.js'
import { storedFilterOutput } from './filter-preview.js'
import { filterValues } from './filter-catalog.js'
import { filterForWriter } from './filter-record.js'
import { distortionInfo, liquidRequest, liquidCommand } from './distort.js'
import { applyLiveFilters, renderFilterEdit, editLiveFilter, distortionBox } from './smart-filter.js'
import { check, dimensions, number } from './surface.js'
import { describeInstance, refreshVariant, variantCanvas } from './smart-comps.js'
import { sourceComp } from './layer-comps.js'
import { stackInfo } from './stack-resource.js'
import { stackDescription } from './stack-native.js'
import { originalInfo } from './raw-source.js'
import { adjustmentSourceInfo } from './adjustment-source.js'
import { putAsset, assetById } from './linked-data.js'

export function uniqueId() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  return Array.from(
    bytes,
    (v, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + v.toString(16).padStart(2, '0'),
  ).join('')
}
import { isEps } from './eps-bytes.js'
function four(data) {
  return data && String.fromCharCode(...data.subarray(0, 4))
}
export function assetFormat(f) {
  const data = f?.data
  if (data?.length) {
    if (four(data) === '8BPS') return data[5] === 2 ? 'psb' : 'psd'
    if (four(data) === '\x89PNG') return 'png'
    if (data[0] === 255 && data[1] === 216) return 'jpg'
    if (four(data) === 'RIFF' && four(data.subarray(8)) === 'WEBP') return 'webp'
    if (isEps(data)) return 'eps'
    if (four(data) === '%PDF') return 'pdf'
    if (['II*\0', 'MM\0*', 'II+\0', 'MM\0+'].includes(four(data))) return 'tif'
    if (/^GIF8/.test(four(data))) return 'gif'
    if (/<svg[\s>]/i.test(new TextDecoder().decode(data.subarray(0, 512)))) return 'svg'
    return 'bin'
  }
  return (
    f?.name
      ?.split('.')
      .pop()
      ?.toLowerCase()
      .replace(/^jpeg$/, 'jpg') || 'bin'
  )
}
const sourceTypes = {
  psd: '8BPS',
  psb: '8BPB',
  png: 'png',
  jpg: 'JPEG',
  webp: 'WEBP',
  tif: 'TIFF',
  gif: 'GIF',
  svg: 'SVG',
  pdf: 'PDF',
  eps: 'EPSF',
}
export function cleanFilename(s) {
  const result = String(s || '')
    .split(/[/\\]/)
    .pop()
    .replace(/[\x00-\x1f<>:"|?*]/g, '_')
    .trim()
  return result && !/^\.*$/.test(result) ? result : 'Object'
}
export function assetName(f) {
  const name = cleanFilename(f?.name),
    format = assetFormat(f)
  return name.toLowerCase().endsWith('.' + format) ||
    (format === 'eps' && /\.(epsf|epsi|ai|dcs|dcs2)$/i.test(name)) ||
    (format === 'pdf' && /\.ai$/i.test(name)) ||
    (format === 'tif' && /\.tiff$/i.test(name)) ||
    (format === 'jpg' && /\.jpeg$/i.test(name))
    ? name
    : name + '.' + format
}
export function smartInfo(d, l, counts) {
  if (!l.placedLayer) return
  const p = l.placedLayer,
    f = assetById(d, p.id)
  return {
    id: p.id,
    instance: p.placed,
    comps: describeInstance(f, p),
    kind: p.type,
    sourceName: f?.name && cleanFilename(f.name),
    embedded: !!f?.data?.length,
    linked: !!p.external,
    format: f && assetFormat(f),
    pdf:
      f && assetFormat(f) === 'pdf'
        ? { page: p.pageNumber || 1, pages: p.totalPages || 1, box: placementBox(p.crop), crop: p.crop }
        : undefined,
    raw: originalInfo(f),
    adjustmentSource: adjustmentSourceInfo(f),
    stack: stackDescription(p) || stackInfo(f),
    bytes: f?.data?.length ?? f?.linkedFile?.fileSize,
    instances: counts?.get(p.id),
    width: p.width,
    height: p.height,
    resolution: p.resolution?.value,
    transform: p.transform,
    nonAffineTransform: p.nonAffineTransform,
    warp: p.warp?.style,
    filterEnabled: p.filter?.enabled,
    hasFilterMask: !!l.filterPixels,
    filterMaskEnabled: p.filter?.maskEnabled,
    filterMaskLinked: p.filter?.maskLinked,
    filters: p.filter?.list.map((item, index) => ({
      index,
      name: item.name,
      type: item.type,
      enabled: item.enabled,
      opacity: item.opacity,
      blendMode: item.blendMode,
      params: filterValues(item),
      ...distortionInfo(item),
    })),
  }
}

export function moveSmart(p, dx, dy) {
  check(p?.transform, '缺少智能对象变换记录')
  const move = (q) => q?.map((v, i) => v + (i % 2 ? dy : dx))
  return { ...p, ...placementTransforms(move(p.nonAffineTransform || p.transform)) }
}
export function independentCopy(d, p) {
  const f = assetById(d, p.id)
  check(f, '原稿缺少此智能对象的资源')
  const id = uniqueId()
  const src = d.originalAssets?.includes(f) ? f.id : f.cloneAsset
  putAsset(d, { ...f, id, cloneAsset: src })
  return { ...p, id, placed: uniqueId() }
}
export function copiedPlacement(d, l, independent, forks = new Map()) {
  const p = l.placedLayer
  check(p, '原稿缺少智能对象记录')
  if (!independent) return { ...p, placed: uniqueId() }
  if (forks.has(p.id)) return { ...p, id: forks.get(p.id), placed: uniqueId() }
  const copy = independentCopy(d, p)
  forks.set(p.id, copy.id)
  return copy
}
export function smartForWriter(l, reused) {
  const p = l.placedLayer
  if (!p) return
  if (!reused) return p
  const fields = l.fields
  if (
    fields.some((k) =>
      [
        'smartWarp',
        'smartSize',
        'smartExternal',
        'smartFilter',
        'smartConvert',
        'smartComp',
        'smartStack',
      ].includes(k),
    )
  ) {
    // Old smart filters (sometimes even third-party filters) are kept as
    // descriptor bytes unless the user changes the filter stack explicitly.
    return { ...p, filter: fields.includes('smartFilter') ? filterForWriter(p.filter) : undefined }
  }
}
export function material(o, id = uniqueId()) {
  const { canvas, data, filename } = o
  dimensions(canvas?.width, canvas?.height)
  check(
    data instanceof Uint8Array && data.length > 0 && data.length <= 512 * 1024 * 1024,
    '缺少置入内容，或文件过大',
  )
  const format = assetFormat({ data }),
    name = cleanFilename(filename || 'Object.' + format)
  check(sourceTypes[format] && name.length <= 255, '不支持此素材格式或文件名过长')
  const file = { id, name, type: sourceTypes[format], creator: '8BIM' }
  if (o.linked) {
    const path = (o.linkPath || name).replaceAll('\\', '/')
    check(
      path.length <= 4096 && !/^(\/|[a-z][a-z0-9+.-]*:)/i.test(path) && !/[\x00-\x1f]/.test(path),
      '请指定本地相对链接路径',
    )
    file.linkedFile = { fileSize: data.length, name, relativePath: path, originalPath: path, fullPath: '' }
    file.time = o.modified || Date.now()
  } else file.data = data
  return file
}

const originals = new WeakMap()
const variants = new WeakMap()
const sourceKey = (file, p) =>
  p?.stackMode
    ? 'stack:' + p.stackMode + ':' + sourceComp(p)
    : file && p && assetFormat(file) === 'pdf'
      ? `pdf_${p.pageNumber ?? 1}_${p.crop ?? -1}_${p.width}_${p.height}`
      : sourceComp(p)
export function cacheSource(file, canvas, p) {
  dimensions(canvas?.width, canvas?.height)
  const id = sourceKey(file, p)
  if (id === -1 || id === 0) originals.set(file, canvas)
  else {
    const list = variants.get(file) || new Map()
    list.set(id, canvas)
    const limit = Math.max(1, Math.min(8, Math.floor(16000000 / (canvas.width * canvas.height))))
    while (list.size > limit) list.delete(list.keys().next().value)
    variants.set(file, list)
  }
  return canvas
}
export function cachedSource(file, p) {
  if (p?.type === 'image stack' && !p.stackMode) return
  const id = sourceKey(file, p)
  return file && (id === -1 || id === 0 ? originals.get(file) : variants.get(file)?.get(id))
}
function instanceSource(d, p) {
  const f = assetById(d, p.id)
  return (
    cachedSource(f, p) ||
    (p.stackMode || (sourceComp(p) !== -1 && sourceComp(p) !== 0) ? variantCanvas(f, p) : undefined)
  )
}
function smartInput(d, layer, src, o) {
  const p = layer.placedLayer
  const cached = o.op === 'smartFilter' || o.op === 'filterMask' ? layer.filterInput : null
  check(cached || src, '请先加载智能对象内容')
  const transformed = cached
    ? filterSource(d, cached)
    : projectedPixels(src, p.nonAffineTransform || p.transform, {
        depth: d.depth,
        document: d,
        interpolation: o.interpolation,
        mesh: deformationMesh(p),
      })
  return transformed
}
export function smartFilterInput(d, l, canvas) {
  return smartInput(d, l, canvas || instanceSource(d, l.placedLayer), { op: 'smartFilter' })
}
export function renderSmart(d, layer, src, o) {
  const p = layer.placedLayer
  const transformed = smartInput(d, layer, src, o)
  const image =
    o.op === 'smartFilter' || o.op === 'filterMask'
      ? renderFilterEdit(d, transformed, p.filter, layer)
      : applyLiveFilters(d, transformed, p.filter, layer)
  const { left, top, right, bottom, canvas } = image
  return {
    left,
    top,
    right,
    bottom,
    canvas,
    previewFromCache: false,
    filterInput: p.filter
      ? ((o.op === 'smartFilter' || o.op === 'filterMask') && layer.filterInput) || transformed
      : undefined,
  }
}
export function placeSmart(d, o) {
  const file = material(o)
  const src = cacheSource(file, o.canvas)
  const { width: w, height: h } = src
  const ratio = o.fit === false ? 1 : Math.min(1, d.width / w, d.height / h)
  const width = number(o.width ?? (o.height != null ? (w * o.height) / h : w * ratio), 0.001, 16384)
  const height = number(o.height ?? (width * h) / w, 0.001, 16384)
  const x = number(o.x ?? Math.round((d.width - width) / 2)),
    y = number(o.y ?? Math.round((d.height - height) / 2))
  const q = quadForChange(rectangleQuad(x, y, width, height), o)
  const placedLayer = {
    id: file.id,
    placed: uniqueId(),
    type: 'raster',
    external: !!o.linked,
    width: w,
    height: h,
    resolution: { value: number(o.resolution ?? 72, 1, 32000), units: 'Density' },
    ...placementTransforms(q),
  }
  if (o.warp) placedLayer.warp = editWarp(placedLayer, o.warp)
  if (o.pdfPlacement) {
    Object.assign(placedLayer, o.pdfPlacement)
    cacheSource(file, src, placedLayer)
  }
  const layer = { type: 'smart', placedLayer }
  putAsset(d, file)
  return { ...layer, ...renderSmart(d, layer, src, o) }
}

export function replaceSmart(d, l, all, o, mark) {
  const previous = l.placedLayer
  check(!d.filterStoreProtected || !previous?.filter, '原稿的智能滤镜缓存暂时只支持保留')
  check(previous, '请选择智能对象')
  const related = all.filter((n) => n.placedLayer?.id === previous.id)
  check(!o.scope || ['all', 'instance'].includes(o.scope), '请选择替换当前实例或全部关联实例')
  const split = o.scope === 'instance' && related.length > 1
  const targets = split ? [l] : related
  for (const n of targets) check(!n.locked && !n.protected?.composite, '关联图层「' + n.name + '」已锁定')
  const old = assetById(d, previous.id)
  check(!old?.assetLockedState, '此素材由资源库锁定')
  const file = material(o, split ? uniqueId() : previous.id)
  const src = cacheSource(file, o.canvas)
  for (const n of targets) {
    const current = n.placedLayer
    const p = { ...current, id: file.id, external: !!o.linked }
    if (split) mark(n, 'smartId')
    if (!!current.external !== !!p.external) mark(n, 'smartExternal')
    if (current.type === 'image stack') {
      check(current.stackMode, '此堆栈的渲染参数无法识别，不能替换其内容')
      if (o.removeStack) {
        delete p.stackMode
        delete p.imported
        mark(n, 'smartStack')
      } else
        check(
          !p.external && ['psd', 'psb'].includes(assetFormat(file)),
          '请使用嵌入的分层 PSD 或 PSB，或先将堆栈模式改为无',
        )
    }
    const format = o.pdfPlacement || {
      type: p.stackMode ? 'image stack' : 'raster',
      pageNumber: 1,
      totalPages: 1,
      crop: undefined,
    }
    const pageChange =
      (current.pageNumber || 1) !== format.pageNumber ||
      (current.totalPages || 1) !== format.totalPages ||
      current.crop !== format.crop
    const changed =
      current.width !== src.width || current.height !== src.height || current.type !== format.type
    if (changed || pageChange || (o.resolution && o.resolution !== current.resolution?.value)) {
      if (current.width !== src.width || current.height !== src.height) {
        p.warp = scaledWarp(current, src.width, src.height)
        mark(n, 'smartWarp')
      }
      Object.assign(p, {
        ...format,
        width: src.width,
        height: src.height,
        resolution: {
          units: 'Density',
          value: number(o.resolution ?? current.resolution?.value ?? 72, 1, 32000),
        },
      })
      mark(n, 'smartSize')
    }
    if (o.pdfPlacement) cacheSource(file, src, p)
    n.placedLayer = p
    const variant = refreshVariant(file, n, p, src, mark)
    Object.assign(n, renderSmart(d, n, p.stackMode ? variantCanvas(file, p) : variant, o))
    mark(n, 'pixels')
    if (n.source != null) d.recompose = true
  }
  putAsset(d, file)
}
// Missing links can still be transformed via the current stored preview.
// The native smart object remains linked and Photoshop can refresh it.
function transformCache(d, l, source, p, o) {
  check(l.canvas, '缺少智能对象缓存，请先重新链接素材')
  const a = inverseMatrix(homography(source.nonAffineTransform || source.transform)),
    b = homography(p.nonAffineTransform || p.transform)
  const q = rectangleQuad(l.left, l.top, l.canvas.width, l.canvas.height)
  const next = [0, 2, 4, 6].flatMap((i) => project(b, ...project(a, q[i], q[i + 1])))
  return {
    ...projectedPixels(l.canvas, next, { depth: d.depth, document: d, interpolation: o.interpolation }),
    previewFromCache: true,
  }
}
export function refreshMovedFilters(d, l, mark) {
  const filter = l.placedLayer?.filter,
    mask = l.filterPixels
  if (!filter?.enabled || filter.maskLinked || !filter.maskEnabled || !mask || !l.filterInput) return
  const background = filter.maskExtendWithWhite === false ? 0 : maxSample(mask.depth)
  if (maskSamples(mask).every((v) => v === background)) return
  try {
    Object.assign(l, renderFilterEdit(d, filterSource(d, l.filterInput), filter, l))
    mark(l, 'pixels')
  } catch (error) {
    if (!error.useCache) throw error
    l.previewFromCache = true
  }
}
export function transformSmart(d, l, o, mark) {
  check(!l.protected?.position && l.placedLayer, '请选择未锁定位置的智能对象')
  const old = l.placedLayer
  const next = quadForChange(old.nonAffineTransform || old.transform, o)
  const p = { ...old, ...placementTransforms(next) }
  transformFilterMask(l, old.nonAffineTransform || old.transform, next, o.interpolation)
  if (o.warp) {
    p.warp = editWarp(p, o.warp)
    mark(l, 'smartWarp')
  }
  const source = o.canvas || instanceSource(d, p)
  let image
  if (source) {
    try {
      image = renderSmart(d, { ...l, placedLayer: p }, source, o)
    } catch (error) {
      if (!error.useCache || o.warp) throw error
    }
  }
  if (!image) {
    check(!o.warp, '变形需要原始图像，请先重新链接')
    if (l.filterInput && p.filter) {
      const before = filterSource(d, l.filterInput)
      const projected = transformCache(d, before, old, p, o)
      try {
        const out = applyLiveFilters(d, projected, p.filter, l)
        image = { ...out, filterInput: projected, previewFromCache: true }
      } catch (error) {
        if (!error.useCache) throw error
        image = { ...transformCache(d, l, old, p, o), filterInput: projected }
      }
    } else image = transformCache(d, l, old, p, o)
  }
  Object.assign(l, image, { placedLayer: p })
  mark(l, 'smartTransform', 'pixels')
}
export function editSmartFilter(d, l, o, mark, sourceFilter) {
  const p = l.placedLayer
  check(p, '请先转换为智能对象')
  check(!d.filterStoreProtected, '原稿的智能滤镜缓存暂时只支持保留')
  const mask = o.op === 'filterMask'
  const source = o.canvas || instanceSource(d, p)
  const old = o.action === 'update' ? p.filter?.list[o.index] : null
  if (!mask && liquidRequest(o, old)) {
    const input = smartFilterInput(d, l, source)
    o = liquidCommand(d, l, o, distortionBox(d, input), old, input)
    if (!l.filterInput) l.filterInput = input
  }
  const filter = mask ? p.filter : editLiveFilter(p.filter, o, sourceFilter)
  check(source || l.filterInput, '请先载入智能对象原始内容')
  if (mask) l.filterPixels = changeFilterMask(d, l, o)
  else if (!p.filter && filter)
    l.filterPixels = o.selection
      ? changeFilterMask(
          d,
          { ...l, placedLayer: { ...p, filter } },
          { action: 'selection', selection: o.selection },
        )
      : blankFilterMask(d)
  if (!filter) {
    delete l.filterPixels
    delete l.filterRecord
  }
  l.placedLayer = { ...p, filter }
  const updated = renderSmart(d, l, source, o)
  mark(l, 'smartFilter')
  const output = l.filterRecord?.output
  if (
    output &&
    storedFilterOutput(updated.canvas) === output.canvas &&
    updated.left === output.left &&
    updated.top === output.top &&
    l.source === output.source &&
    d.filterStore?.byId.get(p.placed)?.input === l.filterRecord.input
  ) {
    // Returning to the imported state also restores its compressed channels.
    l.fields = l.fields.filter((k) => k !== 'pixels')
  } else if (updated.canvas !== l.canvas || updated.left !== l.left || updated.top !== l.top)
    mark(l, 'pixels')
  Object.assign(l, updated)
}
