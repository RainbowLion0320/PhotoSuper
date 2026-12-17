import { panelChanges } from './adjust.js'
import { propertyPanel, readSetting, toggle } from './styles-panel.js'
import { readSettings, editedAdjustment } from '../core/adjustment-edit.js'
import { processTransform, makeColorTransform } from '../core/tone.js'
import { separatedMode, processCodec } from '../core/process-pixels.js'
import { displayCanvas } from '../core/color-view.js'
import { encodeLinear } from '../core/precision.js'
import { check, surface } from '../core/surface.js'

const kind = 'color balance'
const zones = { shadows: '阴影', midtones: '中间调', highlights: '高光' }
const channels = [
  ['cyanRed', '青', '红'],
  ['magentaGreen', '洋红', '绿'],
  ['yellowBlue', '黄', '蓝'],
]
const labAxes = [
  ['magentaGreen', '绿', '红'],
  ['yellowBlue', '蓝', '黄'],
]
const colors = { 青: '#36d9e8', 红: '#ff5c62', 洋红: '#e95ace', 绿: '#61d47c', 黄: '#f1d35a', 蓝: '#5686ff' }

function strip(canvas, doc, adjustment) {
  const bitmap = surface(256, 2)
  const g = bitmap.getContext('2d'),
    frame = g.createImageData(256, 2)
  const codec = separatedMode(doc) ? processCodec(doc) : null
  const transform = codec ? processTransform(adjustment, doc, codec) : makeColorTransform(adjustment, doc)
  const out = [],
    rgb = []
  function plot(index, r, g, b, k) {
    if (codec) codec.decode(1 - r, 1 - g, 1 - b, 1 - k, rgb)
    else {
      const encoded = (v) => 255 * (doc.depth === 32 ? encodeLinear(v) : v)
      rgb[0] = encoded(r)
      rgb[1] = encoded(g)
      rgb[2] = encoded(b)
    }
    frame.data.set([rgb[0], rgb[1], rgb[2], 255], 4 * index)
  }
  for (let j = 0; j < 256; j++) {
    const x = j / 255
    const y = codec?.neutral ?? x
    plot(j, x, y, y, 1)
    transform(out, x, y, y, 1)
    plot(j + 256, ...out)
  }
  g.putImageData(frame, 0, 0)
  canvas.getContext('2d').drawImage(displayCanvas(doc, bitmap), 0, 0)
}

function control(key, left, right) {
  const hint = left + ' / ' + right
  return `<label class="balanceAxis" style="--low:${colors[left]};--high:${colors[right]}">
 <span>${left}</span>
 <input type="range" name="${key}" aria-label="${hint}" min="-100" max="100" value="0" step="1">
 <span>${right}</span>
 <input type="number" aria-label="${hint}数值" data-for="${key}" min="-100" max="100" value="0" step="1" required></label>`
}

export function balancePanel({ doc, layer, above, paint, apply }) {
  const lab = doc.mode === 'Lab'
  const axes = lab ? labAxes : channels
  const defaults = readSettings(editedAdjustment(null, { kind }, doc.mode, doc), doc.mode, doc)
  const start = layer ? readSettings(layer.adjustment, doc.mode, doc) : defaults
  const state = { ...start }
  let zone = 'midtones'
  const command = layer ? { op: 'editAdjustment', id: layer.id, kind } : { op: 'adjustment', above, kind }
  const ops = () => {
    check(!q('input:invalid'), '色彩平衡需要 −100 到 +100 之间的整数')
    const settings = Object.fromEntries(Object.entries(state).filter(([k, v]) => !layer || v !== start[k]))
    return layer && !Object.keys(settings).length ? [] : [{ ...command, settings }]
  }
  const zonesHtml = Object.entries(zones)
    .map(
      ([id, name]) =>
        `<button data-zone="${id}" aria-label="${name}"><strong>${name}</strong><small></small></button>`,
    )
    .join('')
  const description = lab
    ? '调整 a、b 两条色轴，L 保持不变'
    : doc.mode === 'CMYK'
      ? '参考色阶使用等量青、洋红、黄，黑版保持不变'
      : doc.mode === 'Grayscale'
        ? 'Photoshop 可能在重存时清空此灰度调整层'
        : ''
  const body = `<div class="balanceZones" role="group" aria-label="色调">${zonesHtml}</div>
 <div class="balanceStrip"><div><span>原色阶</span><span>调整后</span></div><canvas width="256" height="2" aria-label="参考色阶调整前后" title="点击色阶可切换色调范围"></canvas></div>
 <div class="balanceAxes">${axes.map((c) => control(...c)).join('')}</div>
 ${lab ? '' : toggle('保持明度', 'preserveLuminosity', state.preserveLuminosity)}
 ${description ? '<div class="balanceHelp">' + description + '</div>' : ''}
 <div class="balanceFoot"><button data-reset-zone>重置当前</button><button data-reset>全部重置</button></div>`
  const { box, q, preview } = propertyPanel({
    title: (layer ? '编辑' : '新建') + '色彩平衡',
    body,
    doc,
    paint,
    apply,
    ops,
  })
  box.classList.add('balancePanel')
  q('.balanceFoot').prepend(q('[name=live]').closest('label'))
  const buttons = [...box.querySelectorAll('[data-zone]')]
  const keep = q('[name=preserveLuminosity]')
  const canvas = q('canvas')
  function draw(active, changedKey) {
    const restored = changedKey?.split('.')[0]
    if (restored in zones) zone = restored
    for (const b of buttons) {
      const id = b.dataset.zone
      const values = axes.map(([key]) => state[id + '.' + key])
      b.setAttribute('aria-pressed', id === zone)
      b.querySelector('small').textContent = values.map((n) => (n > 0 ? '+' + n : n)).join('  ')
    }
    for (const [key] of axes) {
      const value = state[zone + '.' + key]
      const number = q(`[data-for="${key}"]`)
      if (active !== number) number.value = value
      q(`[name="${key}"]`).value = value
    }
    if (keep) keep.checked = state.preserveLuminosity
    const a = editedAdjustment(layer?.adjustment, { kind, settings: state }, doc.mode, doc)
    strip(canvas, doc, a)
    preview()
  }
  function select(id) {
    const field = q('input:invalid')
    if (field) {
      field.focus()
      preview()
      return
    }
    zone = id
    draw()
  }
  const change = panelChanges(box, state, draw)
  for (const b of buttons) b.onclick = () => select(b.dataset.zone)
  canvas.onclick = (e) =>
    select(Object.keys(zones)[Math.min(2, Math.floor((e.offsetX * 3) / canvas.clientWidth))])
  q('.balanceAxes').oninput = (e) => {
    const result = readSetting(e.target)
    if (!result) {
      preview()
      return
    }
    const [key, value] = result
    change({ [zone + '.' + key]: value }, e.target)
  }
  for (const label of box.querySelectorAll('.balanceAxis')) {
    label.title = '双击滑块恢复零点'
    const el = label.querySelector('[type=range]')
    el.ondblclick = () => change({ [zone + '.' + el.name]: 0 })
  }
  if (keep) keep.oninput = () => change({ preserveLuminosity: keep.checked })
  function reset(ids) {
    change(Object.fromEntries(ids.flatMap((z) => axes.map(([key]) => [z + '.' + key, 0]))))
  }
  q('[data-reset-zone]').onclick = () => reset([zone])
  q('[data-reset]').onclick = () => (lab ? reset(Object.keys(zones)) : change(defaults))
  draw()
}
