import { icon } from './icons.js'
import { escape, options } from './ui.js'
import {
  rawColors,
  rawAdjustments,
  rawCropRatios,
  rawBayer,
  rawBalance,
  rawTone,
  rawHighlights,
  rawMaskTypes,
  rawLocalControls,
  zoneNames,
  mixGroups,
} from '../core/raw-options.js'
import { pointMap } from '../core/raw-color.js'

export const tools = {
  edit: ['SlidersHorizontal', '编辑', 'E'],
  crop: ['Crop', '裁剪与几何', 'R'],
  mask: ['CircleDashed', '蒙版', 'M'],
  detail: ['Scan', '细节', 'D'],
  optics: ['Sun', '光学', 'L'],
  presets: ['Copy', '预设', 'P'],
  info: ['Info', '相机信息', ''],
}
const tint = {
  temperature: '#609cff,#b6b6b6,#ffca5c',
  tint: '#8bd375,#b6b6b6,#ec75c5',
  exposure: '#232427,#ddd',
  contrast: '#888,#161619,#fff',
  saturation: '#9c9c9c,#cc5462,#f2ab62,#7fc977,#73bfe1,#cb71cc',
  vibrance: '#908f95,#b39e60,#519da9,#ad7cc1',
  hue: '#ff5d50,#ffca42,#68c451,#4ecbd0,#5e74eb,#ba5de7,#ff5d50',
}
const palette = ['#ed6861', '#ed8f46', '#dbbd43', '#84c85d', '#4ed1ce', '#6194f4', '#a588dd', '#d56db6']
export const rawBtn = (key, label, glyph, text = '') =>
  `<button type="button" data-raw="${key}" title="${escape(label)}" aria-label="${escape(label)}">${glyph ? icon(glyph) : ''}${text}</button>`
const combo = (key, title, choices, value) =>
  `<label><span>${title}</span><select data-choice="${key}">${options(choices, String(value))}</select></label>`
const checkBox = (k, t, state) =>
  `<label class="rawCheck"><input type="checkbox" data-switch="${k}" ${state ? 'checked' : ''}>${t}</label>`
const slide = (
  key,
  value,
  [label, min, max, def = 0, step = 1],
  color,
) => `<div class="crSlide" data-param="${key}" ${tint[key] ? 'style="--track:linear-gradient(90deg,' + tint[key] + ')"' : color ? 'style="--track:linear-gradient(90deg,#555,' + color + ')"' : ''}>
 <span title="双击复位" ${color ? 'style="color:' + color + '"' : ''}>${label}</span>
 <input type="range" aria-label="${label}" min="${min}" max="${max}" step="${step}" value="${value}" data-reset="${def}">
 <input type="number" aria-label="${label}数值" min="${min}" max="${max}" step="${step}" value="${value}">
</div>`
const sliders = (o, list, prefix = '') =>
  (Array.isArray(list) ? list : list.split(' '))
    .map((key) => slide(prefix + key, o[key] ?? 0, rawAdjustments[key]))
    .join('')
const group = (id, title, body, open) =>
  `<details data-section="${id}" ${open.has(id) ? 'open' : ''}><summary>${title}</summary><div>${body}</div></details>`
export const looks = {
  original: ['原始色调', { tone: 'neutral' }],
  clean: [
    '明亮清透',
    { exposure: 0.26, shadows: 34, highlights: -34, whites: 8, blacks: -6, vibrance: 12, texture: 7 },
  ],
  soft: [
    '柔光人像',
    {
      tone: 'portrait',
      shadows: 25,
      highlights: -22,
      texture: -14,
      clarity: -8,
      temperature: 6,
      mixer: { luminance: { orange: 12 } },
    },
  ],
  land: [
    '山野风光',
    { tone: 'landscape', dehaze: 15, texture: 16, clarity: 14, shadows: 32, highlights: -40, vibrance: 13 },
  ],
  film: [
    '暖调胶片',
    {
      tone: 'film',
      temperature: 8,
      blacks: 9,
      grain: 20,
      grainRoughness: 68,
      grade: { shadows: { hue: 205, saturation: 15 }, highlights: { hue: 44, saturation: 26 } },
    },
  ],
  cool: [
    '青蓝夜景',
    {
      tone: 'neutral',
      exposure: 0.24,
      blacks: -12,
      contrast: 12,
      temperature: -7,
      grade: { midtones: { hue: 206, saturation: 20 }, highlights: { hue: 29, saturation: 14 } },
    },
  ],
  classic: [
    '黑白纪实',
    { tone: 'mono', highlights: -24, whites: 12, blacks: -16, clarity: 23, contrast: 19, grain: 12 },
  ],
  scene: ['线性光', { tone: 'linear' }],
}
export function cameraSummary(m) {
  if (!m) return ''
  const shutter =
    m.shutter > 0 ? (m.shutter < 0.5 ? '1/' + Math.round(1 / m.shutter) : +m.shutter.toFixed(3)) + ' s' : ''
  return [
    m.iso ? 'ISO ' + m.iso : '',
    m.focalLength ? +m.focalLength.toFixed(1) + ' mm' : '',
    m.aperture ? 'ƒ/' + +m.aperture.toFixed(1) : '',
    shutter,
  ]
    .filter(Boolean)
    .join('　')
}
function infoMarkup(m) {
  if (!m) return '<p>正在读取相机信息…</p>'
  const fields = [
    ['相机', m.camera || m.model],
    ['镜头', m.lens],
    ['拍摄时间', m.captureTime?.replace('T', ' ')],
    ['文件格式', m.format],
    ['传感器', m.sensorWidth + ' × ' + m.sensorHeight],
    ['有效尺寸', m.width + ' × ' + m.height],
    ['采样', m.bits && m.bits + ' 位'],
    ['滤色阵列', m.cfa?.pattern],
    ['压缩', m.compression],
    ['黑电平', m.black],
    ['白电平', m.white],
    [
      '白平衡',
      m.balance
        ?.slice(0, 3)
        .map((x) => Number(x.toFixed(3)))
        .join(' / '),
    ],
    ['镜头焦距', m.focalLength35mm ? m.focalLength35mm + ' mm 等效' : null],
    ['方向', m.orientation],
    ['曝光补偿', m.exposureBias == null ? null : +m.exposureBias.toFixed(3) + ' EV'],
    ['内嵌配置', m.embeddedProfile],
  ]
  return (
    '<dl>' +
    fields
      .filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => '<dt>' + k + '</dt><dd>' + escape(v) + '</dd>')
      .join('') +
    '</dl>' +
    (m.hasLocation ? '<p class="crCaution">原稿包含位置信息。嵌入原稿将一并保留。</p>' : '')
  )
}
function maskPane(o, state) {
  const m = o.masks[state.mask]
  return `<div class="crButtons">${Object.entries(rawMaskTypes)
    .map(([key, title]) => rawBtn('add:' + key, title, null, '+ ' + title))
    .join('')}</div>
 ${
   !m
     ? '<p>添加局部调整，在照片上拖动以设置范围。</p>'
     : `
 <div class="crButtons"><select id="rawMaskList" aria-label="当前蒙版">${o.masks.map((q, i) => `<option value="${i}" ${i === state.mask ? 'selected' : ''}>${q.enabled === false ? '○ ' : ''}${escape(q.name || rawMaskTypes[q.type] + ' ' + (i + 1))}</option>`).join('')}</select>
 ${rawBtn('copyMask', '复制蒙版', 'Copy')}${rawBtn('deleteMask', '删除蒙版', 'Trash2')}</div>
 <div class="crButtons">${checkBox('mask.enabled', '启用', m.enabled !== false)}${checkBox('mask.invert', '反相', m.invert)}${checkBox('ui.overlay', '叠加 O', state.overlay)}</div>
 ${m.type === 'luminance' ? slide('mask.range.0', m.range[0], ['下限', 0, 1, 0.2, 0.01]) + slide('mask.range.1', m.range[1], ['上限', 0, 1, 0.65, 0.01]) : ''}
 ${m.type === 'color' ? `<div class="crButtons"><input type="color" value="${m.color}" id="rawMaskColor" aria-label="蒙版颜色">在照片上吸取颜色</div>` + slide('mask.tolerance', m.tolerance ?? 0.22, ['容差', 0, 1, 0.22, 0.01]) : ''}
 ${m.type === 'radial' ? slide('mask.angle', m.angle || 0, ['旋转', -180, 180]) : ''}
 ${m.type === 'brush' ? slide('ui.radius', state.radius, ['画笔大小', 1, 100, 12]) + slide('ui.flow', state.flow, ['流量', 1, 100, 100]) + `<div class="crButtons">${checkBox('ui.erase', '擦除 · 也可按住 ⌥', state.erase)}${rawBtn('clearBrush', '清除笔触', null, '清除笔触')}</div>` : ''}
 ${slide('mask.feather', m.feather ?? 0.5, ['羽化', 0, 1, 0.5, 0.01])}
 ${slide('mask.opacity', m.opacity ?? 1, ['不透明度', 0, 1, 1, 0.01])}
 <hr>${sliders(m, rawLocalControls, 'mask.')}`
 }`
}
const channelNames = { composite: 'RGB', red: '红', green: '绿', blue: '蓝' }
export function controls(o, s, entry) {
  const { mode, sections, zone, mix, channel } = s
  const section = (id, name, text) => group(id, name, text, sections)
  const custom = !!o.multipliers
  const b = rawBtn
  switch (mode) {
    case 'edit':
      return `<div class="crButtons crRecipe">
    <select data-choice="tone" aria-label="配置文件">${options(rawTone, o.tone)}</select>
    <button data-raw="auto" aria-pressed="${o.autoExposure}">自动</button><button data-raw="mono" aria-pressed="${o.tone === 'mono'}">黑白</button></div>
    ${section('light', '光线', sliders(o, 'exposure contrast highlights shadows whites blacks'))}
    ${section(
      'color',
      '颜色',
      combo(
        'whiteBalance',
        '白平衡',
        custom ? { ...rawBalance, custom: '通道倍率' } : rawBalance,
        custom ? 'custom' : o.whiteBalance,
      ) +
        `<label><span>色温 K</span><input type="number" id="rawKelvin" min="1500" max="50000" step="10" value="${o.kelvin || ''}" placeholder="${entry.kelvin ? '约 ' + entry.kelvin : '原照'}"></label>` +
        sliders(o, 'temperature tint vibrance saturation'),
    )}
    ${section('presence', '效果', sliders(o, 'texture clarity dehaze vignette midpoint feather roundness grain grainSize grainRoughness'))}
    ${section(
      'curve',
      '曲线',
      `<div class="crButtons"><select data-choice="ui.channel" aria-label="曲线通道">${options(channelNames, channel)}</select>${b('clearCurve', '重置曲线', 'RotateCcw')}</div>
    <canvas id="rawCurve" width="512" height="380" aria-label="点曲线"></canvas><p>单击添加点，拖动调整，右键移除。</p>` +
        sliders(o, 'curveHighlights lights darks curveShadows'),
    )}
    ${section(
      'mix',
      '混色器',
      combo('ui.mix', '调整', mixGroups, mix) +
        Object.entries(rawColors)
          .map(([name, title], i) =>
            slide('mixer.' + mix + '.' + name, o.mixer[mix]?.[name] || 0, [title, -100, 100], palette[i]),
          )
          .join(''),
    )}
    ${section(
      'grade',
      '颜色分级',
      combo('ui.zone', '色调范围', zoneNames, zone) +
        '<div id="rawWheel" aria-label="颜色分级色轮"><i></i></div>' +
        [
          ['hue', '色相', 0, 360],
          ['saturation', '饱和度', 0, 100],
          ['luminance', '明度', -100, 100],
        ]
          .map(([k, title, min, max]) =>
            slide('grade.' + zone + '.' + k, o.grade[zone]?.[k] || 0, [title, min, max]),
          )
          .join('') +
        sliders(o, 'blending balance'),
    )}`
    case 'crop':
      return `<div class="crInner">
   <div class="crButtons">${b('left', '逆时针旋转', 'RotateCcw')}${b('right', '顺时针旋转', 'RotateCw')}${b('flipX', '水平翻转', 'FlipHorizontal2')}${b('flipY', '垂直翻转', 'FlipVertical2')}${b('clearCrop', '重置裁剪和旋转', null, '复位')}</div>
   ${combo('ui.ratio', '宽高比', rawCropRatios, s.ratio)}
   <p>拖动框线或角点裁剪，拖动框内可移动。按 Enter 确认。</p>
   ${sliders(o, 'angle vertical horizontal distortion scale')}
   <div class="crButtons">${b('fitCrop', '自动裁去空白', null, '裁去空白')}${b('cropEnd', '完成裁剪', 'Check', '完成裁剪')}</div></div>`
    case 'mask':
      return '<div class="crInner">' + maskPane(o, s) + '</div>'
    case 'detail':
      return `<div class="crInner">${combo('demosaic', '去马赛克', rawBayer, o.demosaic)}
   ${combo('reconstruction', '高光处理', rawHighlights, o.reconstruction)}<hr>${sliders(o, 'sharpening sharpenRadius sharpenDetail sharpenMask')}<hr>${sliders(o, 'luminanceNoise colorNoise')}
   <p>选用精细预览以全尺寸解码传感器数据。预览会按屏幕尺寸缩放。</p>${checkBox('ui.fine', '精细预览', s.fine)}</div>`
    case 'optics':
      return `<div class="crInner">
   ${checkBox('removeCA', '移去色差', o.removeCA)}
   ${checkBox('fullSensor', '保留传感器边缘', o.fullSensor)}
   ${checkBox('gainMap', '使用 DNG 增益表（如有）', o.gainMap)}
   ${sliders(o, 'distortion vignette midpoint feather roundness')}
   <hr><p>${escape(entry.dcpName || '相机配置使用文件或内置数据库。')}</p><div class="crButtons">${b('dcp', '载入 DCP 配置', 'FolderOpen', '载入 DCP')}${entry.dcp ? b('noDcp', '移除 DCP', null, '移除') : ''}</div></div>`
    case 'presets':
      return `<div class="crInner"><div class="crLooks">${Object.entries(looks)
        .map(([key, [name]]) => b('look:' + key, name, null, name))
        .join('')}</div>
    <p>预设替换全局调色，并保留原有的裁剪、蒙版和相机解码选项。</p>
    <hr><div class="crButtons">${b('loadXmp', '导入 XMP', 'FolderOpen', '导入 XMP')}${b('saveXmp', '保存 XMP', 'Download', '保存 XMP')}</div>
    ${b('embeddedXmp', '读取相机文件内的显影参数', null, '读取内嵌 XMP')}
    <p>可用参数会应用到当前照片，未识别的字段会列出提示。</p><hr>
    ${b('loadJson', '读取 PhotoSuper 显影 JSON', null, '导入 JSON')}${b('saveJson', '导出 CLI 和 MCP 通用显影参数', null, '导出 JSON')}</div>`
    case 'info':
      return (
        '<div class="crInner">' +
        infoMarkup(entry.info) +
        (entry.warnings || []).map((t) => '<p>' + escape(t) + '</p>').join('') +
        (entry.original
          ? b('original', '提取原始相机文件', 'Download', '提取原稿') +
            (entry.dcp ? b('saveDcp', '提取 DCP 颜色配置', null, '提取 DCP') : '')
          : '') +
        '</div>'
      )
  }
}
export function drawColorWheel(el, zone = {}) {
  if (!el) return
  const a = ((zone.hue || 0) * Math.PI) / 180,
    s = (zone.saturation || 0) * 0.5
  el.firstChild.style.left = 50 + Math.cos(a) * s + '%'
  el.firstChild.style.top = 50 - Math.sin(a) * s + '%'
}
export function drawCurve(el, points, channel) {
  if (!el) return
  const { width: w, height: h } = el,
    g = el.getContext('2d'),
    list = points || [
      [0, 0],
      [255, 255],
    ]
  g.clearRect(0, 0, w, h)
  g.lineWidth = 2
  g.strokeStyle = '#45464b'
  g.beginPath()
  for (let i = 0; i <= 4; i++) {
    g.moveTo((i * w) / 4, 0)
    g.lineTo((i * w) / 4, h)
    g.moveTo(0, (i * h) / 4)
    g.lineTo(w, (i * h) / 4)
  }
  g.stroke()
  g.strokeStyle = { red: '#fc8071', green: '#84d689', blue: '#85abff' }[channel] || '#d4dae4'
  g.lineWidth = 3
  const fn = pointMap(list)
  g.beginPath()
  for (let i = 0; i <= w; i += 2) g.lineTo(i, h * (1 - fn(i / w)))
  g.stroke()
  for (const [x, y] of list) {
    g.beginPath()
    g.arc((x * w) / 255, h * (1 - y / 255), 7, 0, 2 * Math.PI)
    g.fillStyle = '#1a1b1d'
    g.fill()
    g.stroke()
  }
}
