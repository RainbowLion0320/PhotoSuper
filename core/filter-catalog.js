// One set of parameter names and ranges for the editor, JSON commands and
// PSD conversion. Public fields use px, degrees, and percentages. Some PSD
// descriptors use UnitsValue or fractions instead.
import { check, number } from './surface.js'
import { parseHex } from './colors.js'
import { blendModes } from './blend.js'
import { curveLUT } from './adjustments.js'

const range = (label, value, min, max, step = 1, path) => ({ label, value, min, max, step, path })
const px = (label, value, min, max, step = 1) => ({ ...range(label, value, min, max, step), pixels: true })
const percent = (label, value, max = 100, path) => ({
  ...range(label, value, 0, max, 0.1, path),
  percent: true,
})
const choice = (label, value, choices) => ({ label, value, choices: choices.split('|') })
const flag = (label, value = false) => ({ label, value, boolean: true })
const radius = (value = 3, max = 1000, step = 0.1) => px('半径', value, step, max, step)
const amount = (v = 50, min = -100, max = 100) => range('数量', v, min, max)
const angle = range('角度', 0, -180, 180)
const threshold = range('阈值', 0, 0, 255)
const seed = { randomSeed: range('随机种子', 1031, 0, 2147483647) }
const edge = { undefinedAreas: choice('边界', 'repeat edge pixels', 'repeat edge pixels|wrap around') }
const cell = range('单元格大小', 8, 3, 300)
const denoise = () => ({
  preset: 'Default',
  channelDenoise: ['composite', 'red', 'green', 'blue'].map((ch) => ({
    channels: [ch],
    amount: ch === 'composite' ? 6 : 0,
    ...(ch === 'composite' ? { preserveDetails: 60 } : {}),
  })),
})
const sharpen = () => ({
  preset: 'Default',
  highlight: { fadeAmount: 0, tonalWidth: 0.5, radius: 1 },
  shadow: { fadeAmount: 0, tonalWidth: 0.5, radius: 1 },
})
const detail = {}
for (const [key, label] of [
  ['shadow', '阴影'],
  ['highlight', '高光'],
]) {
  detail[key + 'Fade'] = percent(label + '淡化量', 0, 100, key + '.fadeAmount')
  detail[key + 'Width'] = percent(label + '色调宽度', 50, 100, key + '.tonalWidth')
  detail[key + 'Radius'] = range(label + '半径', 1, 1, 100, 1, key + '.radius')
}
const matrix = [0, 0, 0, 0, 0, 0, 0, -1, 0, 0, 0, -1, 5, -1, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0]
const points = [
  [0, 0],
  [255, 255],
]
const curveChannels = ['composite', 'red', 'green', 'blue']
const list = (label, kind, value) => ({ label, kind, value })
const curveControls = Object.fromEntries(
  curveChannels.map((k, i) => [
    k === 'composite' ? 'points' : k,
    list(['RGB 曲线', '红', '绿', '蓝'][i], 'curve', points),
  ]),
)
const channelNames = 'rgb|hsb|hsl'
const config = {}
let group
function add(type, label, params = {}, init) {
  config[type] = { type, label, params, group, init }
}
group = '模糊'
add('gaussian blur', '高斯模糊', { radius: radius() })
add('box blur', '方框模糊', { radius: radius(4, 1000, 1) })
add('motion blur', '动感模糊', { angle, distance: px('距离', 12, 1, 2000) })
add('radial blur', '径向模糊', {
  amount: amount(10, 1),
  method: choice('模糊方法', 'spin', 'spin|zoom'),
  quality: choice('品质', 'good', 'draft|good|best'),
})
add('surface blur', '表面模糊', { radius: radius(5, 100, 1), threshold: range('阈值', 15, 2, 255) })
add('smart blur', '特殊模糊', {
  radius: range('半径', 3, 0.1, 100, 0.1),
  threshold: range('阈值', 25, 0.1, 100, 0.1),
  quality: choice('品质', 'medium', 'low|medium|high'),
  mode: choice('模式', 'normal', 'normal|edge only|overlay edge'),
})
add('shape blur', '形状模糊', { radius: radius(10, 1000, 1) }, () => ({
  customShape: { name: 'Heart Card', id: 'e06d65dd-d132-11d5-9a4a-a011a4cb2b24' },
}))
add('average', '平均')
add('blur', '模糊')
add('blur more', '进一步模糊')
group = '锐化'
add(
  'smart sharpen',
  '智能锐化',
  {
    amount: percent('数量', 100, 500),
    radius: radius(1, 64),
    threshold,
    blur: choice('移去', 'lens blur', 'gaussian blur|lens blur|motion blur'),
    angle,
    moreAccurate: flag('更加准确'),
    ...detail,
  },
  sharpen,
)
add('unsharp mask', 'USM 锐化', { amount: percent('数量', 85, 500), radius: radius(1, 1000), threshold })
add('sharpen', '锐化')
add('sharpen edges', '锐化边缘')
add('sharpen more', '进一步锐化')
group = '杂色'
add('add noise', '添加杂色', {
  amount: percent('数量', 8, 400),
  distribution: choice('分布', 'uniform', 'uniform|gaussian'),
  monochromatic: flag('单色'),
  ...seed,
})
add('despeckle', '去斑')
add('dust and scratches', '蒙尘与划痕', { radius: range('半径', 2, 1, 500), threshold })
add('median', '中间值', { radius: radius(2, 500, 1) })
add(
  'reduce noise',
  '减少杂色',
  {
    strength: range('强度', 6, 0, 10, 1, 'channelDenoise.0.amount'),
    preserveDetails: range('保留细节', 60, 0, 100, 1, 'channelDenoise.0.preserveDetails'),
    reduceColorNoise: percent('减少杂色', 45),
    sharpenDetails: percent('锐化细节', 25),
    removeJpegArtifact: flag('移去 JPEG 不自然感'),
  },
  denoise,
)
group = '扭曲'
add('liquify', '液化')
add('displace', '置换', {
  horizontalScale: range('水平比例', 10, -999, 999),
  verticalScale: range('垂直比例', 10, -999, 999),
  displacementMap: choice('置换图', 'stretch to fit', 'stretch to fit|tile'),
  ...edge,
})
add('pinch', '挤压', { amount: amount() })
add('polar coordinates', '极坐标', {
  conversion: choice('转换', 'rectangular to polar', 'rectangular to polar|polar to rectangular'),
})
add('ripple', '波纹', {
  amount: amount(100, -999, 999),
  size: choice('大小', 'medium', 'small|medium|large'),
})
add('shear', '切变', {
  points: list('切变曲线', 'shear', [
    [0, 1],
    [20, 64],
    [0, 128],
  ]),
  ...edge,
})
add('spherize', '球面化', {
  amount: amount(100),
  mode: choice('模式', 'normal', 'normal|horizontal only|vertical only'),
})
add('twirl', '旋转扭曲', { angle: range('角度', 60, -999, 999) })
add('wave', '波浪', {
  numberOfGenerators: range('生成器数量', 5, 1, 999),
  type: choice('类型', 'sine', 'sine|triangle|square'),
  wavelengthMin: range('最小波长', 10, 1, 998, 1, 'wavelength.min'),
  wavelengthMax: range('最大波长', 120, 2, 999, 1, 'wavelength.max'),
  amplitudeMin: range('最小波幅', 5, 1, 998, 1, 'amplitude.min'),
  amplitudeMax: range('最大波幅', 35, 2, 999, 1, 'amplitude.max'),
  scaleX: range('水平比例', 100, 1, 100, 1, 'scale.x'),
  scaleY: range('垂直比例', 100, 1, 100, 1, 'scale.y'),
  ...edge,
  ...seed,
})
add('zigzag', '水波', {
  amount: amount(15),
  ridges: range('起伏', 5, 0, 20),
  style: choice('样式', 'pond ripples', 'around center|out from center|pond ripples'),
})
group = '像素化'
add('mosaic', '马赛克', { cellSize: px('单元格大小', 12, 2, 2000) })
add('crystallize', '晶格化', { cellSize: cell, ...seed })
add('pointillize', '点状化', { cellSize: cell, ...seed })
add('color halftone', '彩色半调', {
  radius: range('最大半径', 8, 4, 127),
  ...Object.fromEntries(
    [108, 162, 90, 45].map((v, i) => ['angle' + (i + 1), range('通道 ' + (i + 1), v, -360, 360)]),
  ),
})
add('mezzotint', '铜版雕刻', {
  type: choice(
    '类型',
    'fine dots',
    'fine dots|medium dots|grainy dots|coarse dots|short lines|medium lines|long lines|short strokes|medium strokes|long strokes',
  ),
  ...seed,
})
add('fragment', '碎片')
add('facet', '彩块化')
group = '渲染'
add('clouds', '云彩', seed)
add('difference clouds', '分层云彩', seed)
add('fibers', '纤维', { variance: range('差异', 16, 1, 64), strength: range('强度', 4, 1, 64), ...seed })
add('lens flare', '镜头光晕', {
  brightness: range('亮度', 100, 10, 300),
  x: percent('水平中心', 40, 100, 'position.x'),
  y: percent('垂直中心', 40, 100, 'position.y'),
  lensType: choice('镜头类型', '50-300mm zoom', '50-300mm zoom|32mm prime|105mm prime|movie prime'),
})
group = '风格化'
add('oil paint', '油画', {
  stylization: range('样式化', 5, 0.1, 10, 0.1),
  cleanliness: range('清洁度', 4, 0, 10, 0.1),
  brushScale: range('缩放', 2, 0.1, 10, 0.1),
  microBrush: range('硬毛细节', 2, 0, 10, 0.1),
  lightingOn: flag('光照', true),
  lightDirection: range('角度', -60, -180, 180),
  specularity: range('闪亮', 1.3, 0, 10, 0.1),
})
add('diffuse', '扩散', {
  mode: choice('模式', 'anisotropic', 'normal|darken only|lighten only|anisotropic'),
  ...seed,
})
add('emboss', '浮雕效果', {
  angle: { ...angle, value: 135 },
  height: range('高度', 3, 1, 100),
  amount: amount(100, 1, 500),
})
add('extrude', '凸出', {
  type: choice('类型', 'blocks', 'blocks|pyramids'),
  size: { ...range('大小', 30, 2, 255), unit: 'px' },
  depth: range('深度', 30, 1, 255),
  depthMode: choice('深度模式', 'random', 'random|level-based'),
  solidFrontFaces: flag('实心正面'),
  maskIncompleteBlocks: flag('蒙版不完整块'),
  ...seed,
})
config.extrude.usage = '从画布中心分块。实心正面只用于块，随机种子只在随机深度下生效。'
config.extrude.compatibility =
  'Photoshop 27.4 无法在 16 位或 32 位 RGB 智能对象上执行凸出。交接时请使用 8 位 RGB 副本。'
add('find edges', '查找边缘')
add('solarize', '曝光过度')
add('tiles', '拼贴', {
  numberOfTiles: range('拼贴数', 10, 1, 99),
  maximumOffset: range('最大位移', 10, 0, 100),
  fillEmptyAreaWith: choice(
    '填充空白',
    'background color',
    'background color|foreground color|inverse image|unaltered image',
  ),
  ...seed,
})
add('trace contour', '等高线', {
  level: range('色阶', 128, 0, 255),
  edge: choice('边缘', 'lower', 'lower|upper'),
})
add('wind', '风', {
  method: choice('方法', 'wind', 'wind|blast|stagger'),
  direction: choice('方向', 'left', 'left|right'),
})
group = '视频'
add('de-interlace', '逐行', {
  eliminate: choice('消除', 'odd lines', 'odd lines|even lines'),
  newFieldsBy: choice('创建新场', 'interpolation', 'duplication|interpolation'),
})
add('ntsc colors', 'NTSC 颜色')
group = '其他'
add('high pass', '高反差保留', { radius: radius(4) })
add('maximum', '最大值', { radius: radius(1, 500, 1) })
add('minimum', '最小值', { radius: radius(1, 500, 1) })
add('offset', '位移', {
  horizontal: range('水平', 20, -32768, 32767),
  vertical: range('垂直', 0, -32768, 32767),
  undefinedAreas: choice('边界', 'wrap around', 'wrap around|repeat edge pixels|set to transparent'),
})
add('custom', '自定', {
  scale: range('缩放', 1, 1, 9999),
  offset: range('位移', 0, -9999, 9999),
  matrix: list('卷积矩阵', 'matrix', matrix),
})
add('hsb/hsl', 'HSB / HSL', {
  inputMode: choice('输入', 'rgb', channelNames),
  rowOrder: choice('行顺序', 'hsb', channelNames),
})
group = '色调'
add('brightness/contrast', '亮度 / 对比度', {
  brightness: range('亮度', 0, -150, 150),
  contrast: range('对比度', 0, -50, 100),
  useLegacy: flag('使用旧版'),
})
add('curves', '曲线', curveControls)
add('levels', '色阶', {
  shadowInput: range('输入黑场', 0, 0, 254),
  midtoneInput: range('中间调', 1, 0.01, 9.99, 0.01),
  highlightInput: range('输入白场', 255, 1, 255),
  shadowOutput: range('输出黑场', 0, 0, 255),
  highlightOutput: range('输出白场', 255, 0, 255),
})
add('invert', '反相')
const tones = (...pairs) => Object.fromEntries(pairs.map(([k, label]) => [k, range(label, 0, -100, 100)]))
const camera = {
  ...tones(['temperature', '色温'], ['tint', '色调']),
  exposure: range('曝光', 0, -5, 5, 0.01),
  ...tones(
    ['contrast', '对比度'],
    ['highlights', '高光'],
    ['shadows', '阴影'],
    ['whites', '白色'],
    ['blacks', '黑色'],
    ['texture', '纹理'],
    ['clarity', '清晰度'],
    ['dehaze', '去除薄雾'],
    ['vibrance', '自然饱和度'],
    ['saturation', '饱和度'],
  ),
  sharpening: range('锐化', 0, 0, 150, 1, 'sharpening.amount'),
  sharpenRadius: range('锐化半径', 1, 0.5, 3, 0.1, 'sharpening.radius'),
  luminanceNoise: range('明亮度降噪', 0, 0, 100, 1, 'noiseReduction.luminance'),
  colorNoise: range('颜色降噪', 0, 0, 100, 1, 'noiseReduction.color'),
  grain: range('颗粒', 0, 0, 100, 1, 'grain.amount'),
  grainSize: range('颗粒大小', 25, 0, 100, 1, 'grain.size'),
  grainRoughness: range('颗粒粗糙度', 50, 0, 100, 1, 'grain.roughness'),
  vignette: range('晕影', 0, -100, 100, 1, 'postCropVignette.amount'),
  midpoint: range('中点', 50, 0, 100, 1, 'postCropVignette.midpoint'),
  feather: range('羽化', 50, 0, 100, 1, 'postCropVignette.feather'),
  roundness: range('圆度', 0, -100, 100, 1, 'postCropVignette.roundness'),
}
add('camera raw', 'Camera Raw 滤镜', camera)
export const filterCatalog = Object.freeze(config)
export const filterTypes = Object.keys(config)
export const filterGroups = [...new Set(Object.values(config).map((f) => f.group))]
export const filterActions = ['add', 'update', 'move', 'duplicate', 'remove', 'clear', 'stack', 'copyFrom']

function decodeParam(type, f, k, meta) {
  if (type === 'curves') {
    const channel = k === 'points' ? 'composite' : k
    return f.adjustments?.find((a) => a.channels.includes(channel))?.curve?.map(({ x, y }) => [x, y])
  }
  if (type === 'levels') return f.adjustments?.find((a) => a.channels.includes('composite'))?.[k]
  if (type === 'shear' && k === 'points') return f.shearPoints?.map(({ x, y }) => [x, y])
  let value = (meta.path || k).split('.').reduce((x, key) => x?.[key], f)
  if (value != null && meta.pixels) value = value.value
  return value != null && meta.percent ? Math.round(value * 10000000) / 100000 : value
}
export function filterValues(item, defaults = false) {
  const type = item?.type
  if (!Object.hasOwn(config, type)) return {}
  const out = {}
  for (const [k, meta] of Object.entries(config[type].params)) {
    const v = decodeParam(type, item.filter || {}, k, meta)
    if (v != null) out[k] = v
    else if (defaults) out[k] = meta.value
  }
  return out
}
function valid(v, meta) {
  if (meta.choices) check(meta.choices.includes(v), '不支持的' + meta.label)
  else if (meta.boolean) check(typeof v === 'boolean', meta.label + '应为布尔值')
  else if (meta.kind === 'curve') curveLUT(v)
  else if (meta.kind === 'matrix') {
    check(Array.isArray(v) && v.length === 25, '自定卷积需要 5 × 5 矩阵')
    for (const n of v) number(n, -999, 999, true)
  } else if (meta.kind === 'shear') {
    check(Array.isArray(v) && v.length >= 2 && v.length <= 256, '切变曲线至少需要两个控制点')
    let last = -1
    for (const p of v) {
      check(Array.isArray(p) && p.length === 2 && p[1] > last, '切变控制点按纵坐标递增')
      number(p[0], -128, 128, true)
      last = number(p[1], 0, 128, true)
    }
  } else number(v, meta.min, meta.max, meta.step === 1)
  return meta.pixels ? { value: v, units: 'Pixels' } : meta.percent ? v / 100 : v
}
function applyAdjustment(f, channel, patch) {
  const list = []
  for (const a of f.adjustments || []) {
    if (!a.channels.includes(channel)) {
      list.push(a)
      continue
    }
    if (a.channels.length > 1) list.push({ ...a, channels: a.channels.filter((c) => c !== channel) })
  }
  list.push({ ...patch, channels: [channel] })
  return { ...f, presetKind: 'custom', adjustments: list }
}
function settings(type, patch, before) {
  const def = config[type]
  check(patch == null || (typeof patch === 'object' && !Array.isArray(patch)), '滤镜选项应为键值对象')
  for (const key of Object.keys(patch || {})) check(Object.hasOwn(def.params, key), '未知的滤镜选项 ' + key)
  if (before && !Object.keys(patch || {}).length) return before.filter
  if (!Object.keys(def.params).length) return
  let f = before ? structuredClone(before.filter || {}) : def.init?.() || {}
  if (type === 'levels') {
    const a = f.adjustments?.find((a) => a.channels.includes('composite')) || {}
    const next = { ...a }
    for (const [k, meta] of Object.entries(def.params))
      next[k] = valid(patch?.[k] ?? a[k] ?? meta.value, meta)
    check(next.shadowInput < next.highlightInput, '白场必须高于黑场')
    return applyAdjustment(f, 'composite', next)
  }
  for (const [key, meta] of Object.entries(def.params)) {
    if (!Object.hasOwn(patch || {}, key) && (before || (type === 'curves' && key !== 'points'))) continue
    const v = valid(Object.hasOwn(patch || {}, key) ? patch[key] : meta.value, meta)
    if (type === 'curves') {
      f = applyAdjustment(f, key === 'points' ? 'composite' : key, { curve: v.map(([x, y]) => ({ x, y })) })
    } else if (type === 'shear' && key === 'points') {
      f.shearPoints = v.map(([x, y]) => ({ x, y }))
      f.shearStart = 0
      f.shearEnd = v.length - 1
    } else {
      const path = (meta.path || key).split('.'),
        last = path.pop()
      let obj = f
      for (const sub of path) obj = obj[sub] ??= {}
      obj[last] = v
    }
  }
  if (type === 'wave')
    check(f.wavelength.min < f.wavelength.max && f.amplitude.min < f.amplitude.max, '波长或波幅范围无效')
  if (type === 'camera raw' && (patch?.temperature != null || patch?.tint != null)) f.whiteBalance = 'Cst '
  return f
}
export function filterItem(o, before) {
  const type = o.kind ?? before?.type
  check(!before || before.type === type, '修改参数时不能改变滤镜类型')
  const def = Object.hasOwn(config, type) && config[type]
  check(def || (before && !Object.keys(o.params || {}).length), '此滤镜暂时只能保留原始选项')
  const f = before
    ? { ...before }
    : {
        type,
        name: def.label,
        hasOptions: true,
        enabled: true,
        opacity: 1,
        blendMode: 'normal',
        foregroundColor: { r: 0, g: 0, b: 0 },
        backgroundColor: { r: 255, g: 255, b: 255 },
      }
  if (before?.sourceIndex != null) f.original = before.original || before
  if (def) {
    const value = settings(type, o.params, before)
    if (value) f.filter = value
  }
  if (type === 'liquify' && o.meshData) f.filter = { ...f.filter, liquifyMesh: o.meshData }
  if (type === 'displace' && o.displacement) {
    f.displacement = o.displacement
    f.filter = { ...f.filter, displacementFile: { signature: 'txtu', path: o.displacement.name } }
  }
  if (type === 'displace') check(f.filter?.displacementFile?.path, '请选择用于置换的图像')
  if (type === 'liquify') check(f.filter?.liquifyMesh, '请指定液化网格')
  if (o.enabled != null) {
    check(typeof o.enabled === 'boolean', '显示状态无效')
    f.enabled = o.enabled
  }
  if (o.opacity != null) f.opacity = number(o.opacity, 0, 1)
  if (o.blendMode != null) {
    check(blendModes.includes(o.blendMode), '混合模式无效')
    f.blendMode = o.blendMode
  }
  if (o.foreground) f.foregroundColor = parseHex(o.foreground)
  if (o.background) f.backgroundColor = parseHex(o.background)
  return f
}
export function editLiveFilter(filter, o, source) {
  const action = o.action ?? 'add'
  check(filterActions.includes(action), '不支持的智能滤镜操作')
  check(!filter?.protected, '此稿的滤镜列表受保护')
  if (action === 'clear') return
  const previous = filter || {
    enabled: true,
    validAtPosition: true,
    maskLinked: false,
    maskEnabled: true,
    maskExtendWithWhite: true,
  }
  const list = filter?.list.slice() || []
  const result = { ...previous, list }
  if (action === 'add') {
    const at = number(o.index ?? 0, 0, list.length, true)
    list.splice(at, 0, filterItem(o))
  } else if (action === 'copyFrom') {
    check(source?.list.length && !source.protected, '请选择要复制的智能滤镜组')
    const fresh = source.list.map((f) => {
      check(Object.hasOwn(config, f.type), '包含外部滤镜，暂不能复制整组')
      const { sourceIndex, original, ...item } = f
      return item
    })
    list.unshift(...fresh)
  } else {
    check(filter, '该图层尚无智能滤镜')
    if (action === 'stack') {
      for (const key of ['enabled', 'maskEnabled', 'maskLinked', 'maskExtendWithWhite'])
        if (o[key] != null) {
          check(typeof o[key] === 'boolean', '开关参数无效')
          result[key] = o[key]
        }
    } else {
      const i = number(o.index, 0, list.length - 1, true)
      if (action === 'update') list[i] = filterItem(o, list[i])
      if (action === 'remove') list.splice(i, 1)
      if (action === 'duplicate') list.splice(i, 0, { ...list[i] })
      if (action === 'move') list.splice(number(o.to, 0, list.length - 1, true), 0, list.splice(i, 1)[0])
    }
  }
  check(list.length <= 2048, '一个智能对象最多包含 2048 个滤镜')
  return list.length ? result : undefined
}
