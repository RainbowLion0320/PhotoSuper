import { linkedCanvas } from './linked-canvas.js'
import { lightChart } from './combine-view.js'
import { lightPreview } from '../core/hdr-view.js'
import { renderPrecise } from '../core/compositor.js'
import { clamp01 } from '../core/blend.js'
import { choose, onDialogClose, showDialog } from './ui.js'
import { check } from '../core/surface.js'

const displayModes = { color: '曝光与灰度系数', clip: '标记超白与负值', stops: '伪色 · 相对 18% 灰' }
export function viewControls(initial = {}) {
  const { exposure = 0, gamma = 1, mode = 'color', clipping } = initial
  return `<section class="photoViewer lightViewer">
 <div class="photoRow"><b data-zoom>适合</b><button type="button" data-fit>适合屏幕</button><button type="button" data-actual>100%</button></div>
 <div class="photoView"><canvas tabindex="0" aria-label="浮点预览，滚轮缩放，拖动平移"></canvas></div>
 <span data-rgb>悬停查看线性 RGBA 值</span>
 <div class="lightReadout"><canvas data-chart width="320" height="68" aria-label="对数亮度分布，白线为当前曝光的白点"></canvas>
 <div class="lightSliders"><label>曝光 <input data-ev type="range" value="${exposure}" min="-32" max="32" step=".05"><output></output></label>
 <label>灰度系数 <input data-gamma type="range" value="${gamma}" min=".1" max="10" step=".01"><output></output></label></div></div>
 <div class="photoRow">${choose('显示', 'lightDisplay', displayModes, clipping ? 'clip' : mode)}
 <button type="button" data-auto>自动曝光</button><button type="button" data-reset>复位</button></div>
 <span data-view-note></span></section>`
}
function stats({ data }) {
  const histogram = new Uint32Array(256)
  let peak = -Infinity,
    lowest = Infinity,
    n = 0,
    above = 0,
    negative = 0
  for (let p = 0; p < data.length; p += 4) {
    if (!(data[p + 3] > 0)) continue
    const a = data[p],
      b = data[p + 1],
      c = data[p + 2]
    const lo = Math.min(a, b, c),
      hi = Math.max(a, b, c)
    if (lo < 0) negative++
    if (hi > 1) above++
    peak = Math.max(peak, hi)
    lowest = Math.min(lowest, lo)
    const lum = 0.2126 * a + 0.7152 * b + 0.0722 * c
    histogram[Math.floor(255 * clamp01((Math.log2(Math.max(1e-12, lum)) + 16) / 32))]++
    n++
  }
  let count = 0,
    j = 0
  for (; j < 255; j++) if ((count += histogram[j]) >= n * 0.99) break
  const gain = n && peak > 0 ? Math.min(32, Math.max(-32, 16 - ((j + 1) * 32) / 256)) : 0
  return { histogram, gain, negative, above, peak: n ? peak : 0, lowest: n ? lowest : 0 }
}
function reduced({ width, height, data }) {
  const step = Math.ceil(Math.sqrt((width * height) / 1200000))
  if (step <= 1) return
  const w = Math.ceil(width / step),
    h = Math.ceil(height / step),
    out = new Float32Array(4 * w * h)
  for (let y = 0, i = 0; y < height; y += step)
    for (let x = 0; x < width; x += step) {
      const p = (y * width + x) * 4
      for (let c = 0; c < 4; c++) out[i++] = data[p + c]
    }
  return { width: w, height: h, data: out }
}
const decimal = (x) => Number(x.toPrecision(5)).toString()
export function viewSetup(form) {
  const $ = (s) => form.querySelector(s),
    ev = $('[data-ev]'),
    gamma = $('[data-gamma]'),
    display = form.elements.lightDisplay
  const readout = $('[data-rgb]'),
    chart = $('[data-chart]'),
    hint = $('[data-view-note]')
  const canvas = $('.photoView canvas')
  let doc, pixels, small, image, summary, timer, proof
  const viewer = linkedCanvas(
    [canvas],
    { width: 1, height: 1 },
    {
      draw(ctx) {
        if (image) ctx.drawImage(image, 0, 0, pixels.width, pixels.height)
      },
      zoom(z) {
        $('[data-zoom]').textContent = Number((z * 100).toFixed(1)) + '%'
      },
      hover(i, e, u, v) {
        if (!pixels) return
        const x = Math.floor(u),
          y = Math.floor(v)
        if (x < 0 || x >= pixels.width || y < 0 || y >= pixels.height) {
          readout.textContent = '悬停查看线性 RGBA 值'
          return
        }
        const p = (y * pixels.width + x) * 4
        readout.textContent =
          x +
          ', ' +
          y +
          '　' +
          Array.from(pixels.data.subarray(p, p + 4), (v, i) => 'RGBA'[i] + ' ' + decimal(v)).join('　')
      },
    },
  )
  const settings = () => ({
    exposure: +ev.value,
    gamma: +gamma.value,
    mode: display.value === 'stops' ? 'stops' : 'color',
    clipping: display.value === 'clip',
  })
  function update(fast = false) {
    clearTimeout(timer)
    const opts = settings()
    ev.nextElementSibling.value = opts.exposure.toFixed(2) + ' EV'
    gamma.nextElementSibling.value = opts.gamma.toFixed(2)
    gamma.disabled = opts.mode === 'stops'
    hint.textContent = opts.clipping
      ? '红色为超白，蓝色为负值。标记仅用于检查。'
      : opts.mode === 'stops'
        ? '深蓝至橙红对应比 18% 灰低 8 档至高 8 档。'
        : '预览曝光与灰度系数仅改变显示，不改变像素或导出。'
    if (!pixels) return
    lightChart(chart, summary.histogram, opts.exposure)
    image = lightPreview(doc, fast && small ? small : pixels, { ...opts, proof })
    viewer.draw()
    if (fast && small) timer = setTimeout(() => update(), 180)
  }
  function load(d, p, softProof) {
    clearTimeout(timer)
    doc = d
    pixels = p
    proof = softProof
    if (!d) {
      image = summary = small = null
      viewer.draw()
      chart.getContext('2d').clearRect(0, 0, chart.width, chart.height)
      return
    }
    summary = stats(pixels)
    small = reduced(pixels)
    viewer.resize(p.width, p.height)
    viewer.focus()
    update()
    return (
      '线性范围 ' +
      decimal(summary.lowest) +
      ' 至 ' +
      decimal(summary.peak) +
      ' · 超白 ' +
      summary.above.toLocaleString() +
      ' px · 负值 ' +
      summary.negative.toLocaleString() +
      ' px'
    )
  }
  ev.oninput = gamma.oninput = () => update(true)
  display.onchange = () => update()
  $('[data-auto]').onclick = () => {
    if (summary) {
      ev.value = summary.gain
      update()
    }
  }
  $('[data-reset]').onclick = () => {
    ev.value = 0
    gamma.value = 1
    display.value = 'color'
    update()
  }
  $('[data-fit]').onclick = () => viewer.focus()
  $('[data-actual]').onclick = () => viewer.scale(1)
  onDialogClose(form, () => {
    clearTimeout(timer)
    viewer.close()
  })
  update()
  return { load, settings }
}
export function lightOptions(tab, refresh) {
  const doc = tab.doc
  check(doc.depth === 32, '32 位预览只用于 32 位文档。可在「图像 → 模式」中切换位深。')
  let view
  showDialog(
    '32 位预览选项',
    `<div class="photoPanel lightPanel lightDisplay">${viewControls(tab.lightView)}<span data-summary></span></div>`,
    '应用到此视图',
    () => {
      check(tab.doc === doc, '文档已更改，请重试')
      const o = view.settings()
      tab.lightView = !o.exposure && o.gamma === 1 && !o.clipping && o.mode === 'color' ? undefined : o
      refresh()
    },
    (form) => {
      view = viewSetup(form)
      form.querySelector('[data-summary]').textContent = view.load(doc, renderPrecise(doc), tab.proof)
    },
  )
}
export function lightScreen(tab, doc) {
  if (doc.depth === 32 && tab.lightView)
    return lightPreview(doc, renderPrecise(doc), { ...tab.lightView, proof: tab.proof })
}
