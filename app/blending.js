import { propertyPanel, slider, readSetting, toggle } from './styles-panel.js'
import { blendRange, knockoutNames, neutral, channelNumber } from '../core/layer-options.js'
import { escape, options, names } from './ui.js'

const flags = [
  ['blendInteriorElements', '将内部效果混合成组', false],
  ['blendClippedElements', '将剪贴图层混合成组', true],
  ['transparencyShapesLayer', '透明形状图层', true],
  ['layerMaskAsGlobalMask', '图层蒙版隐藏效果', false],
  ['vectorMaskAsGlobalMask', '矢量蒙版隐藏效果', false],
]
const colorNames = { RGB: ['红', '绿', '蓝'], Lab: ['明度', 'a', 'b'], CMYK: ['青', '洋红', '黄', '黑'] }
const channels = ['#ef504d', '#56b57b', '#618df4']
const track = (
  heading,
  key,
) => `<section data-track="${key}"><div class="mixCaption"><span>${heading}</span><div>${['黑色起点', '黑色终点', '白色起点', '白色终点'].map((name, i) => `${i === 2 ? '<span>–</span>' : ''}<input aria-label="${heading}${name}" type="number" min="0" max="255" data-index="${i}">`).join('')}</div></div>
<div class="mixGradient"><div class="mixShade"></div>${[0, 1, 2, 3].map((i) => `<i data-knob="${i}"></i>`).join('')}</div></section>`
export function blendingPanel({ doc, layer, apply, paint }) {
  const n = channelNumber(doc.mode),
    labels = colorNames[doc.mode] || ['灰']
  const ranges = Array.from({ length: n + 1 }, (_, channel) => {
    const { source, underlying } = blendRange(layer, channel)
    return { channel, source: source.slice(), underlying: underlying.slice() }
  })
  const set = { op: 'set', id: layer.id },
    mix = { op: 'blending', id: layer.id }
  const touched = new Set()
  const { box, q, preview } = propertyPanel({
    title: '混合选项 · ' + escape(layer.name),
    doc,
    apply,
    paint,
    step: '混合选项',
    body: `<div class="settings blendControls"><label class="mixLine"><b>混合模式</b><select name="mode">${options(Object.fromEntries(Object.entries(names).filter(([k]) => layer.children || k !== 'pass through')), layer.blendMode)}</select></label>
   ${slider('不透明度', 'opacity', layer.opacity ?? 1, 0, 100, '%', 1, 100)}
   ${slider('填充不透明度', 'fillOpacity', layer.fillOpacity ?? 1, 0, 100, '%', 1, 100)}
   <div class="mixLine"><b>通道</b>${labels.map((v, i) => toggle(v, 'c' + i, !layer.channelBlendingRestrictions?.includes(i))).join('')}<span class="grow"></span><span>挖空</span><select name="knockout">${options({ none: '无', shallow: '浅', deep: '深' }, knockoutNames[layer.knockoutDepth ?? 0])}</select></div>
   <div class="mixFlags">${flags.map(([key, name, def]) => toggle(name, key, layer[key === 'blendClippedElements' ? 'blendClippendElements' : key] ?? def)).join('')}</div>
   <div class="mixLine"><b>混合颜色带</b><select name="component">${['灰色', ...labels].map((name, i) => `<option value="${i}">${name}</option>`).join('')}</select><span class="grow"></span><button type="button" data-mix-reset>重置此通道</button></div>
   ${track('本图层', 'source')}${track('下一图层', 'underlying')}
   <small>按住 Option 或 Alt 拖动三角形可拆分滑块，创建渐变过渡。双击色带恢复默认范围。</small></div>`,
    ops: () => {
      if (touched.size) mix.blendIf = [...touched].map((i) => ranges[i])
      return [set, mix].filter((v) => Object.keys(v).length > 2)
    },
  })
  box.classList.add('blendingPanel')
  const channel = () => +q('[name=component]').value
  function draw(section, active) {
    const values = ranges[channel()][section.dataset.track]
    const gradient = section.querySelector('.mixGradient')
    const color = doc.mode === 'RGB' && channel() > 0 ? channels[channel() - 1] : '#fff'
    gradient.style.setProperty('--end', color)
    values.forEach((v, i) => {
      const f = section.querySelector('[data-index="' + i + '"]')
      if (f !== active) f.value = v
      const knob = section.querySelector('[data-knob="' + i + '"]')
      knob.style.left = v / 2.55 + '%'
      knob.classList.toggle('split', values[i ^ 1] !== v)
    })
    const [a, b, c, d] = values.map((v) => v / 2.55 + '%')
    gradient.firstElementChild.style.background = `linear-gradient(to right,#111c ${a}, transparent ${b} ${c},#111c ${d})`
  }
  function all() {
    for (const s of box.querySelectorAll('[data-track]')) draw(s)
  }
  function update(section, index, value, together = false, active = null) {
    const values = ranges[channel()][section.dataset.track]
    const first = together ? index & 2 : index,
      last = together ? first + 1 : index
    const v = Math.max(values[first - 1] ?? 0, Math.min(values[last + 1] ?? 255, Math.round(value)))
    for (let k = first; k <= last; k++) values[k] = v
    touched.add(channel())
    draw(section, active)
    preview()
  }
  q('[name=component]').onchange = all
  q('[data-mix-reset]').onclick = () => {
    ranges[channel()] = { channel: channel(), source: neutral.slice(), underlying: neutral.slice() }
    touched.add(channel())
    all()
    preview()
  }
  for (const section of box.querySelectorAll('[data-track]')) {
    const bar = section.querySelector('.mixGradient')
    const valueAt = (e) => {
      const r = bar.getBoundingClientRect()
      return ((e.clientX - r.left) * 255) / r.width
    }
    let move
    bar.onpointerdown = (e) => {
      if (e.button !== 0) return
      const v = valueAt(e)
      const values = ranges[channel()][section.dataset.track]
      let i = values.reduce((best, p, j) => (Math.abs(p - v) < Math.abs(values[best] - v) ? j : best), 0)
      const pair = values[i ^ 1] === values[i]
      if (pair && e.altKey) i = v < values[i] ? i & 2 : (i & 2) + 1
      move = { i, together: pair && !e.altKey }
      bar.setPointerCapture(e.pointerId)
      update(section, i, v, move.together)
      e.preventDefault()
    }
    bar.onpointermove = (e) => {
      if (!move || !bar.hasPointerCapture(e.pointerId)) return
      const v = valueAt(e)
      const i = move.i
      if (
        !move.together &&
        i % 2 === 0 &&
        ranges[channel()][section.dataset.track][i ^ 1] === ranges[channel()][section.dataset.track][i] &&
        v > ranges[channel()][section.dataset.track][i]
      )
        move.i = i + 1
      update(section, move.i, v, move.together)
    }
    bar.onlostpointercapture = () => {
      move = null
    }
    bar.ondblclick = () => {
      ranges[channel()][section.dataset.track] = neutral.slice()
      touched.add(channel())
      draw(section)
      preview()
    }
  }
  q('.blendControls').oninput = (e) => {
    const t = e.target
    if (t.name === 'component') return
    if (t.dataset.index != null) {
      if (t.value && t.validity.valid) update(t.closest('[data-track]'), +t.dataset.index, +t.value, false, t)
      return
    }
    const pair = readSetting(t)
    if (!pair) return
    const [key, value] = pair
    if (key === 'opacity' || key === 'fillOpacity') set[key] = value
    else if (key === 'mode') set.blendMode = value
    else if (/^c\d$/.test(key))
      mix.excludeChannels = labels.flatMap((_, i) => (q('[name=c' + i + ']').checked ? [] : [i]))
    else mix[key] = value
    preview()
  }
  q('.blendControls').onchange = (e) => {
    if (e.target.dataset.index != null) draw(e.target.closest('[data-track]'))
  }
  all()
}
