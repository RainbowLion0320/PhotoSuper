import { presetLookup } from './lut-presets.js'
import { check, number } from './surface.js'
import { permuteLookupProfile } from './lut-icc.js'
import { readLookup, lookupLimit, orderedLookup, embeddedLookup, rgbLookup } from './lut.js'
import { processCodec, processFromRGB, separatedMode } from './process-pixels.js'
import { writeLookup, lutText } from './lut-write.js'

const controls = ['preset', 'cube', 'lutName', 'tableOrder', 'dataOrder', 'dither', 'rebuildProfile']
const external = ['grid', 'index', 'cccid', 'clamp', 'interpolation', 'bits']
export function lookupSettings(a) {
  return {
    lutFile: a.lut3DFileName,
    lutName: a.name,
    lookupType: a.lookupType,
    lutFormat: a.lutFormat,
    dataOrder: a.dataOrder,
    tableOrder: a.tableOrder,
    dither: a.dither ?? true,
    profileBytes: a.profile?.length,
    tableBytes: a.lut3DFileData?.length,
  }
}
function fileName(name) {
  return lutText(name.split(/[\\/]/).at(-1))
}
export function lookupCache(a, doc, t) {
  if (doc && separatedMode(doc)) {
    // An RGB device-link in a CMYK or Lab clrL prevents Photoshop from
    // opening the file. Omitting the profile silently loses the lookup.
    const codec = processCodec(doc)
    const transform = processFromRGB(codec, rgbLookup(a, true).apply)
    const scale = codec.lab ? (codec.neutral * 255) / 128 : 1
    const apply = codec.lab
      ? (out, l, x, y) => {
          transform(out, l, x * scale, y * scale, 1)
          out[1] /= scale
          out[2] /= scale
        }
      : (out, c, m, y, k) => {
          transform(out, 1 - c, 1 - m, 1 - y, 1 - k)
          for (let i = 0; i < 4; i++) out[i] = 1 - out[i]
        }
    return writeLookup(
      { mode: doc.mode, apply },
      {
        format: 'icc',
        grid: codec.lab ? 49 : 17,
        title: fileName(a.lut3DFileName || a.name || 'PhotoSuper'),
      },
    ).bytes
  }
  t ??= rgbLookup(a, false)
  const n = t.shape?.[0]
  if (!n || n > 129 || t.shape.some((x) => x !== n)) return
  for (const range of [t.range, t.inputRange]) {
    if (range && range.some((row, i) => row.some((v) => v !== i))) return
  }
  const { bytes, report } = writeLookup(t, {
    format: 'icc',
    grid: n,
    title: fileName(a.lut3DFileName || a.name || 'PhotoSuper'),
  })
  // A 16-bit cache must never supersede floating-point extended values.
  return report.clipped ? undefined : bytes
}
export function prepareLookup(bytes, name, settings = {}, doc) {
  const file = fileName(name)
  const { dataOrder, tableOrder, grid, ...options } = settings
  const t = readLookup(bytes, file, options, doc)
  const { format } = t
  const cube = ['cube', 'itx'].includes(format)
  if (!cube) check(dataOrder === undefined && tableOrder === undefined, '仅 CUBE 可以指定数据和表格顺序')
  const title = lutText(t.title) || file
  if (['icc', 'icm'].includes(format)) {
    check(!options.interpolation && grid === undefined, 'ICC 直接嵌入，无需再指定插值或网格')
    return { info: t, value: { lookupType: t.kind, name: title, profile: bytes } }
  }
  const direct =
    ['3dl', 'look', 'cube', 'itx'].includes(format) &&
    t.kind === '3d' &&
    (!cube || !t.shaper) &&
    (!options.interpolation || options.interpolation === 'linear') &&
    grid === undefined &&
    options.bits === undefined
  let lut3DFileData = bytes,
    lutFormat = format === 'itx' ? 'cube' : format,
    lut3DFileName = format === 'itx' ? file.replace(/\.itx$/i, '.cube') : file,
    report
  if (!direct) {
    if (grid !== undefined) number(grid, 2, 129, true)
    const converted = writeLookup(t, { title, grid: grid ?? 33, format: 'cube' })
    report = converted.report
    lut3DFileData = converted.bytes
    lut3DFileName = (file.replace(/\.[^.]+$/, '') || 'PhotoSuper') + '.cube'
    lutFormat = 'cube'
  }
  const value = { lookupType: '3dlut', name: title, lutFormat, lut3DFileName, lut3DFileData }
  if (lutFormat === 'cube')
    Object.assign(value, { dataOrder: dataOrder ?? 'rgb', tableOrder: tableOrder ?? 'bgr' })
  const rendered = direct
    ? { ...t, apply: orderedLookup(t.apply, value) }
    : embeddedLookup({ type: 'color lookup', ...value }, doc)
  const profile = lookupCache(value, doc, rendered)
  if (profile) value.profile = profile
  return { value, info: t, report }
}
export function editLookup(old, o, doc) {
  const settings = o.settings ?? {}
  for (const k of Object.keys(settings))
    check(controls.includes(k) || external.includes(k), '未知的调整参数 ' + k)
  let input = o.lookup
  if (settings.preset !== undefined) {
    check(!input, '请在本机预设与外部文件中选择一项')
    input = presetLookup(settings.preset)
  }
  if (Object.hasOwn(settings, 'cube')) {
    check(
      !input && typeof settings.cube === 'string' && settings.cube.length <= lookupLimit,
      'CUBE 参数重复或无效',
    )
    input = { name: 'PhotoSuper.cube', bytes: new TextEncoder().encode(settings.cube) }
  }
  const a = {
    type: 'color lookup',
    dither: old?.dither ?? true,
    ...(input ? prepareLookup(input.bytes, input.name, settings, doc).value : old),
  }
  if (!input)
    check(
      external.every((k) => settings[k] === undefined),
      '选择条目或重新采样需要提供查找表',
    )
  check(input || old, '请导入本地查找表或 ICC 配置文件')
  if (settings.rebuildProfile !== undefined) {
    check(typeof settings.rebuildProfile === 'boolean', '重新生成颜色查找配置需要布尔值')
    check(
      !settings.rebuildProfile ||
        (!input && old?.lut3DFileData?.length && (!old.lookupType || old.lookupType === '3dlut')),
      '请在已嵌入原表的颜色查找图层上更新配置',
    )
  }
  if (settings.dither !== undefined) {
    check(typeof settings.dither === 'boolean', '仿色需要布尔值')
    a.dither = settings.dither
  }
  if (settings.lutName !== undefined) {
    check(typeof settings.lutName === 'string' && lutText(settings.lutName), '名称应为非空字符串')
    a.name = lutText(settings.lutName)
  }
  for (const k of ['dataOrder', 'tableOrder']) {
    if (settings[k] === undefined) continue
    check(a.lutFormat === 'cube' && a.lut3DFileData?.length, '仅嵌入 CUBE 的图层可以切换数据或表格顺序')
    check(['rgb', 'bgr'].includes(settings[k]), '通道顺序应为 RGB 或 BGR')
    a[k] = settings[k]
  }
  if (settings.rebuildProfile) {
    const next = lookupCache(a, doc)
    check(next, '无法为该表生成兼容 ICC。请先保留原表，交付时可使用外观副本。')
    a.profile = next
  } else if (!input && a.lutFormat === 'cube' && a.lut3DFileData?.length && old.profile?.length) {
    const swapInputs = (a.tableOrder ?? 'bgr') !== (old.tableOrder ?? 'bgr')
    const swapOutputs = (a.dataOrder ?? 'rgb') !== (old.dataOrder ?? 'rgb')
    if (swapInputs || swapOutputs) {
      const profile =
        doc && separatedMode(doc)
          ? lookupCache(a, doc)
          : permuteLookupProfile(old.profile, swapInputs, swapOutputs)
      check(profile, '无法在保留原 ICC 结构的情况下变更顺序，请先提取原表再导入')
      a.profile = profile
    }
  }
  return a
}
export function originalLookup(a, profile = false) {
  check(a?.type === 'color lookup', '请选择颜色查找图层')
  if (!profile && a.lut3DFileData?.length)
    return {
      bytes: a.lut3DFileData,
      format:
        a.lutFormat ||
        fileName(a.lut3DFileName || '')
          .split('.')
          .at(-1)
          .toLowerCase(),
    }
  check(a.profile?.length, '没有嵌入对应的 ICC 数据')
  return { bytes: a.profile, format: 'icc' }
}
