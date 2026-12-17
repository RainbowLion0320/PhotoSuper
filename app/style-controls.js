import { choose, field, escape, options } from './ui.js'
import { icon } from './icons.js'
import { slider, toggle } from './styles-panel.js'
import { gradientMethods, gradientStyles, rampCanvas } from './gradient-panel.js'
import { thumbnail } from './pattern-panel.js'
import { blendNames } from '../core/blend.js'
import { hexColor } from '../core/colors.js'
import { paintInfo } from '../core/shape-edit.js'
import { glowFade, stylePaintInfo } from '../core/style-paint.js'
import { contourPresets } from '../core/style-contour.js'
import { drawContour } from './style-contour.js'

const { dissolve, ...modes } = blendNames
const unit = (name, key, value, limit = 100, min = 0) =>
  slider(name, key, value ?? 0, min, limit, '%', 1, 100)
const px = (name, key, value, max) => slider(name, key, value?.value ?? 0, 0, max, 'px', 0.1)
const section = (title, ...items) => `<section class="fxBlock"><h4>${title}</h4>${items.join('')}</section>`
const line = (...items) => `<div class="fxParamRow">${items.join('')}</div>`
const bool = (label, key, v) => toggle(label, key, !!v)
const color = (label, key, value) => field(label, key, hexColor(value), 'color')
const gradient = (g) =>
  `<label class="field"><span>渐变</span><button title="编辑色标、透明度、杂色与预设" data-open-ramp><canvas width="450" height="12" class="checked"></canvas>${icon('ChevronDown', 13)}</button></label>`
const curve = (label, key, c, anti, aa) =>
  line(
    `<span>${label}</span><button class="fxContour" data-curve="${key}" title="编辑${label}"><canvas width="84" height="84"></canvas><span>${escape(c?.name?.split('=').at(-1) === 'Linear' ? '直线' : c?.name?.split('=').at(-1) || '直线')}</span>${icon('ChevronDown', 12)}</button>`,
    bool('消除锯齿', anti, aa),
  )
const inputMode = (e, label = '混合模式', key = 'blendMode', c, ck) =>
  line(
    `<span>${label}</span><select name="${key}" aria-label="${label}">${options(modes, e[key])}</select>`,
    c ? field(label + '颜色', ck, hexColor(c), 'color').replace('class="field"', 'class="fxTint"') : '',
  )
export const gradientData = (f) => {
  if (!f) return
  const { name, noise, stops, opacityStops, smoothness, method } = paintInfo(f).gradient
  return { name, noise, stops, opacityStops, smoothness, method }
}
const angle = (e, doc, global = false) => {
  const v = global && e.useGlobalLight ? (doc.globalAngle ?? 120) : (e.angle ?? 0)
  return `<div class="fxDirection"><button title="拖动调整角度" data-angle style="--deg:${-v}deg"><i></i></button><div>${slider('角度', 'angle', v, -360, 360, '°')}${global ? bool('使用全局光', 'useGlobalLight', e.useGlobalLight) : ''}</div></div>`
}
function pattern(doc, info, texture = false) {
  const patterns = doc.patterns || []
  if (!patterns.length) return '<button class="outlined" data-pat>导入 PAT 图案…</button>'
  const i = patterns.findIndex((p) => p.id === info.patternId)
  const labels = Object.fromEntries(patterns.map((p) => [p.id, p.name]))
  const c = [
    line(
      `<canvas class="fxSwatch checked" width="80" height="80"></canvas>`,
      `<select name="patternId" aria-label="图案">${options(labels, patterns[i]?.id)}</select><button class="outlined" data-pat>导入…</button>`,
    ),
  ]
  if (!texture) c.push(angle(info, doc))
  c.push(unit('缩放', 'scale', info.scale ?? 1, 1000, 1))
  c.push(
    line(
      bool('链接到图层', 'align', info.align !== false),
      '<button class="outlined" data-origin>贴紧原点</button>',
    ),
  )
  c.push(slider('水平偏移', 'phaseX', info.phaseX ?? 0, -doc.width, doc.width, 'px', 0.1))
  c.push(slider('垂直偏移', 'phaseY', info.phaseY ?? 0, -doc.height, doc.height, 'px', 0.1))
  return c.join('')
}
function rampControls(doc, info, stroke) {
  const choices = stroke ? { ...gradientStyles, shapeburst: '形状迸发' } : gradientStyles
  return [
    gradient(),
    choose('样式', 'style', choices, info.style),
    line(
      bool('反向', 'reverse', info.reverse),
      bool('仿色', 'dither', info.dither),
      bool('与图层对齐', 'align', info.align !== false),
    ),
    info.style === 'shapeburst' ? '' : angle(info, doc),
    unit('缩放', 'scale', info.scale ?? 1, 1000, 1),
    choose('方法', 'method', gradientMethods, info.method ?? 'classic'),
    info.style === 'shapeburst'
      ? ''
      : `<details><summary>位置</summary>${unit('水平偏移', 'offsetX', info.offsetX, 200, -200)}${unit('垂直偏移', 'offsetY', info.offsetY, 200, -200)}<button class="outlined" data-center>复位到中心</button></details>`,
  ].join('')
}
function glowRamp(e, p, original) {
  const stops = original?.gradient?.opacityStops
  const restore = stops?.length >= 2 && stops.length <= 256
  const fade =
    e.gradient?.type === 'noise'
      ? ''
      : choose(
          '透明度标记',
          'fade',
          {
            out: '渐隐至透明',
            in: '从透明渐显',
            opaque: '全程不透明',
            custom: '自定…',
            ...(restore ? { restore: '恢复原有标记' } : {}),
          },
          glowFade(e.gradient),
        )
  return gradient() + fade + choose('插值方式', 'method', gradientMethods, p.method ?? 'classic')
}
export function renderStyleControls(pane, e, kind, doc, original) {
  const glow = kind === 'innerGlow' || kind === 'outerGlow',
    shadow = kind === 'dropShadow' || kind === 'innerShadow'
  const stroke = kind === 'stroke',
    bevel = kind === 'bevel'
  const p = stylePaintInfo(e, kind)
  const fillType = stroke ? e.fillType : e.gradient ? 'gradient' : e.pattern ? 'pattern' : 'color'
  const showColor = fillType === 'color' && !bevel && kind !== 'patternOverlay'
  const mode = inputMode(e, '混合模式', 'blendMode', showColor && !stroke && !glow ? e.color : null, 'color')
  const opacity = unit('不透明度', 'opacity', e.opacity ?? 1)
  const size = px('大小', 'size', e.size, 500)
  const controls = []
  if (bevel) {
    const styles = {
      'outer bevel': '外斜面',
      'inner bevel': '内斜面',
      emboss: '浮雕',
      'pillow emboss': '枕状浮雕',
      'stroke emboss': '描边浮雕',
    }
    controls.push(
      section(
        '结构',
        choose('样式', 'bevelStyle', styles, e.style),
        choose(
          '方法',
          'technique',
          { smooth: '平滑', 'chisel hard': '雕刻清晰', 'chisel soft': '雕刻柔和' },
          e.technique,
        ),
        unit('深度', 'strength', e.strength, 1000, 1),
        choose('方向', 'direction', { up: '上', down: '下' }, e.direction),
        size,
        px('柔化', 'soften', e.soften, 16),
      ),
    )
    controls.push(
      section(
        '阴影',
        angle(e, doc, true),
        slider('高度', 'altitude', e.useGlobalLight ? (doc.globalAltitude ?? 30) : e.altitude, 0, 90, '°'),
        curve('光泽等高线', 'contour', e.contour, 'antialiasGloss', e.antialiasGloss),
        inputMode(e, '高光模式', 'highlightBlendMode', e.highlightColor, 'highlightColor'),
        unit('不透明度', 'highlightOpacity', e.highlightOpacity),
        inputMode(e, '阴影模式', 'shadowBlendMode', e.shadowColor, 'shadowColor'),
        unit('不透明度', 'shadowOpacity', e.shadowOpacity),
      ),
    )
    controls.push(
      section(
        bool('等高线', 'useShape', e.useShape),
        e.useShape
          ? curve('形状', 'shapeContour', e.shapeContour, 'antialiased', e.antialiased) +
              unit('范围', 'range', e.range ?? 0.5)
          : '',
      ),
    )
    controls.push(
      section(
        bool('纹理', 'useTexture', e.useTexture),
        e.useTexture
          ? pattern(doc, p, true) +
              unit('深度', 'textureDepth', e.textureDepth ?? 1, 1000, -1000) +
              bool('反相', 'textureInvert', e.textureInvert)
          : !doc.patterns?.length
            ? '<button class="outlined" data-pat>导入 PAT 图案…</button>'
            : '',
      ),
    )
  } else if (shadow) {
    controls.push(
      section(
        '结构',
        mode,
        opacity,
        angle(e, doc, true),
        px('距离', 'distance', e.distance, 1000),
        slider(kind === 'dropShadow' ? '扩展' : '阻塞', 'spread', e.choke?.value ?? 0, 0, 100, '%'),
        size,
      ),
    )
    controls.push(
      section(
        '品质',
        curve('等高线', 'contour', e.contour, 'antialiased', e.antialiased),
        unit('杂色', 'noise', e.noise),
        kind === 'dropShadow' ? bool('图层挖空投影', 'layerConceals', e.layerConceals !== false) : '',
      ),
    )
  } else if (stroke || glow) {
    const fills = { color: '颜色', gradient: '渐变', ...(stroke ? { pattern: '图案' } : {}) }
    if (stroke)
      controls.push(
        section(
          '结构',
          size,
          choose('位置', 'position', { outside: '外部', inside: '内部', center: '居中' }, e.position),
          mode,
          opacity,
          bool('叠印', 'overprint', e.overprint),
        ),
      )
    else controls.push(section('结构', mode, opacity, unit('杂色', 'noise', e.noise)))
    controls.push(
      section(
        '填充',
        choose('填充类型', 'paintType', fills, fillType),
        showColor
          ? color('颜色', 'color', e.color)
          : fillType === 'pattern'
            ? pattern(doc, p)
            : glow
              ? glowRamp(e, p, original)
              : rampControls(doc, p, true),
      ),
    )
    if (glow)
      controls.push(
        section(
          '图素',
          choose('方法', 'technique', { softer: '较柔软', precise: '精确' }, e.technique),
          kind === 'innerGlow' ? choose('源', 'source', { center: '居中', edge: '边缘' }, e.source) : '',
          slider(kind === 'outerGlow' ? '扩展' : '阻塞', 'spread', e.choke?.value ?? 0, 0, 100, '%'),
          size,
        ),
        section(
          '品质',
          curve('等高线', 'contour', e.contour, 'antialiased', e.antialiased),
          unit('范围', 'range', e.range),
          unit('抖动', 'jitter', e.jitter),
        ),
      )
  } else if (kind === 'satin') {
    controls.push(
      section(
        '结构',
        mode,
        opacity,
        angle(e, doc),
        slider('距离', 'distance', Math.max(1, e.distance?.value ?? 1), 1, 1000, 'px', 0.1),
        size,
        curve('等高线', 'contour', e.contour, 'antialiased', e.antialiased),
        bool('反相', 'invert', e.invert),
      ),
    )
  } else {
    controls.push(section('混合', mode, opacity))
    if (kind === 'gradientOverlay') controls.push(section('渐变', rampControls(doc, p, false)))
    if (kind === 'patternOverlay') controls.push(section('图案', pattern(doc, p)))
  }
  pane.innerHTML = controls.join('')
  for (const el of pane.querySelectorAll('[data-curve]'))
    drawContour(el.querySelector('canvas'), e[el.dataset.curve] ?? contourPresets['直线'])
  const ramp = pane.querySelector('[data-open-ramp] canvas')
  if (ramp && e.gradient)
    rampCanvas(ramp, { ...gradientData(e.gradient), method: p.method ?? 'classic' }, p.reverse)
  const swatch = pane.querySelector('.fxSwatch')
  if (swatch) thumbnail(swatch, doc.patterns.find((v) => v.id === p.patternId) ?? doc.patterns[0])
}
