// Independent of the host's success flags. Check what the host actually
// wrote in both directions. Never add file text or images to the JSON report.
import { userMask } from './user-mask.js'
import { mapRamp } from './gradient-map.js'
import { readSettings } from './adjustment-edit.js'
import { stackRecipe } from './stack-resource.js'
import { fileInfo } from './file-info.js'
import { analysisSummary } from './analysis-record.js'
import { flatten, openDocument } from './document.js'
import { rawSourceAt } from './raw-record.js'
import { extractAsset } from './linked-data.js'
import { resources } from './resources.js'
import { scanPSD } from './preserve.js'
import { layerBytes } from './pixel-preservation.js'
import { photoshopWord } from './precision-word.js'
import { readPlane } from './channel-bytes.js'
import { originalPlane } from './channels.js'
import { describeFrames } from './frames.js'

const equal = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => v === b[i])
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const box = (l, r, id) => (id === -2 ? l.mask : id === -3 ? l.realMask : r)
const record = (doc, id) =>
  resources(doc.original, scanPSD(doc.original)).find((r) => r.standard && r.id === id)?.payload

// Photoshop trims constant mask edges, and can move a pixel mask to -3
// when it writes a vector-mask preview in -2. Rebuild the union in native
// sample precision, including off-canvas pixels. Never compare thumbnails.
function maskPlanes(a, b, first, second, src, dst, depth, dx) {
  if (!src || !dst || !second || src.defaultColor !== dst.defaultColor) return
  const left = Math.min(src.left + dx, dst.left), top = Math.min(src.top, dst.top)
  const w = Math.max(src.right + dx, dst.right) - left
  const h = Math.max(src.bottom, dst.bottom) - top
  if (!(w > 0 && h > 0 && w * h <= 4194304)) return
  const unpack = (doc, ch, rect, shift) => {
    const width = rect.right - rect.left, height = rect.bottom - rect.top
    const Type = depth === 8 ? Uint8Array : depth === 16 ? Uint16Array : Float32Array
    const out = new Type(w * h)
    out.fill((rect.defaultColor || 0) * (depth === 8 ? 1 : depth === 16 ? 257 : 1 / 255))
    if (!width || !height) return ch.length === 2 ? out : null
    if (width < 0 || height < 0 || ch.length <= 2) return null
    const plane = readPlane(layerBytes(doc.original, ch, width, height, depth, doc.psb), depth, width, height)
    for (let y = 0; y < height; y++)
      out.set(plane.subarray(y * width, (y + 1) * width), (y + rect.top - top) * w + rect.left + shift - left)
    return out
  }
  const p = unpack(a, first, src, dx), q = unpack(b, second, dst, 0)
  if (p && q) return { p, q, w, h }
}

function comparePlanes(a, b, row) {
  const x = scanPSD(a.original),
    y = scanPSD(b.original)
  const before = flatten(a.layers),
    after = flatten(b.layers)
  const out = (row.channels = { verified: 0, changed: 0, skipped: 0, samples: 0, affected: 0, peak: 0 })
  if (x.depth !== y.depth || x.mode !== y.mode) {
    row.unchecked.push('channels')
    return
  }
  const difference = (p, q, w, h, label, native = false) => {
    const n = w * h
    out.samples += n
    out.verified++
    if (equal(p, q)) return
    const left = native ? p : readPlane(p, x.depth, w, h),
      right = native ? q : readPlane(q, y.depth, w, h)
    let changed = 0,
      peak = 0
    // This is a separate, visible precision change only if the complete
    // channel is exactly the host's 16-bit conversion. A ±1 tolerance
    // would conceal genuine edits to stable words and partial conversions.
    let aligned = x.depth === 16 && left.length === n && right.length === n
    for (let i = 0; i < n; i++) {
      if (aligned && photoshopWord(left[i]) !== right[i]) aligned = false
      if (left[i] === right[i]) continue
      changed++
      const delta = Math.abs(right[i] - left[i])
      peak = Math.max(peak, Number.isFinite(delta) ? delta : Number.MAX_VALUE)
    }
    if (changed) {
      out.peak = Math.max(peak, out.peak)
      out.changed++
      out.affected += changed
      if (aligned) {
        const result = (row.rounding16 ??= { planes: 0, samples: 0, peak: 0, details: [] })
        result.planes++
        result.samples += changed
        result.peak = Math.max(result.peak, peak)
        if (result.details.length < 12) result.details.push({ label, changed })
        return
      }
      if (out.changed - (row.rounding16?.planes || 0) <= 12)
        row.issues.push(label + ' · ' + changed + ' 个样本改变，最大差 ' + Number(peak.toPrecision(5)))
    }
  }
  const byId = new Map(after.filter((l) => l.nativeId).map((l) => [l.id, l]))
  for (const [i, l] of before.entries()) {
    const ref = byId.get(l.id)
    const name = l.name === 'Probe' ? 'PS-Verified' : l.name
    const m = ref?.name === name ? ref : after[i]
    const src = x.records[l.source],
      dst = y.records[m?.source]
    if (!src || !dst || m.name !== name) continue
    // Type raster caches and smart object caches can legitimately change.
    // The fixture edits never paint ordinary layers or their user masks.
    for (const data of src.channels) {
      if (data.id >= -1 && (data.length <= 2 || l.type !== 'pixel')) continue
      const pixelMask = data.id === (l.mask?.fromVectorData ? -3 : -2)
      const channel = pixelMask ? (m.mask?.fromVectorData ? -3 : -2) : data.id
      const c = dst.channels.find((v) => v.id === channel)
      const original = box(l, src, data.id),
        saved = box(m, dst, channel)
      // Run.jsx translates the designated placed layer three pixels.
      const linked =
        pixelMask && name === 'SmartTarget' && l.placedLayer && !original?.positionRelativeToLayer
      const dx = linked ? 3 : 0
      const label = '图层 ' + (i + 1) + ' 通道 ' + data.id
      if (data.id < -1 && original && saved && original.defaultColor !== saved.defaultColor)
        row.issues.push(label + ' · 蒙版边界外的默认颜色已改变')
      if (data.id < -1 && data.length <= 2 && c?.length <= 2 &&
          original && saved && original.defaultColor === saved.defaultColor) continue
      if (pixelMask && original && saved && c && (channel !== data.id ||
          original.left + dx !== saved.left || original.right + dx !== saved.right ||
          original.top !== saved.top || original.bottom !== saved.bottom)) {
        const aligned = maskPlanes(a, b, data, c, original, saved, x.depth, dx)
        if (aligned) {
          difference(aligned.p, aligned.q, aligned.w, aligned.h, label, true)
          out.remappedMasks = (out.remappedMasks || 0) + 1
          continue
        }
      }
      if (
        !original ||
        !saved ||
        !c ||
        c.length <= 2 ||
        ['top', 'bottom', 'left', 'right'].some(
          (k) => original[k] + (k === 'left' || k === 'right' ? dx : 0) !== saved[k],
        )
      ) {
        out.skipped++
        row.issues.push(label + ' · 范围或通道结构变更')
        continue
      }
      const w = original.right - original.left,
        h = original.bottom - original.top
      if (w <= 0 || h <= 0) continue
      const p = layerBytes(a.original, data, w, h, x.depth, x.psb)
      const q = layerBytes(b.original, c, w, h, y.depth, y.psb)
      difference(p, q, w, h, label)
    }
  }
  if (
    a.plates?.length &&
    a.plates.length === b.plates?.length &&
    x.width === y.width &&
    x.height === y.height
  ) {
    for (let i = 0; i < a.plates.length; i++) {
      const p = originalPlane(a.original, x, x.channels - a.plates.length + i)
      const q = originalPlane(b.original, y, y.channels - b.plates.length + i)
      difference(p, q, x.width, x.height, '附加通道 ' + (i + 1), true)
    }
  }
}
function control(doc, name) {
  const target = () => flatten(doc.layers).find((l) => l.name === 'SmartTarget')
  const all = flatten(doc.layers)
  const adjustment = (key) => all.find((l) => l.name === key).adjustment
  const exposure = () => all.find((l) => l.name === 'ReturnExposure')?.adjustment?.exposure ?? null
  // An absent pencil channel is the identity table. Compare the complete
  // transfer function even if the host has elided a linear map.
  const pencilMap = (a, i) => a.values[i]?.length ? Array.from(a.values[i]) : Array.from({ length: 256 }, (_, j) => j)
  switch (name) {
    case 'frames.psd': {
      const animation = describeFrames(doc)
      if (!animation) throw Error('Missing animation')
      return {
        帧顺序与时长: animation.frames.map((f) => [f.id, Math.round(f.delay * 100), f.dispose]),
        播放设置: [animation.active, animation.repeats, animation.sequences],
      }
    }
    case 'dissolve-field.psd': {
      const fields = all.filter((l) => /^Field [0-9]+$/.test(l.name))
      return {
        混合模式: fields.map((l) => l.blendMode),
        图层不透明度: fields.map((l) => Math.round(255 * l.opacity)),
      }
    }
    case 'noise-gradient.psd':
    case 'noise-gradient-16.psd': {
      const fills = all.filter((l) => /^Noise [0-9]+$/.test(l.name)).map((l) => l.vectorFill)
      return {
        随机种子: fills.map((f) => f.randomSeed),
        杂色参数: fills.map((f) => [
          f.type,
          f.roughness,
          f.colorModel,
          !!f.addTransparency,
          !!f.restrictColors,
          f.min,
          f.max,
          !!f.dither,
        ]),
      }
    }
    case 'panorama.psd':
    case 'focus-stack.psd':
    case 'hdr-merge.psd': {
      const frames = all.filter((l) => l.placedLayer)
      const result = { 原片数量: frames.length }
      if (name === 'hdr-merge.psd') {
        result.返回稿曝光值 = exposure()
        result.去重影通道 = doc.plates?.map((p) => p.name) ?? []
      } else {
        result.融合蒙版 = frames.map((l) => [
          l.name,
          !!userMask(l),
          Math.round(255 * (userMask(l)?.userMaskDensity ?? 1)),
        ])
        result.校色曲线 = all.filter((l) => l.adjustment?.type === 'curves')
          .map(({ adjustment: a }) => a.values ? [0, 1, 2, 3].map((i) => pencilMap(a, i)) : a.channels)
      }
      for (const [i, l] of frames.entries()) result['嵌入原片 ' + (i + 1)] = extractAsset(doc, l).data
      return result
    }
    case 'stack-stats.psd': {
      const bytes = extractAsset(
        doc,
        all.find((l) => l.name === 'Observations'),
      ).data
      const recipe = stackRecipe(bytes)
      return { 堆栈内容: bytes, 统计模式: recipe.settings.mode, 参与图层: recipe.visible }
    }
    case 'exr-parts.psd':
      return {
        'EXR 原始字节': doc.lightSource.bytes,
        'EXR 分部与通道': doc.lightSource.settings,
        返回稿曝光值: exposure(),
      }
    case 'lookup-grid.psd':
    case 'lookup-link.psd': {
      const a = adjustment('LookupTarget')
      const check = { 'ICC 配置文件': a.profile, 查找表类型与仿色: [a.lookupType, !!a.dither] }
      if (name === 'lookup-grid.psd') {
        check['CUBE 源文件'] = a.lut3DFileData
        check.通道顺序 = [a.dataOrder ?? 'rgb', a.tableOrder ?? 'bgr']
      }
      return check
    }
    case 'hue-ranges.psd':
      return {
        色相范围与调整量: readSettings(adjustment('HueTarget'), doc.mode),
        可选颜色九组墨量: readSettings(adjustment('SelectiveTarget'), doc.mode),
      }
    case 'map-stops.psd': {
      const g = mapRamp(adjustment('GradientTarget'))
      return {
        颜色标记: g.stops,
        透明度标记: g.opacityStops,
        渐变选项: [g.reverse, g.dither, g.method, g.smoothness],
      }
    }
    case 'pencil.psb': {
      const a = flatten(doc.layers).find((l) => l.name === 'PencilTarget').adjustment
      if (!a?.values) throw Error('Pencil mapping missing')
      return Object.fromEntries(
        ['RGB', '红', '绿', '蓝'].map((key, i) => [
          '手绘曲线 · ' + key,
          pencilMap(a, i),
        ]),
      )
    }
    case 'multi-style.psd': {
      const fx = flatten(doc.layers).find((l) => l.name === 'StyleTarget').effects
      // Round only floating-point noise around an integral RGB value.
      const component = (v) => Math.abs(v - Math.round(v)) < 1e-5 ? Math.round(v) : v
      const style = (e) => [
        e.enabled !== false,
        e.blendMode,
        Math.round(e.opacity * 100),
        e.size?.value,
        e.distance?.value,
        e.position,
        component(e.color?.r),
        component(e.color?.g),
        component(e.color?.b),
      ]
      return { 投影参数和顺序: fx.dropShadow.map(style), 描边参数和顺序: fx.stroke.map(style) }
    }
    case 'region-16.psb':
    case 'region-alpha.psd': {
      const layer = flatten(doc.layers).find((l) => l.placedLayer)
      const bytes = extractAsset(doc, layer).data
      const child = openDocument(bytes)
      return {
        嵌入区域内容: bytes,
        内部图层: flatten(child.layers).map((l) => l.name),
        区域尺寸与位深: [child.width, child.height, child.depth],
      }
    }
    case 'analysis.psd': {
      const v = analysisSummary(doc, true)
      return {
        '注释正文、位置与作者': v.notes.map(({ x, y, text, author }) => [x, y, text, author]),
        计数组与坐标: v.groups.map(({ name, points }) => [name, points]),
        取样点: v.samplers,
        自定义测量日志: [v.scale, v.ruler, doc.measureLog],
      }
    }
    case 'metadata.psd': {
      const info = fileInfo(doc)
      const keys = ['title', 'description', 'keywords', 'rating', 'authors', 'rights']
      return {
        ...Object.fromEntries(keys.map((k) => ['文件信息 ' + k, info.fields[k]])),
        本地化标题: info.localized.title?.['zh-CN'],
      }
    }
    case 'placed-pdf.psd': {
      const layer = target(),
        p = layer.placedLayer
      return {
        'PDF 页码与边界': [p.pageNumber, p.totalPages, p.crop],
        'PDF 源文件': extractAsset(doc, layer).data,
      }
    }
    case 'camera-original.psd': {
      const raw = rawSourceAt(doc, target().id)
      return { '相机 RAW 原始字节': raw.bytes, 显影配方: raw.settings, '显影后的 PSB 状态': raw.modified }
    }
    case 'origin.psd':
      return { 原生测量比例: record(doc, 1074) }
    default:
      return {}
  }
}
export function verifyContent(a, b, row) {
  const { file, issues, unchecked } = row
  row.checks = []
  try {
    const expected = control(a, file),
      actual = control(b, file)
    for (const [key, value] of Object.entries(expected)) {
      if (value === undefined) {
        unchecked.push(key)
        continue
      }
      const matches = value instanceof Uint8Array ? equal(value, actual[key]) : same(value, actual[key])
      if (matches) row.checks.push(key)
      else issues.push(key + ' · 内容改变或丢失')
    }
  } catch (e) {
    issues.push('内嵌内容无法完整读回')
  }
  try {
    comparePlanes(a, b, row)
  } catch (e) {
    unchecked.push('channels')
  }
}
export function scaleProbe(saved, reply) {
  const p = record(saved, 1074)
  const info = { present: !!p, length: p?.length || 0 }
  if (reply) {
    info.hostConfirmed = reply.pixelLength === 25 && reply.logicalLength === 10 && reply.logicalUnits === 'mm'
    // Only the synthetic document created by Run.jsx supplies this probe.
    if (info.hostConfirmed && p?.length <= 512)
      info.record = Array.from(p, (n) => n.toString(16).padStart(2, '0')).join('')
  }
  return info
}
