import { z } from 'zod'
import { check } from './surface.js'

export const rawFormats =
  'dng cr2 cr3 crw nef nrw arw sr2 srf arq raf rw2 rwl orf ori pef srw mrw iiq mos 3fr fff kdc dcr dcs erf mef x3f ari gpr raw'.split(
    ' ',
  )
export const rawExtensions = rawFormats.map((ext) => '.' + ext)
export const isCameraFile = (name) =>
  rawFormats.includes(String(name).split('.').at(-1).toLowerCase()) && String(name).includes('.')
export const rawColors = {
  red: '红',
  orange: '橙',
  yellow: '黄',
  green: '绿',
  aqua: '浅绿',
  blue: '蓝',
  purple: '紫',
  magenta: '洋红',
}
export const mixGroups = { hue: '色相', saturation: '饱和度', luminance: '明亮度' }
export const rawProfiles = {
  srgb: 'sRGB',
  'display-p3': 'Display P3',
  'adobe-rgb': 'Adobe RGB',
  prophoto: 'ProPhoto RGB',
  rec2020: 'Rec. 2020',
}
export const rawBayer = {
  auto: '自动',
  rcd: 'RCD',
  ahd: 'AHD',
  ppg: 'PPG',
  'edge-aware': '边缘自适应',
  bilinear: '双线性',
  'half-size': '半尺寸',
}
export const rawBalance = { 'as-shot': '原照设置', auto: '自动', daylight: '日光' }
export const rawHighlights = { blend: '混合', clip: '裁切', neutral: '中和', reconstruct: '重建' }
export const rawTone = {
  standard: '标准',
  neutral: '中性',
  linear: '线性',
  portrait: '人像',
  landscape: '风景',
  mono: '黑白',
  film: '柔和胶片',
}
export const rawCropRatios = {
  free: '自由',
  source: '原始比例',
  '1:1': '1 : 1',
  '4:5': '4 : 5',
  '2:3': '2 : 3',
  '3:2': '3 : 2',
  '16:9': '16 : 9',
  '9:16': '9 : 16',
}
export const rawAdjustments = {
  temperature: ['色温偏移', -100, 100, 0, 1, 'IncrementalTemperature'],
  tint: ['色调', -150, 150, 0, 1, 'Tint'],
  exposure: ['曝光', -5, 5, 0, 0.01, 'Exposure2012'],
  contrast: ['对比度', -100, 100, 0, 1, 'Contrast2012'],
  highlights: ['高光', -100, 100, 0, 1, 'Highlights2012'],
  shadows: ['阴影', -100, 100, 0, 1, 'Shadows2012'],
  whites: ['白色', -100, 100, 0, 1, 'Whites2012'],
  blacks: ['黑色', -100, 100, 0, 1, 'Blacks2012'],
  texture: ['纹理', -100, 100, 0, 1, 'Texture'],
  clarity: ['清晰度', -100, 100, 0, 1, 'Clarity2012'],
  dehaze: ['去除薄雾', -100, 100, 0, 1, 'Dehaze'],
  vibrance: ['自然饱和度', -100, 100, 0, 1, 'Vibrance'],
  saturation: ['饱和度', -100, 100, 0, 1, 'Saturation'],
  darks: ['暗调', -100, 100, 0, 1, 'ParametricDarks'],
  lights: ['亮调', -100, 100, 0, 1, 'ParametricLights'],
  curveShadows: ['曲线阴影', -100, 100, 0, 1, 'ParametricShadows'],
  curveHighlights: ['曲线高光', -100, 100, 0, 1, 'ParametricHighlights'],
  sharpening: ['锐化', 0, 150, 0, 1, 'Sharpness'],
  sharpenRadius: ['半径', 0.5, 3, 1, 0.1, 'SharpenRadius'],
  sharpenDetail: ['细节', 0, 100, 25, 1, 'SharpenDetail'],
  sharpenMask: ['蒙版', 0, 100, 0, 1, 'SharpenEdgeMasking'],
  luminanceNoise: ['明亮度降噪', 0, 100, 0, 1, 'LuminanceSmoothing'],
  colorNoise: ['颜色降噪', 0, 100, 0, 1, 'ColorNoiseReduction'],
  vignette: ['晕影', -100, 100, 0, 1, 'PostCropVignetteAmount'],
  midpoint: ['中点', 0, 100, 50, 1, 'PostCropVignetteMidpoint'],
  feather: ['羽化', 0, 100, 50, 1, 'PostCropVignetteFeather'],
  roundness: ['圆度', -100, 100, 0, 1, 'PostCropVignetteRoundness'],
  grain: ['颗粒', 0, 100, 0, 1, 'GrainAmount'],
  grainSize: ['大小', 0, 100, 25, 1, 'GrainSize'],
  grainRoughness: ['粗糙度', 0, 100, 50, 1, 'GrainFrequency'],
  distortion: ['畸变', -100, 100, 0, 1, 'LensManualDistortionAmount'],
  vertical: ['垂直', -100, 100, 0, 1, 'PerspectiveVertical'],
  horizontal: ['水平', -100, 100, 0, 1, 'PerspectiveHorizontal'],
  angle: ['旋转', -45, 45, 0, 0.01, 'CropAngle'],
  scale: ['缩放', 50, 200, 100, 1, 'PerspectiveScale'],
  balance: ['平衡', -100, 100, 0, 1, 'SplitToningBalance'],
  blending: ['混合', 0, 100, 50, 1, 'ColorGradeBlending'],
}
export const zoneNames = { shadows: '阴影', midtones: '中间调', highlights: '高光', global: '全局' }
export const rawLocalControls = [
  'exposure',
  'contrast',
  'shadows',
  'highlights',
  'whites',
  'blacks',
  'saturation',
  'temperature',
  'tint',
  'texture',
  'clarity',
  'dehaze',
]
const unit = z.number().min(0).max(1)
const percent = z.number().min(-100).max(100)
const pair = z.tuple([unit, unit])
const pixel = z.number().min(0).max(255)
const curve = z
  .array(z.tuple([pixel, pixel]))
  .min(2)
  .max(64)
  .refine((a) => a.every((v, i) => !i || a[i - 1][0] < v[0]), '曲线点横坐标需依次递增')
const byKeys = (list, make) => Object.fromEntries(list.map((k) => [k, make(k)]))
const group = (names, schema) => z.strictObject(byKeys(names, () => schema.optional()))
const zone = z.strictObject({
  hue: z.number().min(0).max(360).optional(),
  saturation: percent.nonnegative().optional(),
  luminance: percent.optional(),
})
const sliders = byKeys(Object.keys(rawAdjustments), (k) => {
  const [, lo, hi] = rawAdjustments[k]
  return z.number().min(lo).max(hi).optional()
})
const local = byKeys(rawLocalControls, (k) => sliders[k])
export const rawMaskTypes = {
  linear: '线性渐变',
  radial: '径向渐变',
  brush: '画笔',
  luminance: '明亮度范围',
  color: '颜色范围',
}
export const rawMask = z
  .strictObject({
    name: z.string().trim().min(1).max(80).optional(),
    space: z.enum(['image', 'crop']).optional(),
    enabled: z.boolean().optional(),
    invert: z.boolean().optional(),
    opacity: unit.optional(),
    type: z.enum(Object.keys(rawMaskTypes)),
    feather: unit.optional(),
    line: z.tuple([unit, unit, unit, unit]).optional(),
    ellipse: z.tuple([unit, unit, unit.positive(), unit.positive()]).optional(),
    angle: z.number().min(-180).max(180).optional(),
    range: pair.refine(([a, b]) => a <= b, '明亮度范围无效').optional(),
    color: z
      .string()
      .regex(/^#[a-f0-9]{6}$/i)
      .optional(),
    tolerance: unit.optional(),
    strokes: z
      .array(
        z.strictObject({
          radius: unit.positive(),
          erase: z.boolean().optional(),
          feather: unit.optional(),
          flow: unit.optional(),
          points: z.array(pair).min(1).max(8192),
        }),
      )
      .max(256)
      .optional(),
    ...local,
  })
  .refine(
    (m) => m.type !== 'linear' || !m.line || m.line[0] !== m.line[2] || m.line[1] !== m.line[3],
    '渐变起止位置不能相同',
  )
export const rawSchema = z.strictObject({
  ...sliders,
  whiteBalance: z.enum(Object.keys(rawBalance)).optional(),
  kelvin: z.number().min(1500).max(50000).optional(),
  // Explicit red, green and blue multipliers in camera space.
  multipliers: z
    .tuple([z.number().min(0.05).max(20), z.number().min(0.05).max(20), z.number().min(0.05).max(20)])
    .optional(),
  demosaic: z.enum(Object.keys(rawBayer)).optional(),
  reconstruction: z.enum(Object.keys(rawHighlights)).optional(),
  removeCA: z.boolean().optional(),
  gainMap: z.boolean().optional(),
  fullSensor: z.boolean().optional(),
  tone: z.enum(Object.keys(rawTone)).optional(),
  autoExposure: z.boolean().optional(),
  mixer: group(Object.keys(mixGroups), group(Object.keys(rawColors), percent)).optional(),
  grade: group(Object.keys(zoneNames), zone).optional(),
  curves: group(['composite', 'red', 'green', 'blue'], curve).optional(),
  crop: z
    .tuple([unit, unit, unit, unit])
    .refine(([l, t, r, b]) => r - l >= 1 / 100000 && b - t >= 1 / 100000, '裁剪区域为空')
    .optional(),
  rotation: z.literal([0, 90, 180, 270]).optional(),
  flipX: z.boolean().optional(),
  flipY: z.boolean().optional(),
  masks: z.array(rawMask).max(32).optional(),
  profile: z.enum(Object.keys(rawProfiles)).optional(),
  depth: z.literal([8, 16, 32]).optional(),
  resolution: z.number().min(1).max(32000).optional(),
  maxSize: z.int().min(1).max(16384).optional(),
  embedOriginal: z.boolean().optional(),
})
export const rawDefaults = {
  ...byKeys(Object.keys(rawAdjustments), (k) => rawAdjustments[k][3]),
  whiteBalance: 'as-shot',
  demosaic: 'auto',
  reconstruction: 'blend',
  removeCA: false,
  gainMap: false,
  fullSensor: false,
  tone: 'standard',
  autoExposure: false,
  mixer: {},
  grade: {},
  curves: {},
  rotation: 0,
  flipX: false,
  flipY: false,
  crop: [0, 0, 1, 1],
  masks: [],
  profile: 'srgb',
  depth: 16,
  resolution: 300,
  embedOriginal: false,
}
export function validateRaw(input = {}) {
  const result = rawSchema.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw Error('显影参数 ' + issue.path.join('.') + ' · ' + issue.message)
  }
  const masks = result.data.masks || []
  let total = 0
  for (const m of masks) for (const s of m.strokes || []) total += s.points.length
  check(total <= 60000, '局部画笔采样点过多，请精简笔触')
  return result.data
}
export function rawSettings(input) {
  return {
    ...rawDefaults,
    mixer: {},
    grade: {},
    curves: {},
    crop: [0, 0, 1, 1],
    masks: [],
    ...validateRaw(input),
  }
}
export function rawChanges(input) {
  const all = validateRaw(input)
  return Object.fromEntries(
    Object.entries(all).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(rawDefaults[k])),
  )
}
export const rawProfileId = (p) => (p === 'prophoto' ? 'prophoto-rgb' : p)
export function cameraParams(o) {
  return {
    whiteBalance: o.whiteBalance,
    whiteBalanceMultipliers: o.multipliers,
    demosaic: o.demosaic,
    highlights: o.reconstruction,
    chromaticAberration: o.removeCA,
    crop: !o.fullSensor,
    colorSpace: o.profile,
    applyGainTableMap: o.gainMap,
    lumaNoiseReduction: o.luminanceNoise / 100,
    chromaNoiseReduction: o.colorNoise / 100,
  }
}
export const rawDimensions = (frame, o) => {
  const turn = (o.rotation === 90 || o.rotation === 270) !== frame.orientation >= 5
  const w = turn ? frame.height : frame.width,
    h = turn ? frame.width : frame.height
  const [left, top, right, bottom] = o.crop
  const width = Math.max(1, Math.round(w * (right - left))),
    height = Math.max(1, Math.round(h * (bottom - top)))
  const s = Math.min(1, (o.maxSize || Infinity) / Math.max(width, height))
  return {
    fullWidth: w,
    fullHeight: h,
    width: Math.max(1, Math.round(width * s)),
    height: Math.max(1, Math.round(height * s)),
  }
}
