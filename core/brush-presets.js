import { readAbr } from 'ag-psd/dist/abr.js'
import { byteArrayToBase64 } from 'ag-psd'
import { check, number } from './surface.js'
import { be16, be32, unicode } from './resources.js'
import { concatBytes } from './channel-bytes.js'
import { selectionWeight } from './selection-mask.js'
import { brushSettings, brushRanges, paintModes } from './brush-settings.js'
import { brushField } from './brush-field.js'

export const defaultPresets = [
  ['硬边圆', 32, { pressureSize: true }],
  ['柔边圆', 96, { hardness: 0, spacing: 0.09, pressureSize: true }],
  ['柔边喷枪', 138, { hardness: 0, flow: 0.12, airbrush: true, pressureFlow: true, spacing: 0.08 }],
  ['铅笔', 5, { shape: 'pencil', spacing: 0.18, pressureSize: true }],
  ['扁平刷', 54, { hardness: 0.9, roundness: 0.25, angle: 35, pressureSize: true, spacing: 0.05 }],
  [
    '毛笔',
    68,
    {
      shape: 'bristle',
      roundness: 0.32,
      angleControl: 'direction',
      angle: 90,
      pressureSize: true,
      spacing: 0.04,
      grain: 0.25,
      flow: 0.82,
    },
  ],
  [
    '炭笔',
    38,
    {
      shape: 'square',
      angle: 35,
      pressureOpacity: true,
      noise: true,
      sizeJitter: 0.3,
      grain: 0.9,
      grainScale: 1.4,
      spacing: 0.07,
      angleJitter: 0.25,
    },
  ],
  [
    '粉彩',
    70,
    {
      hardness: 0.7,
      pressureSize: true,
      roundness: 0.73,
      noise: true,
      grain: 0.7,
      grainScale: 2,
      wetEdges: true,
      spacing: 0.09,
    },
  ],
  [
    '星尘',
    12,
    {
      sizeJitter: 0.93,
      scatter: 5,
      bothAxes: true,
      count: 3,
      opacityJitter: 0.35,
      spacing: 0.75,
      brightnessJitter: 0.24,
    },
  ],
  [
    '墨点',
    54,
    {
      hardness: 0.97,
      grain: 0.22,
      flow: 0.83,
      count: 4,
      scatter: 0.42,
      angleJitter: 1,
      sizeJitter: 0.89,
      opacityJitter: 0.21,
      spacing: 0.25,
      pressureSize: true,
    },
  ],
  [
    '苔藓',
    54,
    {
      shape: 'bristle',
      hardness: 0.8,
      angleJitter: 1,
      roundness: 0.53,
      sizeJitter: 0.58,
      colorJitter: 0.85,
      scatter: 0.82,
      count: 3,
      grain: 0.38,
      spacing: 0.32,
    },
  ],
  ['网点', 36, { dualSize: 0.16, dualSpacing: 1.35, dualHardness: 0.9, spacing: 1.2, roundness: 0.93 }],
].map(([name, size, brush]) => ({ name, size, brush }))
export function checkPreset(o) {
  check(o && typeof o.name === 'string' && o.name.trim() && o.name.length <= 256, '请输入预设名称')
  const size = number(o.size, 0.1, 4096)
  const brush = brushSettings(o.brush)
  return { name: o.name.trim(), size, brush }
}
export function checkLibrary(sets) {
  check(Array.isArray(sets) && sets.length <= 512, '请一次使用 512 支以内的画笔')
  return sets.map(checkPreset)
}
function tipData(w, h, a) {
  check(w * h <= 4194304 && w <= 4096 && h <= 4096, '采样笔尖过大')
  return { width: w, height: h, data: byteArrayToBase64(a) }
}
export function captureTip(canvas, sel) {
  const { x, y, width: w, height: h } = sel || { x: 0, y: 0, width: canvas.width, height: canvas.height }
  check(w * h <= 4194304 && w <= 4096 && h <= 4096, '请先选择小一些的笔尖区域')
  const p = canvas.getContext('2d').getImageData(x, y, w, h).data,
    plane = new Uint8Array(w * h)
  for (let i = 0, j = 0; i < plane.length; i++, j += 4) {
    const s = sel ? selectionWeight(sel, x + (i % w), y + Math.floor(i / w)) / 255 : 1
    const l = (p[j] * 0.299 + p[j + 1] * 0.587 + p[j + 2] * 0.114) / 255
    plane[i] = Math.round((1 - l) * s * p[j + 3])
  }
  check(
    plane.some((a) => a > 0),
    '所选区域为白色或透明，无法定义画笔',
  )
  return tipData(w, h, plane)
}
function constrain(values) {
  for (const [k, [v, lo, hi, int]] of Object.entries(brushRanges)) {
    const n = values[k]
    if (n != null) values[k] = Number.isFinite(n) ? Math.max(lo, Math.min(hi, int ? Math.round(n) : n)) : v
  }
  return values
}
export function readBrushPack(bytes) {
  check(bytes?.byteLength > 3 && bytes.byteLength <= 64 * 1024 * 1024, 'ABR 文件应小于 64 MB')
  const abr = readAbr(bytes, { totalMemoryLimit: 128 * 1024 * 1024 })
  const samples = new Map(abr.samples.map((s) => [s.id, s]))
  const used = new Set(),
    sets = [],
    warnings = new Set()
  const warn = (msg) => warnings.add(msg)
  const add = (name, diameter, brush) => {
    const size = Number.isFinite(diameter) ? Math.max(0.1, Math.min(4096, diameter)) : 32
    sets.push(
      checkPreset({
        name: (name.trim() || '笔刷 ' + (sets.length + 1)).slice(0, 256),
        size,
        brush: constrain(brush),
      }),
    )
  }
  function tip(id) {
    const s = samples.get(id)
    check(s, '找不到采样数据')
    used.add(id)
    return tipData(s.bounds.w, s.bounds.h, s.alpha)
  }
  for (const row of abr.brushes) {
    try {
      const s = row.shape,
        sh = row.shapeDynamics,
        transfer = row.transfer,
        t = row.toolOptions,
        c = row.colorDynamics
      const opts = {
        shape:
          s.type === 'computed'
            ? 'round'
            : s.type === 'sampled'
              ? 'sampled'
              : s.tipsType === 'erodible square'
                ? 'square'
                : 'bristle',
        tip: s.type === 'sampled' ? tip(s.sampledData) : undefined,
        spacing: s.spacingOn ? s.spacing : 0.09,
        angle: s.angle,
        roundness: s.roundness,
        hardness: s.hardness ?? s.tipsHardness,
        flipX: s.flipX,
        flipY: s.flipY,
        noise: row.noise,
        wetEdges: row.wetEdges,
        airbrush: row.buildUp,
        sizeJitter: sh?.sizeDynamics?.jitter,
        roundnessJitter: sh?.roundnessDynamics?.jitter,
        minSize: sh?.minimumDiameter,
        angleJitter: sh?.angleDynamics?.jitter,
        pressureSize: !!(sh?.sizeDynamics?.control === 'pen pressure' || t?.usePressureOverridesSize),
        pressureOpacity: !!(
          transfer?.opacityDynamics?.control === 'pen pressure' || t?.usePressureOverridesOpacity
        ),
        pressureFlow: transfer?.flowDynamics?.control === 'pen pressure',
        opacityJitter: transfer?.opacityDynamics?.jitter,
        flowJitter: transfer?.flowDynamics?.jitter,
        minOpacity: transfer?.opacityDynamics?.minimum,
        fade: sh?.sizeDynamics?.control === 'fade' ? sh.sizeDynamics.steps : 0,
        angleControl:
          { 'initial direction': 'initial', direction: 'direction', 'pen tilt': 'tilt', rotation: 'twist' }[
            sh?.angleDynamics?.control
          ] || 'off',
        tiltShape: sh?.brushProjection,
        scatter: row.scatter?.scatterDynamics?.jitter,
        count: row.scatter?.count,
        countJitter: row.scatter?.countDynamics?.jitter,
        bothAxes: row.scatter?.bothAxes,
        perTip: c?.perTip,
        hueJitter: c?.hue,
        saturationJitter: c?.saturation,
        brightnessJitter: c?.brightness,
        colorJitter: c?.foregroundBackground?.jitter,
        flow: t ? t.flow / 100 : undefined,
        opacity: t ? t.opacity / 100 : undefined,
        smoothing: t?.smoothing ? t.smoothingValue / 100 : 0,
        grain: row.texture?.depth,
        dualSize: row.dualBrush ? row.dualBrush.shape.size / Math.max(s.size, 1) : 0,
        dualHardness: row.dualBrush?.shape.hardness,
        dualSpacing: row.dualBrush?.spacing,
      }
      if (t?.mode && paintModes.includes(t.mode)) opts.blendMode = t.mode
      if (['tips', 'dynamic'].includes(s.type) || row.texture || row.dualBrush || row.brushPose)
        warn('毛发、磨损、双重笔尖、姿势和纹理使用近似参数')
      if (t && t.type !== 'brush') warn('仅导入笔尖和绘制参数，工具行为请单独设置')
      add([...(row.group || []), row.name].filter(Boolean).join(' / '), s.size, opts)
    } catch (err) {
      warn('已跳过一支笔刷，' + err.message)
    }
  }
  for (const [id, s] of samples) {
    if (used.has(id)) continue
    try {
      add(id, Math.max(s.bounds.w, s.bounds.h), { shape: 'sampled', tip: tip(id) })
      warn('部分采样未找到预设，保留为独立笔尖')
    } catch (err) {
      warn('已跳过采样，' + err.message)
    }
  }
  check(sets.length, '未在此 ABR 中找到可用的笔尖或笔刷')
  return { presets: checkLibrary(sets), warnings: [...warnings] }
}

// Legacy ABR v2 stores portable grayscale sampled tips and names. Keep
// the full preset alongside it as JSON for editable PhotoSuper dynamics.
export function writeBrushPack(presets) {
  const list = checkLibrary(presets)
  check(list.length, '请先选取笔尖')
  const pieces = [be16(2), be16(list.length)]
  let bytes = 4
  for (const { name, size, brush: b } of list) {
    const dim = Math.max(1, Math.min(2048, Math.round(size)))
    const corner = ['square', 'sampled', 'bristle'].includes(b.shape)
    const ct = Math.abs(Math.cos((b.angle * Math.PI) / 180)),
      st = Math.abs(Math.sin((b.angle * Math.PI) / 180))
    const w = corner ? Math.min(2048, Math.ceil(dim * (ct + st) - 1e-6)) : dim
    const h = w
    const brush = {
      shape: b.shape,
      tip: b.tip,
      angle: b.angle,
      roundness: b.roundness,
      hardness: b.hardness,
      antiAlias: b.antiAlias,
      flipX: b.flipX,
      flipY: b.flipY,
      grain: b.grain,
      texture: b.texture,
      grainScale: b.grainScale,
      noise: b.noise,
      wetEdges: b.wetEdges,
      dualSize: b.dualSize,
      dualSpacing: b.dualSpacing,
      dualHardness: b.dualHardness,
    }
    const scale = corner ? Math.min(dim, Math.max(1, w / (ct + st))) : dim
    const mask = brushField({ width: w, height: h }, { points: [[w / 2, h / 2]], size: scale, brush })
      .run()
      .plane()
    const data = concatBytes([
      be32(0),
      be16(Math.round(b.spacing * 100)),
      unicode(name),
      Uint8Array.of(+b.antiAlias),
      be16(0),
      be16(0),
      be16(h),
      be16(w),
      be32(0),
      be32(0),
      be32(h),
      be32(w),
      be16(8),
      Uint8Array.of(0),
      mask,
    ])
    pieces.push(be16(2), be32(data.length), data)
    bytes += data.length + 6
    check(bytes <= 64 * 1024 * 1024, 'ABR 导出超过 64 MB，请分批导出')
  }
  return concatBytes(pieces)
}

export function presetStroke(o, library = defaultPresets) {
  const item = library[number(o.brushPreset, 0, library.length - 1, true)]
  const { brushPreset, brushLibrary, ...other } = o
  return { ...other, size: o.size ?? item.size, brush: brushSettings({ ...item.brush, ...o.brush }) }
}
