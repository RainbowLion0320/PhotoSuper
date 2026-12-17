import { check } from './surface.js'
import { scanPSD, replaceGlobalBlocks } from './preserve.js'
import { be16, be32, resourceSection } from './resources.js'
import { convertedColorBlock } from './hdr-header.js'
import { readPlane, planeBytes, concatBytes as join } from './channel-bytes.js'
import { colorCount, compositePlanes, assembledPlanes, unpackRows, encodePlane } from './merged.js'
import { sameProfile, profileOf } from './color-profile.js'
import { renderingOptions, selectedProfile } from './color-view.js'
import { saveColorProfile } from './color-record.js'
import { flatMode, fixedComposite, extraCount } from './mode-flat.js'
import { alternateInks, makeDuotone, readADO } from './duotone.js'
import { modeLayers } from './mode-record.js'
import { samplePlan } from './mode-samples.js'

const ids = { RGB: 3, Grayscale: 1, CMYK: 4, Lab: 9, Duotone: 8, Bitmap: 0, Indexed: 2, Multichannel: 7 }
export const modeDepths = {
  RGB: [8, 16, 32],
  Grayscale: [8, 16, 32],
  CMYK: [8, 16],
  Lab: [8, 16],
  Duotone: [8, 16],
  Indexed: [8],
  Bitmap: [1],
  Multichannel: [8, 16],
}

function target(doc, op) {
  check(op.mode != null || op.depth != null, '请指定颜色模式或通道位深')
  const mode = op.mode ?? doc.mode
  const opts = modeDepths[mode]
  const depth =
    op.depth ??
    (mode === 'Duotone' && doc.mode !== mode
      ? 8
      : opts?.includes?.(doc.depth)
        ? doc.depth
        : doc.depth > 8
          ? opts?.at?.(-1)
          : opts?.[0])
  check(Object.hasOwn(ids, mode) && opts.includes(depth), '不支持此颜色模式与位深组合')
  let duotone
  if (mode === 'Duotone') {
    check(doc.mode === mode || op.flatten, '创建双色调需要明确使用 flatten 合并图层')
    check(
      depth === 8 || (doc.mode === mode && doc.depth === depth && !op.flatten),
      '新建双色调需要 8 位/通道',
    )
    check(!doc.duotoneProtected, '当前油墨定义不完整，无法安全地修改双色调')
    duotone = makeDuotone(op, op.inkData ? readADO(op.inkData) : doc.duotone)
  } else {
    check(
      !['inkData', 'inkFile', 'inks', 'overprints'].some((key) => op[key] != null),
      '油墨设置只用于双色调',
    )
    check(!doc.duotoneProtected || mode === 'Grayscale', '缺少油墨颜色信息，请先转换为灰度')
  }
  check(!doc.profileProtected, '原稿有重复的 ICC 配置记录')
  const explicit = op.profile || op.profileData
  if (
    [
      'paletteMethod',
      'colors',
      'forced',
      'palette',
      'transparent',
      'amount',
      'transparency',
      'preserveExact',
      'matte',
    ].some((k) => op[k] != null)
  )
    check(mode === 'Indexed', '颜色表参数只用于索引颜色')
  if (
    ['frequency', 'screenShape', 'screenAngle', 'patternId', 'patternScale', 'dropChannels'].some(
      (k) => op[k] != null,
    )
  )
    check(mode === 'Bitmap', '网屏和色版移除参数只用于位图转换')
  if (op.dithering != null || op.threshold != null)
    check(['Indexed', 'Bitmap'].includes(mode), '该仿色类型只用于位图或索引颜色')
  const same = mode === doc.mode
  const profile = explicit
    ? selectedProfile(op)
    : same
      ? doc.profile
      : mode === 'RGB' || mode === 'Indexed'
        ? (['Indexed', 'RGB'].includes(doc.mode) && doc.profile) || profileOf('srgb')
        : mode === 'Grayscale'
          ? profileOf('sgray')
          : undefined
  const working = mode === 'Indexed' ? 'RGB' : mode === 'Duotone' ? 'Grayscale' : mode
  if (explicit) {
    check(
      profile.mode === working && ['RGB', 'Grayscale', 'CMYK'].includes(working),
      'ICC 颜色空间与所选模式不匹配',
    )
    check(profile.canInput && profile.canOutput, '该 ICC 不能同时用于预览和转换输出')
  }
  check(!doc.profileIssue || (same && !explicit), '原始 ICC 不能解读，请先指定正确的源配置文件')
  renderingOptions(op)
  if (['toning', 'exposure', 'gamma', 'strength', 'radius', 'detail'].some((k) => op[k] != null)) {
    check(doc.depth === 32 && depth < 32, 'HDR 色调映射只适用于从 32 位降低位深')
    check(
      ['exposure', 'compress', 'equalize', 'local'].includes(op.toning ?? 'exposure'),
      '未知 HDR 色调映射方法',
    )
    check(op.toning === 'local' || (op.radius == null && op.detail == null), '半径和细节只用于局部适应')
  }
  return {
    mode,
    depth,
    profile,
    workingProfile: same && !profile ? doc.workingProfile : undefined,
    duotone,
    profileChanged: !same || !sameProfile(profile, doc.profile),
    untagged: !profile,
    psb: doc.psb,
  }
}

function unpack(bytes, s, src, op) {
  const { width: w, height: h, depth, mode, psb } = s
  const { list, codec, trailing } = compositePlanes(bytes, s)
  const row = Math.ceil((w * depth) / 8)
  const get = (i) => readPlane(unpackRows(list[i], row, h, psb), depth, w, h)
  const n = colorCount(mode)
  const first = n + Number(s.hasMergedAlpha)
  let colors = Array.from({ length: n }, (_, i) => get(i))
  let alpha = s.hasMergedAlpha ? get(n) : null
  let input = src
  if (mode === 0) input = { mode: 'Grayscale', depth: 8 }
  if (mode === 2) {
    const index = colors[0]
    colors = ['r', 'g', 'b'].map((c) => index.map((k) => src.palette[k][c]))
    if (src.transparencyIndex != null && src.transparencyIndex < 256) {
      if (!alpha) alpha = new Uint8Array(w * h).fill(255)
      for (let i = 0; i < alpha.length; i++) if (index[i] === src.transparencyIndex) alpha[i] = 0
    }
    input = { mode: 'RGB', depth: 8, profile: src.profile }
  }
  if (mode === 7) {
    // Map colorants by user-specified indices. The original channels
    // stay independently addressable as spot or saved selection planes.
    const indices = op.sourceChannels ?? (list.length >= 3 ? [0, 1, 2] : [0])
    check(
      [1, 3, 4].includes(indices.length) &&
        indices.every((i) => Number.isInteger(i) && i >= 0 && i < list.length),
      '请选择 1、3 或 4 个有效的源通道',
    )
    colors = indices.map(get)
    input = { mode: indices.length === 4 ? 'CMYK' : indices.length === 3 ? 'RGB' : 'Grayscale', depth }
  } else check(op.sourceChannels == null, '源通道映射只用于多通道文档')
  return { input, colors, alpha, list, first, get, codec, trailing }
}

function packComposite(s, src, dst, plan, flatten) {
  const { width: w, height: h, psb } = s,
    { depth } = dst
  const { colors, alpha, codec, trailing, get } = src
  const converted = plan.colors(colors, w, h, { alpha, matte: s.hasMergedAlpha, associate: !!alpha })
  const outCodec = depth === s.depth ? codec : depth === 8 ? 1 : 0
  const pack = (p) => encodePlane(planeBytes(p, depth, w, h), Math.ceil((w * depth) / 8), h, psb, outCodec)
  const list = converted.map(pack)
  const extra = src.first
  const unchanged = depth === s.depth && codec === outCodec
  let flatPixels
  if (alpha) {
    const a = plan.coverage(alpha)
    list.push(unchanged && s.hasMergedAlpha ? src.list[extra - 1] : pack(a))
    if (flatten || !s.records.length)
      flatPixels = {
        planes: plan.colors(colors, w, h, { alpha, matte: s.hasMergedAlpha, associate: false }),
        alpha: a,
      }
  }
  for (let i = extra; i < src.list.length; i++)
    list.push(unchanged ? src.list[i] : pack(plan.coverage(get(i))))
  return { list, alpha: !!alpha, codec: outCodec, trailing, flatPixels }
}

function rewrite(bytes, s, doc, dst, op) {
  check(!s.ambiguous, '多个图层区段无法同时转换')
  const src = unpack(bytes, s, doc, op)
  const plans = new Map()
  const planFor = (depth) => {
    if (!plans.has(depth)) plans.set(depth, samplePlan({ ...src.input, depth: Math.max(8, depth) }, dst, op))
    return plans.get(depth)
  }
  const flatten = !!op.flatten
  const edits = new Map()
  if (flatten) {
    // References to layer IDs and timelines must not be carried to a
    // flattened document. Paths, guides and colorants are independent.
    for (const id of [1024, 1026, 1065, 1069, 1072, 1075, 1076, 1078, 4000]) edits.set(id, null)
  }
  if (s.mode === 2) for (const id of [1046, 1047]) edits.set(id, null)
  if (s.mode === 8 && dst.mode !== 'Duotone') edits.set(1066, null)
  if (dst.duotone && !dst.duotone.alternate) edits.set(1066, alternateInks(dst.duotone))
  const fixed = flatMode(dst.mode) || !!(dst.duotone && flatten)
  const pack = fixed
    ? fixedComposite(s, src, doc, dst, op, edits)
    : packComposite(s, src, dst, planFor(s.depth), flatten)
  const n = pack.list.length
  check(n > 0 && n <= 56, '转换后通道数超出 PSD 文件限制')
  const layers = fixed
    ? [new Uint8Array(s.sectionBytes)]
    : modeLayers(bytes, s, planFor, pack.alpha, flatten, pack.flatPixels, dst)
  const modeData = dst.duotone
    ? join([be32(524), dst.duotone.raw])
    : (pack.modeData ?? convertedColorBlock(bytes, s, ids[dst.mode], dst.depth))
  const parts = [
    bytes.subarray(0, 12),
    be16(n),
    bytes.subarray(14, 22),
    be16(dst.depth),
    be16(ids[dst.mode]),
    modeData,
    ...resourceSection(bytes, s, edits),
    ...layers,
    ...assembledPlanes(pack.list, pack.codec),
    pack.trailing,
  ]
  check(parts.reduce((sum, p) => sum + p.length, 0) <= 512 * 1024 * 1024, '转换后的文件超过 512 MiB')
  const output = saveColorProfile(dst, join(parts))
  if ((fixed || flatten) && s.globalKeys.includes('Anno')) {
    const notes = s.globalBlocks.filter((b) => b.key === 'Anno')
    check(notes.length === 1, '同名注释块重复，无法合并模式')
    const note = notes[0],
      i = s.globalBlocks.indexOf(note)
    return replaceGlobalBlocks(
      output,
      new Map([['Anno', bytes.subarray(note.start, s.globalBlocks[i + 1]?.start ?? s.composite)]]),
    )
  }
  return output
}

export const preparedMode = Symbol('preparedMode')
// Some third-party writers supply only the layers or a truncated preview.
// Rebuild from the full stack using the existing auxiliary-plane safeguards.
export function modeSource(doc, save) {
  if (doc.compositeIncomplete || doc.versionInfo?.hasRealMergedData === false) {
    check(!doc.fixedChannels && !doc.missingLayers && !doc.flattened, '没有可用于重建合成图的图层')
    return save({ ...doc, dirty: true, layersChanged: true, recompose: true, timeRendered: true })
  }
  return save(doc)
}
export function modeBytes(doc, op, source) {
  const dst = target(doc, op)
  if (dst.duotone && doc.duotone && !op.flatten && dst.depth === doc.depth && !dst.profileChanged) {
    const raw = dst.duotone.raw
    if (raw.every((b, i) => b === doc.duotone.raw[i])) return source
    const s = scanPSD(source)
    const changes = new Map()
    if (!dst.duotone.alternate) changes.set(1066, alternateInks(dst.duotone))
    return join([
      source.subarray(0, 30),
      raw,
      ...resourceSection(source, s, changes),
      source.subarray(s.layerMask),
    ])
  }
  if (
    !op.flatten &&
    dst.mode === doc.mode &&
    dst.depth === doc.depth &&
    !dst.profileChanged &&
    !flatMode(dst.mode)
  )
    return source
  return rewrite(source, scanPSD(source), doc, dst, op)
}
export function convertMode(doc, op, host) {
  if (op[preparedMode]) return host.snapshot(op[preparedMode])
  const source = modeSource(doc, host.saveDocument)
  const bytes = modeBytes(doc, op, source)
  if (source === bytes) return doc
  return acceptMode(doc, op, bytes, host, source)
}
export function acceptMode(doc, op, bytes, host, source) {
  const dst = target(doc, op)
  const result = host.openDocument(bytes, { workingProfile: dst.workingProfile })
  check(result.compatibility.editable, '转换后无法正常读取。' + result.compatibility.warnings.join(' '))
  check(
    result.mode === dst.mode && result.depth === dst.depth && result.psb === !!doc.psb,
    '颜色模式回读不一致',
  )
  if (dst.duotone)
    check(
      !result.duotoneProtected &&
        result.duotone &&
        dst.duotone.raw.every((v, i) => result.duotone.raw[i] === v),
      '油墨定义回读不一致',
    )
  const rows = host.flatten(result.layers),
    before = host.flatten(doc.layers)
  if (!op.flatten && !doc.fixedChannels && !result.fixedChannels) {
    check(before.length === rows.length, '转换后图层数量变化')
    for (const [i, l] of rows.entries()) {
      const old = before[i]
      check(l.type === old.type && l.name === old.name, '转换后图层类型或名称变化')
      l.id = old.id
    }
    result.nextId = Math.max(doc.nextId, result.nextId)
    result.reservedIds = new Set([...(result.reservedIds || []), ...rows.map((l) => l.id)])
  }
  const expected = extraCount(doc, op, dst.mode),
    extra = result.plates?.length ?? 0
  check(
    extra === expected ||
      (dst.mode === 'Multichannel' && doc.mode !== 'Multichannel' && extra === expected + 1),
    '转换后额外通道数量变化',
  )
  result.selection = doc.selection
  result.previousSelection = doc.previousSelection
  result.inputOriginal = doc.inputOriginal ?? doc.original ?? source
  result.conversion = {
    from: doc.mode,
    fromDepth: doc.depth,
    to: dst.mode,
    depth: dst.depth,
    flattened: !!op.flatten,
    sourceLayers: before.length,
    layers: rows.length,
    channels: result.plates?.length ?? 0,
  }
  const warn = (text) => result.compatibility.warnings.push(text)
  if (
    dst.profileChanged &&
    rows.some((l) => l.adjustment?.type === 'color lookup' && l.adjustment.lut3DFileData?.length)
  ) {
    // Converting a merged RGB preview is not equivalent to adjusting the
    // separated base plates. The new native LUT must drive the saved merge.
    result.dirty = result.layersChanged = result.recompose = result.timeRendered = true
    warn('颜色查找已按目标配置重新取样并重算合成图。交付前请核对目标色版。')
  }
  if (doc.compositeIncomplete || doc.versionInfo?.hasRealMergedData === false)
    warn('原稿合成图不完整，已按保留的分层数据重建。')
  if (op.flatten) warn('已合并可见图像。原有图层、画板与时间轴仅保留在转换前的文档中。')
  else if (rows.some((l) => l.type !== 'pixel' || l.effects || l.blendMode !== 'normal'))
    warn(
      '已保留原有图层参数。更换颜色空间或位深后，混合、文字、样式和调整图层的重算效果可能不同。请对照合成图。',
    )
  if (doc.depth === 32 && dst.depth < 32) warn('色调映射后无法还原原始 HDR 光照范围。请保留 32 位原稿。')
  if (dst.mode === 'Bitmap' && op.dropChannels && doc.plates?.length)
    warn('按要求移除了位图无法保留的附加色版。')
  if (dst.mode === 'Indexed') warn('索引模式仅允许一个透明索引，半透明像素按阈值和杂边颜色处理。')
  if (doc.mode === 'Multichannel') warn('源通道保留为单独的色版，已按通道顺序生成合成图。')
  return result
}
