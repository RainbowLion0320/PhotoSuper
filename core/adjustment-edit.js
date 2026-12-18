import { check, number } from './surface.js'
import { hueNames as zones, rangeKeys, defaultRange, hueLabels, hueSpan } from './hue-range.js'
import { inks } from './ink-mixer.js'
import { inkLabels, chartLabels, chartFor, chartIndex, editCurve, singleTone } from './curve-edit.js'
export { chartChannels, chartLabels, chartFor, chartIndex } from './curve-edit.js'
import { parseHex, hexColor } from './colors.js'
import { setMapRamp, prepareMapStops } from './gradient-map.js'
import { alignedMap } from './map-ink.js'
import { presetColor } from './photo-preset.js'
import { filterSwatch } from './photo-color.js'
import { mapDisplayColor, nativeMapColor } from './map-space.js'
import { gradientPair } from './style-edit.js'
import { lookupPresets } from './lut-presets.js'
import { editLookup, lookupSettings } from './lut-edit.js'

// A shared control description drives the inspector, JSON commands, presets,
// validation and the live editor. Keys are exact, not arbitrary object paths.
export const adjustmentNames = Object.freeze({
  'brightness/contrast': '亮度 / 对比度',
  levels: '色阶',
  curves: '曲线',
  exposure: '曝光度',
  vibrance: '自然饱和度',
  'hue/saturation': '色相 / 饱和度',
  'color balance': '色彩平衡',
  'black & white': '黑白',
  'photo filter': '照片滤镜',
  'channel mixer': '通道混合器',
  'color lookup': '颜色查找',
  invert: '反相',
  posterize: '色调分离',
  threshold: '阈值',
  'gradient map': '渐变映射',
  'selective color': '可选颜色',
})
export const adjustmentKinds = Object.keys(adjustmentNames)
export function controlsFor(kind, mode) {
  if (kind === 'brightness/contrast' && mode === 'Lab')
    return { fields: { ...adjustmentControls[kind].fields, labColorOnly: bool('只调明度（保留 a、b 通道）') } }
  if (kind === 'channel mixer' && mode === 'CMYK') {
    const labels = Object.fromEntries(inks.map((key) => [key, inkLabels[key]]))
    const columns = { ...labels, constant: '常数' }
    return {
      fields: adjustmentControls[kind].fields,
      groups: groups({ ...labels, gray: '单色 K' }, (i) =>
        Object.fromEntries(
          Object.entries(columns).map(([name, label], j) => [
            name,
            num(label, -200, 200, i === 4 ? [30, 59, 11, 100, 0][j] : i === j ? 100 : 0),
          ]),
        ),
      ),
    }
  }
  return kind === 'levels' && (mode === 'CMYK' || mode === 'Lab' || singleTone(mode))
    ? { groups: groups(chartFor(mode), levelControls) }
    : adjustmentControls[kind]
}
const num = (label, min, max, initial = 0, step = 1, scale = 1, unit = '') => ({
  label,
  min,
  max,
  initial,
  step,
  scale,
  unit,
  type: 'number',
})
const bool = (label, initial = false) => ({ label, type: 'boolean', initial })
const tint = (label, initial) => ({ label, type: 'color', initial })
const choices = (label, values, initial) => ({ label, type: 'choice', values, initial })
const int = (name, v = 0) => num(name, -100, 100, v)
const levelControls = {
  shadowInput: num('黑场输入', 0, 254),
  midtoneInput: num('中间调', 0.01, 9.99, 1, 0.01),
  highlightInput: num('白场输入', 1, 255, 255),
  shadowOutput: num('黑场输出', 0, 255),
  highlightOutput: num('白场输出', 0, 255, 255),
}
const defaultLevel = Object.fromEntries(Object.entries(levelControls).map(([key, def]) => [key, def.initial]))
const hsl = { hue: num('色相', -180, 180), saturation: int('饱和度'), lightness: int('明度') }
const colorize = {
  hue: num('色相', 0, 360, 200),
  saturation: num('饱和度', 0, 100, 25),
  lightness: int('明度'),
}
const balance = { cyanRed: int('青 / 红'), magentaGreen: int('洋红 / 绿'), yellowBlue: int('黄 / 蓝') }
const cmyk = { c: int('青色'), m: int('洋红'), y: int('黄色'), k: int('黑色') }
function mixer(index) {
  return Object.fromEntries(
    ['red', 'green', 'blue', 'constant'].map((key, i) => [
      key,
      num(['红', '绿', '蓝', '常数'][i], -200, 200, index === 3 ? [40, 40, 20, 0][i] : index === i ? 100 : 0),
    ]),
  )
}
function groups(labels, defs) {
  return Object.fromEntries(
    Object.entries(labels).map(([k, label], i) => [
      k,
      { label, fields: typeof defs === 'function' ? defs(i) : defs },
    ]),
  )
}
export const adjustmentControls = Object.freeze({
  'brightness/contrast': {
    fields: {
      brightness: num('亮度', -150, 150),
      contrast: num('对比度', -100, 100),
      useLegacy: bool('使用旧版'),
    },
  },
  levels: { groups: groups(chartLabels, levelControls) },
  curves: {},
  exposure: {
    fields: {
      exposure: num('曝光度', -20, 20, 0, 0.01),
      offset: num('位移', -0.5, 0.5, 0, 0.0001),
      gamma: num('灰度系数', 0.01, 9.99, 1, 0.01),
    },
  },
  vibrance: { fields: { vibrance: int('自然饱和度'), saturation: int('饱和度') } },
  'hue/saturation': {
    fields: { colorize: bool('着色') },
    groups: {
      master: { label: '全图', fields: hsl },
      ...groups(zones, (i) => ({
        ...hsl,
        ...Object.fromEntries(
          rangeKeys.map((key, j) => [key, num(hueLabels[j], 0, 359, defaultRange(i)[j], 1, 1, '°')]),
        ),
      })),
      colorization: { label: '着色', fields: colorize },
    },
  },
  'color balance': {
    fields: { preserveLuminosity: bool('保持明度', true) },
    groups: groups({ midtones: '中间调', shadows: '阴影', highlights: '高光' }, balance),
  },
  'black & white': {
    fields: {
      ...Object.fromEntries(
        Object.entries(zones).map(([k, v], i) => [k, num(v, -200, 300, [40, 60, 40, 60, 20, 80][i])]),
      ),
      useTint: bool('色调'),
      tintColor: tint('着色', '#e1bd8c'),
    },
  },
  'photo filter': {
    fields: {
      color: tint('滤镜颜色', '#ec8a00'),
      density: num('浓度', 1, 100, 0.25, 1, 100, '%'),
      preserveLuminosity: bool('保持明度', true),
    },
  },
  'channel mixer': {
    fields: { monochrome: bool('单色') },
    groups: groups({ red: '红', green: '绿', blue: '蓝', gray: '灰度' }, mixer),
  },
  'color lookup': {
    fields: {
      dither: bool('仿色', true),
      preset: choices('内置风格', lookupPresets),
      rebuildProfile: bool('从嵌入原表重新生成当前颜色模式的 ICC 配置', false),
      cube: { type: 'cube', label: '嵌入 CUBE 文本或使用 library 文件' },
      dataOrder: choices('数据顺序', { rgb: 'RGB', bgr: 'BGR' }, 'rgb'),
      tableOrder: choices('表格顺序', { rgb: 'RGB', bgr: 'BGR' }, 'bgr'),
      lutName: { type: 'text', label: '查找表名称' },
      interpolation: choices(
        '转换插值',
        { linear: '三线性', tetrahedral: '四面体', nearest: '最近邻' },
        'linear',
      ),
      grid: num('转换网格', 2, 129, 33),
      index: num('调色清单序号', 0, 4095, 0),
      cccid: { type: 'text', label: '调色清单 ID' },
      clamp: bool('清单限幅'),
      bits: num('3DL 位深覆盖', 8, 16, 12),
    },
  },
  invert: {},
  posterize: { fields: { levels: num('色阶', 2, 255, 4) } },
  threshold: { fields: { level: num('阈值', 1, 255, 128) } },
  'gradient map': {
    fields: {
      from: tint('暗部', '#121a35'),
      to: tint('亮部', '#ffdfa1'),
      reverse: bool('反向'),
      dither: bool('仿色'),
      method: choices(
        '插值方法',
        { classic: '经典', linear: '线性', perceptual: '感知', smooth: '平滑' },
        'classic',
      ),
    },
  },
  'selective color': {
    fields: { mode: choices('方法', { relative: '相对', absolute: '绝对' }, 'relative') },
    groups: groups({ ...zones, whites: '白色', neutrals: '中性色', blacks: '黑色' }, cmyk),
  },
})

function known(kind) {
  check(Object.hasOwn(adjustmentNames, kind), '不支持的调整图层类型')
  return adjustmentControls[kind]
}
function controlList(kind, mode) {
  const cfg = controlsFor(kind, mode)
  const list = []
  for (const [key, def] of Object.entries(cfg.fields || {})) list.push({ key, def, name: key })
  for (const [zone, g] of Object.entries(cfg.groups || {}))
    for (const [key, def] of Object.entries(g.fields)) list.push({ key, def, name: zone + '.' + key, zone })
  return list
}
function readValue(a, { key, zone, def }, mode, doc) {
  if (def.type === 'cube') return undefined
  let val
  if (a.type === 'levels') val = a.channels?.[chartIndex(mode, zone, a)]?.[key]
  else if (key === 'from' || key === 'to')
    val = mapDisplayColor(a.colorStops?.at(key === 'from' ? 0 : -1)?.color, doc)
  else if (a.type === 'photo filter' && key === 'color') val = filterSwatch(a.color, doc)
  else if (zone) val = a[zone]?.[key]
  else val = a[key]
  if (val == null) return def.initial
  return def.type === 'color' ? hexColor(val) : val
}
export function readSettings(a, mode, doc) {
  if (!a || !Object.hasOwn(adjustmentNames, a.type)) return undefined
  if (a.type === 'color lookup') return lookupSettings(a)
  if (a.type === 'curves')
    return {
      channels: a.channels?.map((p) => p?.map(({ input, output }) => [input, output])),
      pencil: !!a.values,
      ...(a.values ? { maps: a.values.map((row) => row?.slice()) } : {}),
    }
  const out = {}
  for (const item of controlList(a.type, mode)) {
    const v = readValue(a, item, mode, doc)
    if (v !== undefined) out[item.name] = v
  }
  return out
}

function validated(value, def) {
  if (def.type === 'boolean') check(typeof value === 'boolean', def.label + ' 应为布尔值')
  if (def.type === 'color') return parseHex(value)
  if (def.type === 'choice')
    check(typeof value === 'string' && Object.hasOwn(def.values, value), '无效的' + def.label)
  if (def.type === 'number')
    number(value, def.min / def.scale, def.max / def.scale, def.step === 1 && def.scale === 1)
  return value
}
function initial(kind) {
  const a = { type: kind }
  if (kind === 'levels') a.channels = []
  if (kind === 'gradient map') {
    Object.assign(a, gradientPair('#121a35', '#ffdfa1'), { type: kind, gradientType: 'solid' })
  }
  return a
}
export function editedAdjustment(old, o, mode, doc = { mode }) {
  const kind = o.kind ?? old?.type
  known(kind)
  if (o.alignMapInks) {
    check(old && kind === 'gradient map' && mode === 'CMYK' && old.type === kind, '仅能校正已有的 CMYK 渐变映射')
    return alignedMap(old)?.adjustment ?? old
  }
  if (o.gradient || o.foreground || o.background || o.gradientLibrary) {
    check(kind === 'gradient map', '渐变参数仅适用于渐变映射')
    check(!o.gradientLibrary && !o.foreground && !o.background, '渐变库或前景背景色需要指定渐变序号')
  }
  check(!old || old.type === kind, '调整图层与参数类型不符')
  let settings = o.settings ?? {}
  check(typeof settings === 'object' && !Array.isArray(settings), 'settings 需要参数对象')
  if (kind === 'curves') {
    check(!Object.keys(settings).length, '曲线请使用 points、curves 或 maps')
    return editCurve(old, o, mode)
  }
  check(
    o.points === undefined && o.curves === undefined && o.maps === undefined && o.curveMode === undefined,
    '仅曲线使用控制点或铅笔',
  )
  if (kind === 'color lookup') return editLookup(old, o, doc)
  const swatch = kind === 'photo filter' && Object.hasOwn(settings, 'preset')
  if (swatch) {
    const { preset, color, ...rest } = settings
    check(color === undefined, '预设滤镜和自选颜色只需指定一项')
    settings = { ...rest, color: presetColor(preset) }
  }
  check(!o.lookup, '查找表需要颜色查找调整图层')
  if (kind === 'levels' && singleTone(mode))
    settings = Object.fromEntries(Object.entries(settings).map(([k, v]) => [k.replace(/^rgb\./, 'gray.'), v]))
  const list = controlList(kind, mode)
  for (const k of Object.keys(settings))
    check(
      list.some((x) => x.name === k),
      '未知的调整参数 ' + k,
    )
  let a = old ? { ...old } : initial(kind)
  if (kind === 'gradient map' && o.gradient != null) a = setMapRamp(a, o.gradient, settings, doc)
  if (kind === 'levels') a.channels = [...(a.channels || [])]
  if (kind === 'gradient map' && a.colorStops) a.colorStops = [...a.colorStops]
  for (const { key, zone, def, name } of list) {
    const has = Object.hasOwn(settings, name)
    if (
      !has &&
      ((old && !(mode === 'CMYK' && kind === 'channel mixer' && zone && !old[zone])) ||
        def.initial === undefined)
    )
      continue
    if (kind === 'gradient map' && o.gradient && !has) continue
    const value = validated(has ? settings[name] : def.initial, def)
    // Native vibA omits neutral axes. Preserve a legacy explicit zero on
    // an unchanged field, including when the UI submits both sliders.
    if (kind === 'vibrance' && value === 0 && old?.[key] !== 0) {
      delete a[key]
      continue
    }
    if (kind === 'levels') {
      const idx = chartIndex(mode, zone, old)
      a.channels[idx] = {
        ...defaultLevel,
        ...a.channels[idx],
        [key]: key === 'midtoneInput' ? Math.round(value * 100) / 100 : value,
      }
    } else if (zone) a[zone] = { ...a[zone], [key]: value }
    else if (key === 'from' || key === 'to') {
      check(a.gradientType === 'solid' && a.colorStops?.length >= 2, '当前渐变类型不支持直接更换色标')
      const i = key === 'from' ? 0 : a.colorStops.length - 1
      const stored = old?.colorStops?.[i]?.color
      if (!stored || hexColor(mapDisplayColor(stored, doc)) !== hexColor(value))
        a.colorStops[i] = { ...a.colorStops[i], color: value }
    } else if (kind === 'photo filter' && key === 'color') {
      // phfl RGB words are interpreted as linear in HDR documents. Store
      // a new sRGB picker swatch in Lab. A submitted unchanged display
      // color must leave imported high-precision and out-of-gamut dyes alone.
      if (swatch || !old?.color || hexColor(filterSwatch(old.color, doc)) !== hexColor(value))
        a.color = nativeMapColor({ mode: 'Lab', depth: 16 }, value)
    } else if (kind === 'photo filter' && key === 'density') a.density = Math.round(value * 100) / 100
    else a[key] = value
  }
  if (kind === 'gradient map') prepareMapStops(a, old, doc)
  if (kind === 'hue/saturation') {
    for (const zone of Object.keys(zones)) {
      if (rangeKeys.some((k) => Object.hasOwn(settings, zone + '.' + k)))
        hueSpan(rangeKeys.map((k) => a[zone][k]))
    }
  }
  if (kind === 'levels')
    for (const key of Object.keys(chartFor(mode))) {
      const c = a.channels[chartIndex(mode, key, old)]
      if (c) check((c.shadowInput ?? 0) < (c.highlightInput ?? 255), '黑场输入必须低于白场输入')
    }
  return a
}
