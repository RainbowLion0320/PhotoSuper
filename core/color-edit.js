import { check } from './surface.js'
import { sourceProfile, selectedProfile, renderingOptions, transformCanvas } from './color-view.js'
import { colorTransform } from './color-engine.js'
import { sameProfile, profileOf, checkWorkingProfile } from './color-profile.js'
import { saveColorProfile } from './color-record.js'
import { filterSource } from './filter-resources.js'
import { renderDocument, renderPrecise } from './compositor.js'
import { pixelsToCanvas } from './field-pixels.js'
import { straightData } from './precision.js'

function markProfile(doc, profile) {
  delete doc.workingProfile
  doc.profile = profile
  doc.untagged = !profile
  doc.profileIssue = undefined
  doc.profileChanged = true
  doc.dirty = true
}
function workingMode(mode) {
  return mode === 'Indexed' ? 'RGB' : mode === 'Duotone' ? 'Grayscale' : mode
}
// Re-decode C/M/Y/K from the current document, including unsaved paint.
// Imported files can omit lyid. Keep the editor's selection and IDs stable.
function reread(doc, bytes, host, workingProfile) {
  const next = host.openDocument(bytes, { workingProfile })
  check(!next.profileIssue && next.compatibility.editable, '无法按新配置文件重新读取原始色版')
  const layers = host.flatten(next.layers),
    old = host.flatten(doc.layers)
  check(layers.length === old.length, '重新读取印刷色版后图层数量变化')
  for (const [index, layer] of layers.entries()) {
    const before = old[index]
    check(layer.type === before.type && layer.name === before.name, '重新读取印刷色版后图层发生变化')
    if (layer.id !== before.id) {
      layer.id = before.id
      layer.nativeId = false
    }
  }
  next.nextId = Math.max(next.nextId, doc.nextId)
  next.reservedIds = new Set([...(next.reservedIds || []), ...layers.map((l) => l.id)])
  next.selection = doc.selection
  next.previousSelection = doc.previousSelection
  if (doc.conversion) next.conversion = doc.conversion
  if (doc.inputOriginal || (doc.original && doc.original !== bytes))
    next.inputOriginal = doc.inputOriginal ?? doc.original
  for (const key of ['pdf', 'tiff', 'eps', 'packageImport']) if (doc[key]) next[key] = doc[key]
  return next
}
function working(doc, profile, host) {
  checkWorkingProfile(doc, profile)
  if (sameProfile(doc.workingProfile, profile)) return host.snapshot(doc)
  return reread(doc, host.saveDocument(doc), host, profile)
}
function assigned(doc, profile, host) {
  check(!profile || profile.mode === workingMode(doc.mode), '指定配置文件不能改变文档颜色模式')
  check(!profile || profile.canInput, '所选配置文件不能读取该模式的色值')
  // CMYK canvases show decoded RGB. To reinterpret the *same* ink values
  // under another profile, start from the complete current set of plates.
  if (doc.mode === 'CMYK' && (doc.workingProfile || !sameProfile(profile, doc.profile))) {
    const tagged = { ...doc }
    markProfile(tagged, profile)
    const next = reread(doc, saveColorProfile(tagged, host.saveDocument(doc)), host)
    markProfile(next, profile)
    return next
  }
  const next = host.snapshot(doc)
  markProfile(next, profile)
  return next
}

// Convert only leaf RGB color objects. Transformation matrices, vectors,
// selection coverage, blend parameters, style distances and opaque data
// (such as an embedded smart object or liquid mesh) keep their old values.
function descriptorMapper(from, to, options) {
  if (from.mode !== 'RGB' || to.mode !== 'RGB') return (v) => v
  const link = colorTransform(from, to, { ...options, bytes: 2 })
  const color = []
  function map(value, level = 0) {
    if (
      !value ||
      typeof value !== 'object' ||
      ArrayBuffer.isView(value) ||
      value instanceof ArrayBuffer ||
      level > 32
    )
      return value
    if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) return value
    const fixed = ['r', 'g', 'b'],
      float = ['fr', 'fg', 'fb']
    const keys = fixed.every((k) => Number.isFinite(value[k]))
      ? fixed
      : float.every((k) => Number.isFinite(value[k]))
        ? float
        : null
    if (keys) {
      const sourceMax = keys === fixed ? 255 : 1
      const ua = keys.map((k) => Math.max(0, Math.min(65535, Math.round((value[k] * 65535) / sourceMax))))
      link.pixel(ua[0], ua[1], ua[2], 0, color)
      const result = { ...value }
      for (let i = 0; i < 3; i++)
        result[keys[i]] = keys === fixed ? Math.round(color[i] / 257) : color[i] / 65535
      return keys.every((k) => value[k] === result[k]) ? value : result
    }
    let next = value
    for (const key of Object.keys(value)) {
      const a = value[key]
      if (typeof a !== 'object' || !a) continue
      const b = map(a, level + 1)
      if (a !== b) {
        if (next === value) next = Array.isArray(value) ? value.slice() : { ...value }
        next[key] = b
      }
    }
    return next
  }
  return map
}

function layered(doc, target, options, host) {
  const source = sourceProfile(doc)
  check(['RGB', 'Grayscale'].includes(doc.mode) && target.mode === doc.mode, '跨颜色模式转换请先选择合并副本')
  check(!doc.profileIssue, '原 ICC 无法解读，请先明确指定正确的源配置文件')
  if (sameProfile(source, target)) return assigned(doc, target, host)
  const convert = descriptorMapper(source, target, options)
  const next = host.snapshot(doc)
  const transfer = (canvas) => transformCanvas(canvas, doc.depth, source, target, options)
  for (const l of host.flatten(next.layers)) {
    check(!l.textProtected, '此稿的文字记录无法安全转换，请使用合并副本')
    if (l.canvas) {
      l.canvas = transfer(l.canvas)
      l.resampled = true
      delete l.prePaint
      delete l.sampleMap
      host.mark(l, l.type === 'text' ? 'text' : 'pixels')
    }
    for (const field of ['text', 'vectorFill', 'vectorStroke', 'effects', 'adjustment']) {
      if (!l[field]) continue
      const value = convert(l[field])
      if (value === l[field]) continue
      l[field] = value
      host.mark(l, field)
    }
    if (l.placedLayer?.filter) {
      check(
        !l.placedLayer.filter.protected && !doc.filterStoreProtected,
        '原始滤镜数据受保护，请使用合并副本',
      )
      if (l.filterInput) {
        const input = filterSource(doc, l.filterInput)
        const canvas = transfer(input.canvas)
        l.filterInput = { ...input, canvas, raw: straightData(canvas) }
      }
      const old = l.placedLayer.filter
      const list = old.list.map((item) => {
        const foregroundColor = convert(item.foregroundColor),
          backgroundColor = convert(item.backgroundColor)
        if (foregroundColor === item.foregroundColor && backgroundColor === item.backgroundColor) return item
        return { ...item, original: item.original ?? item, foregroundColor, backgroundColor }
      })
      if (list.some((item, i) => item !== old.list[i])) {
        l.placedLayer = { ...l.placedLayer, filter: { ...old, list } }
        host.mark(l, 'smartFilter')
      }
    }
  }
  next.recompose = true
  next.layersChanged = true
  markProfile(next, target)
  return next
}
function merged(doc, target, options, host) {
  check(['RGB', 'Grayscale', 'CMYK'].includes(target.mode), '合并转换的目标需为 RGB、灰度或 CMYK')
  check(!(target.mode === 'CMYK' && doc.depth === 32), '32 位图像不能直接转换为 CMYK')
  const depth = Math.max(8, doc.depth)
  const dst = target.mode === 'CMYK' ? profileOf('srgb') : target
  const out = host.createDocument(doc.width, doc.height, null, {
    depth,
    mode: target.mode,
    psb: doc.psb,
    resolution: doc.resolution || 72,
  })
  const original = depth > 8 ? pixelsToCanvas(renderPrecise(doc)) : renderDocument(doc)
  out.layers[0].canvas = transformCanvas(original, depth, sourceProfile(doc), dst, options)
  out.layers[0].name = '合并图像'
  out.guides = doc.guides || []
  out.guidesChanged = !!out.guides.length
  out.selection = doc.selection
  if (target.mode === 'CMYK') {
    out.inkOutput = { intent: options.intent, black: options.black }
    out.compatibility.warnings = []
  }
  markProfile(out, target)
  return out
}
export function profileChange(doc, o, host) {
  check(!doc.profileProtected, '原稿有重复的配置文件记录')
  const options = renderingOptions(o)
  if (o.action !== 'convert') check(!o.flatten, '仅转换配置文件支持合并')
  if (o.action === 'discard' || o.action === 'resetWorking') {
    check(!o.profile && !o.profileData && !o.profileFile, '移除配置时无需指定配置文件')
    return o.action === 'discard' ? assigned(doc, null, host) : working(doc, undefined, host)
  }
  const profile = selectedProfile(o)
  if (o.action === 'working') return working(doc, profile, host)
  if (o.action === 'assign') return assigned(doc, profile, host)
  check(o.action === 'convert', '未知的颜色配置操作')
  check(profile.canOutput && profile.canInput, '所选配置只能预览，不能用于转换输出')
  return o.flatten ? merged(doc, profile, options, host) : layered(doc, profile, options, host)
}
