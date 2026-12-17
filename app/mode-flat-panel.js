import { choose, field } from './ui.js'
import { loadAct } from './table-panel.js'
import { flatMode } from '../core/mode-flat.js'
import { tableInfo, currentTable } from '../core/color-table.js'

const palettes = {
  adaptive: '局部 · 自适应',
  perceptual: '局部 · 可感知',
  selective: '局部 · 可选',
  exact: '精确',
  uniform: '统一',
  gray: '灰度阶',
  web: 'Web 安全色',
  custom: '自定颜色表',
}
const dither = { none: '无', diffusion: '扩散', pattern: '图案', noise: '杂色' }
const screens = {
  threshold: '阈值',
  diffusion: '扩散仿色',
  pattern: '图案仿色',
  noise: '杂色仿色',
  halftone: '半调网屏',
  custom: '自定图案',
}
const shapes = {
  round: '圆形',
  diamond: '菱形',
  ellipse: '椭圆形',
  line: '直线',
  square: '方形',
  cross: '十字线',
}
const tick = (name, label, on = false) =>
  `<label><input type="checkbox" name="${name}" ${on ? 'checked' : ''}>${label}</label>`
const num = (k, title, n, min, max, step = 1) =>
  field(title, k, n, 'number', `min="${min}" max="${max}" step="${step}"`)
export function flatControls(d) {
  const patterns = Object.fromEntries((d.patterns || []).map((p) => [p.id, p.name]))
  return `<div class="modeFields" data-indexed hidden>
  ${choose('调色板', 'paletteMethod', palettes, 'adaptive')}
  <div class="proofLoad"><span class="note" data-table-name></span><button type="button" data-import-act>载入 ACT…</button><input hidden type="file" accept=".act" data-act></div>
  <div class="modeGrid">${num('colors', '颜色数', 256, 2, 256)}${num('amount', '数量 %', 100, 0, 100)}</div>
  ${choose('仿色', 'dithering', dither, 'diffusion')}
  ${choose('强制颜色', 'forced', { none: '无', bw: '黑白', primaries: '黑白与六基色' }, 'none')}
  <div class="modeChecks">${tick('transparency', '透明度', true)}${tick('preserveExact', '保留精确颜色', true)}</div>
  <div class="modeGrid">${num('cutoff', '透明阈值', 128, 0, 255)}${field('杂边', 'matte', '#ffffff', 'color')}</div>
  <div class="swatchStrip" data-samples></div>
 </div>
 <div class="modeFields" data-bitmap hidden>
  ${choose('使用', 'screen', { ...screens, ...(!Object.keys(patterns).length ? { custom: '自定图案 · 先定义图案' } : {}) }, 'diffusion')}
  ${num('threshold', '色阶阈值', 128, 0, 255)}
  <div class="modeGrid">${num('frequency', '线/英寸', Math.max(1, Math.min(53, Math.round((d.resolution || 72) / 5))), 0.01, 10000, 'any')}${num('screenAngle', '角度 °', 45, -360, 360, 'any')}</div>
  ${choose('网点形状', 'screenShape', shapes, 'round')}
  ${choose('图案', 'patternId', patterns, d.activePattern ?? d.patterns?.at(-1)?.id)}
  ${num('patternScale', '缩放 %', 100, 1, 10000)}
  ${tick('dropChannels', '移除副本中的 ' + (d.plates?.length || 0) + ' 个附加通道')}
 </div>`
}
export function flatSettings(d, el, schedule, condition) {
  const f = el.elements,
    q = (s) => el.querySelector(s)
  let custom = d.mode === 'Indexed' ? tableInfo(currentTable(d)) : null
  let forced = false,
    savedCopy = false,
    savedFlatten = false
  const file = q('[data-act]')
  q('[data-import-act]').onclick = () => file.click()
  file.onchange = async () => {
    const item = file.files[0]
    file.value = ''
    if (!item) return
    try {
      custom = await loadAct(item)
      f.paletteMethod.value = 'custom'
      schedule(0)
    } catch (e) {
      q('#formerror').textContent = e.message
    }
  }
  function show(mode) {
    const indexed = mode === 'Indexed',
      bitmap = mode === 'Bitmap',
      multi = mode === 'Multichannel'
    const required = flatMode(mode) || (mode === 'Duotone' && d.mode !== 'Duotone')
    if (required && !forced) {
      savedCopy = f.copy.checked
      savedFlatten = f.flatten.checked
      f.flatten.checked = f.copy.checked = true
    } else if (!required && forced) {
      f.flatten.checked = savedFlatten
      f.copy.checked = savedCopy
    }
    forced = required
    f.flatten.disabled = required
    q('[data-indexed]').hidden = !indexed
    q('[data-bitmap]').hidden = !bitmap
    q('[data-source]').hidden = d.mode !== 'Multichannel' || multi
    f.channels.disabled = q('[data-source]').hidden
    const method = f.paletteMethod.value
    condition('colors', indexed && !['custom', 'web'].includes(method))
    condition('forced', indexed && ['adaptive', 'perceptual', 'selective', 'exact'].includes(method))
    condition('amount', indexed && f.dithering.value !== 'none')
    condition('cutoff', indexed && f.transparency.checked)
    condition('threshold', bitmap && f.screen.value === 'threshold')
    condition('dropChannels', bitmap && !!d.plates?.length)
    for (const key of ['screenShape', 'screenAngle', 'frequency'])
      condition(key, bitmap && f.screen.value === 'halftone')
    for (const key of ['patternId', 'patternScale']) condition(key, bitmap && f.screen.value === 'custom')
    q('[data-table-name]').textContent =
      method === 'custom' ? (custom ? custom.colors.length + ' 色' : '请载入颜色表') : '最多 256 色'
    q('[data-samples]').replaceChildren()
    return required
  }
  function add(o, notes) {
    if (o.mode === 'Indexed') {
      const method = (o.paletteMethod = f.paletteMethod.value)
      if (!f.colors.disabled) o.colors = f.colors.valueAsNumber
      if (!f.amount.disabled) o.amount = f.amount.valueAsNumber / 100
      if (!f.cutoff.disabled) o.threshold = f.cutoff.valueAsNumber
      if (method === 'custom' && custom) {
        o.palette = custom.colors
        if (custom.transparent != null) o.transparent = custom.transparent
      }
      if (!f.forced.disabled && f.forced.value !== 'none') {
        o.forced = ['#000000', '#ffffff']
        if (f.forced.value === 'primaries')
          o.forced.push('#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff')
      }
      o.dithering = f.dithering.value
      o.preserveExact = f.preserveExact.checked
      o.transparency = f.transparency.checked
      o.matte = f.matte.value
      notes.push('只保留一个透明索引，半透明像素按杂边颜色合成。')
    }
    if (o.mode === 'Bitmap') {
      o.dithering = f.screen.value
      if (o.dithering === 'threshold') o.threshold = f.threshold.valueAsNumber
      if (o.dithering === 'halftone')
        Object.assign(o, {
          frequency: f.frequency.valueAsNumber,
          screenAngle: f.screenAngle.valueAsNumber,
          screenShape: f.screenShape.value,
        })
      if (o.dithering === 'custom')
        Object.assign(o, { patternId: f.patternId.value, patternScale: f.patternScale.valueAsNumber / 100 })
      if (d.plates?.length) o.dropChannels = f.dropChannels.checked
      notes.splice(0, notes.length, '位图副本只保留一个黑白通道，透明区域合成到白底。')
    }
    if (o.mode === 'Multichannel') notes.push('在通道面板中逐版查看。合成预览显示第一张色版。')
    return o
  }
  function swatches(doc) {
    if (doc.mode !== 'Indexed') return
    const div = q('[data-samples]')
    div.replaceChildren()
    const { colors, transparent } = tableInfo(currentTable(doc))
    for (const [index, c] of colors.entries()) {
      const s = document.createElement('span')
      s.style.backgroundColor = c
      if (index === transparent) s.className = 'clearIndex'
      s.title = '#' + index + ' · ' + c
      div.append(s)
    }
    q('[data-table-name]').textContent =
      colors.length + ' 色' + (transparent != null ? ' · 透明 #' + transparent : '')
  }
  return { show, add, swatches }
}
