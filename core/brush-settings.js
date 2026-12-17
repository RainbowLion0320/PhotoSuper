import { check, number, color } from './surface.js'
import { blendModes } from './blend.js'

export const paintModes = [...blendModes, 'behind', 'clear']
export const brushChoices = {
  shape: ['round', 'square', 'pencil', 'bristle', 'sampled'],
  blendMode: paintModes,
  angleControl: ['off', 'direction', 'initial', 'tilt', 'twist'],
  symmetry: ['off', 'vertical', 'horizontal', 'dual', 'diagonal', 'opposite', 'radial', 'mandala'],
}
export const brushFlags = [
  'pressureSize',
  'pressureOpacity',
  'pressureFlow',
  'flipX',
  'flipY',
  'tiltShape',
  'bothAxes',
  'noise',
  'wetEdges',
  'perTip',
  'airbrush',
  'antiAlias',
]
// [initial value, minimum, maximum, integer]. Fractions are in [0,1],
// angles in degrees. Spacing and scatter are multiples of tip diameter.
export const brushRanges = {
  opacity: [1, 0, 1],
  flow: [1, 0, 1],
  hardness: [1, 0, 1],
  spacing: [0.13, 0.01, 10],
  roundness: [1, 0.01, 1],
  angle: [0, -360, 360],
  smoothing: [0, 0, 1],
  minSize: [0.08, 0, 1],
  minOpacity: [0, 0, 1],
  sizeJitter: [0, 0, 1],
  angleJitter: [0, 0, 1],
  roundnessJitter: [0, 0, 1],
  opacityJitter: [0, 0, 1],
  flowJitter: [0, 0, 1],
  scatter: [0, 0, 10],
  count: [1, 1, 16, true],
  countJitter: [0, 0, 1],
  fade: [0, 0, 100000, true],
  hueJitter: [0, 0, 1],
  saturationJitter: [0, 0, 1],
  brightnessJitter: [0, 0, 1],
  colorJitter: [0, 0, 1],
  grain: [0, 0, 1],
  grainScale: [1, 0.1, 20],
  dualSize: [0, 0, 4],
  dualHardness: [0.8, 0, 1],
  dualSpacing: [0.5, 0.05, 5],
  segments: [6, 2, 24, true],
  axisAngle: [0, -360, 360],
  seed: [1, 0, 4294967295, true],
}
export const brushDefaults = Object.freeze(
  Object.fromEntries([
    ...Object.entries(brushChoices).map(([k, v]) => [k, v[0]]),
    ...brushFlags.map((k) => [k, ['antiAlias', 'perTip'].includes(k)]),
    ...Object.entries(brushRanges).map(([k, v]) => [k, v[0]]),
    ['background', '#ffffff'],
  ]),
)
export function brushSettings(o = {}) {
  check(o && typeof o === 'object' && !Array.isArray(o), '画笔设置格式无效')
  const b = { ...brushDefaults }
  for (const [key, v] of Object.entries(o)) {
    if (v === undefined) continue
    if (Object.hasOwn(brushRanges, key)) {
      const [, min, max, int] = brushRanges[key]
      number(v, min, max, int)
    } else if (Object.hasOwn(brushChoices, key)) check(brushChoices[key].includes(v), '未知画笔选项 ' + key)
    else if (brushFlags.includes(key)) check(typeof v === 'boolean', '画笔开关无效 ' + key)
    else if (key === 'background') color(v)
    else if (key === 'center') {
      check(Array.isArray(v) && v.length === 2, '对称中心无效')
      v.forEach((t) => number(t))
    } else if (key === 'tip' || key === 'texture') {
      const w = number(v?.width, 1, 4096, true),
        h = number(v?.height, 1, 4096, true)
      check(
        w * h <= 4194304 &&
          typeof v.data === 'string' &&
          v.data.length === 4 * Math.ceil((w * h) / 3) &&
          !/[^a-zA-Z0-9+/=]/.test(v.data),
        '画笔采样数据无效',
      )
    } else throw new Error('不支持的画笔设置 ' + key)
    b[key] = v
  }
  check(b.shape !== 'sampled' || b.tip, '缺少采样笔尖')
  return b
}
export function tipPixels(tip) {
  if (!tip) return null
  let s
  try {
    s = atob(tip.data)
  } catch {
    throw new Error('画笔采样数据格式错误')
  }
  check(s.length === tip.width * tip.height, '画笔采样尺寸与数据不符')
  const a = new Uint8Array(s.length)
  for (let i = 0; i < a.length; i++) a[i] = s.charCodeAt(i)
  return { width: tip.width, height: tip.height, alpha: a }
}
export function brushPoint(pt) {
  check(Array.isArray(pt) && pt.length >= 2 && pt.length <= 7, '笔迹点需要坐标和可选的压感、倾角、旋转、时间')
  const [x, y, p = 1, tx = 0, ty = 0, twist = 0, time = 0] = pt
  return [
    number(x),
    number(y),
    number(p, 0, 1),
    number(tx, -90, 90),
    number(ty, -90, 90),
    number(twist, -360, 360),
    number(time, 0, 1e9),
  ]
}
export const hasBrush = (o) => !!o.brush || o.points?.some?.((p) => p?.length > 2)
