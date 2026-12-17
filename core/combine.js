import { photoSources, photoDocument, photoCamera, recodePhoto, mergedPhoto } from './photo-sources.js'
import { mergeRadiance } from './hdr-merge.js'
import { stackLabels, stackSettings } from './stack-statistics.js'
import { stackedFile, stackStorage } from './stack-object.js'
import { applyOperation, renderDocument, saveDocument, imageDocument } from './document.js'
import { check } from './surface.js'
import { sampleType, maxSample } from './channel-bytes.js'
import { sceneProfile, profileOf } from './color-profile.js'

export const photoMethods = {
  layers: '将文件载入堆栈',
  panorama: 'Photomerge 全景图',
  focus: '景深合成',
  exposure: '曝光融合',
  statistics: '统计',
  hdr: '合并到 HDR Pro',
}
export const toneMethods = {
  local: '本地适应',
  compress: '高光压缩',
  equalize: '直方图均衡',
  exposure: '曝光度与灰度系数',
}
export function photoTitle(method) {
  return photoMethods[method] || '合并照片'
}

function fillBorder(doc, session) {
  const { width, height } = doc
  const data = renderDocument(doc).getContext('2d').getImageData(0, 0, width, height).data
  const mask = new Uint8Array(width * height)
  let count = 0
  for (let i = 0; i < mask.length; i++)
    if (data[4 * i + 3] < 255) {
      mask[i] = 255
      count++
    }
  session.filled = count
  if (!count) return
  const id = applyOperation(doc, {
    op: 'repair',
    action: 'fill',
    output: 'new',
    sample: 'all',
    selection: { x: 0, y: 0, width, height, mask },
    id: doc.layers.at(-1).id,
    name: '内容识别填充 · 边缘',
    seed: 7,
  })
  // Put the patch below the original composite, including antialiased edges.
  const patch = doc.layers.pop()
  check(patch.id === id, '填充图层位置异常')
  doc.layers.unshift(patch)
  return id
}
function smartStack(doc, settings, session) {
  const { width, height, profile, depth, resolution, psb } = doc
  const next = photoDocument(width, height, depth, profile, resolution, psb)
  const name = settings ? '统计 · ' + stackLabels[settings.mode] : '照片堆栈'
  const native = settings && stackStorage(settings, settings) === 'photoshop'
  const product =
    settings && !native
      ? stackedFile(doc, settings, session)
      : { data: saveDocument(doc), canvas: mergedPhoto(doc), psb }
  const id = applyOperation(next, {
    op: 'placeSmart',
    data: product.data,
    canvas: product.canvas,
    resolution,
    filename: name + (product.psb ? '.psb' : '.psd'),
    name,
    x: 0,
    y: 0,
    fit: false,
  })
  if (native) applyOperation(next, { op: 'stackMode', id, ...settings }, session)
  return { doc: next, id }
}
function hdrResult(doc, rows, options, session) {
  const item = rows.map((row) => ({
    camera: photoCamera(row),
    ev: row.ev,
    linear: row.doc.depth === 32,
    sensor: row.sensor,
  }))
  const settings = options.hdr || {}
  const result = mergeRadiance(doc, item, settings)
  session.hdr = result.hdr
  const depth = options.depth ?? 32
  check([8, 16, 32].includes(depth), 'HDR 输出位深无效')
  const { width, height, resolution, profile, psb } = doc
  // A tone-mapped result uses the chosen output TRC. The 32-bit radiance
  // layer, including the optional embedded PSB, carries linear samples.
  const target = sceneProfile(profileOf(options.profile ?? 'srgb'), depth)
  if (options.keepSources === false) doc = photoDocument(width, height, depth, target, resolution, psb)
  else {
    for (const l of doc.layers) {
      l.hidden = true
      l.canvas = recodePhoto(l.canvas, doc.depth, depth, target)
    }
    doc.depth = depth
    doc.profile = target
  }
  if (depth < 32 && settings.keepRadiance) {
    const inner = imageDocument(result.canvas, '线性光 · 32 位')
    Object.assign(inner, {
      profile: sceneProfile(profile, 32),
      profileChanged: true,
      resolution,
      depth: 32,
      psb: true,
    })
    const id = applyOperation(doc, {
      op: 'placeSmart',
      data: saveDocument(inner),
      canvas: recodePhoto(result.canvas, 32, depth, target),
      resolution,
      filename: 'HDR.psb',
      name: '原始辐射图 · 32 位',
      fit: false,
      x: 0,
      y: 0,
    })
    applyOperation(doc, { op: 'set', id, visible: false })
  }
  const canvas = recodePhoto(result.canvas, 32, depth, target, { toning: 'local', ...options.tone })
  const id = applyOperation(doc, {
    op: 'image',
    name: depth === 32 ? 'HDR · 线性光' : 'HDR · ' + toneMethods[options.tone?.toning ?? 'local'],
    canvas,
    x: 0,
    y: 0,
  })
  if (settings.ghostChannel && result.ghost) {
    const max = maxSample(depth)
    const samples = sampleType(depth).from(result.ghost, (x) =>
      depth === 32 ? x / 255 : Math.round((max * x) / 255),
    )
    applyOperation(doc, { op: 'channel', action: 'add', name: '去重影区域', paintArea: () => samples })
  }
  return { doc, id, ghost: result.ghost }
}
// Always start from independent trees. The caller can discard the whole
// result (including a cancelled worker preview) without changing any tab.
export function combineDocuments(rows, options = {}) {
  check(Array.isArray(rows) && rows.length >= 2 && rows.length <= 64, '请选择 2 到 64 张照片')
  const method = options.method ?? 'layers'
  check(Object.hasOwn(photoMethods, method), '未知照片合并方式')
  const mix = ['panorama', 'exposure', 'focus'].includes(method)
  const align = options.align ?? mix
  check(mix || options.blend == null, '请先选择全景、景深或曝光融合')
  check(!options.alignment || align, '请先启用自动对齐')
  check(!options.blending || (mix && options.blend !== false), '请先启用图层混合')
  check(!options.fillEdges || mix, '边缘填充用于全景、景深和曝光融合')
  check(!options.asObject || method === 'layers', '将全部图层转为智能对象仅用于载入堆栈')
  check(!options.stack || method === 'statistics', '请选择统计堆栈')
  check(
    method === 'hdr' ||
      (!options.hdr && !options.tone && options.keepSources == null && !rows.some((r) => r.ev != null)),
    '曝光档差和色调选项用于 HDR',
  )
  if (method === 'hdr') {
    check(!options.tone || [8, 16].includes(options.depth), '色调映射需要选择 8 位或 16 位输出')
    check(!options.hdr?.ghostChannel || options.hdr?.deghost, '请先启用去除重影')
    check(!options.hdr?.keepRadiance || [8, 16].includes(options.depth), '32 位结果已经包含原始辐射图')
    check(!options.hdr?.curves || options.hdr?.response === 'curve', '请选择自定义响应曲线')
  }
  const { doc, sources } = photoSources(rows, options)
  const ids = sources.map((s) => s.id)
  const session = { method, sources }
  let id = ids.at(-1)
  if (align) {
    const settings = { extent: method === 'panorama' ? 'bounds' : 'keep', ...options.alignment }
    applyOperation(doc, { ...settings, op: 'autoAlign', ids }, session)
  }
  if (mix && options.blend !== false)
    id = applyOperation(doc, { ...options.blending, op: 'autoBlend', ids, method }, session)
  if (options.fillEdges) id = fillBorder(doc, session) ?? id
  if (method === 'statistics' || options.asObject) {
    const settings =
      method === 'statistics' ? { ...stackSettings(options.stack), storage: options.stack?.storage } : null
    check(settings?.mode !== 'none', '请为统计堆栈选择一种模式')
    return { ...smartStack(doc, settings, session), session }
  }
  if (method === 'hdr') return { ...hdrResult(doc, rows, options, session), session }
  return { doc, id, session }
}
