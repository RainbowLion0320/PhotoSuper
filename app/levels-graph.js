import { levelKeys } from '../core/curve-record.js'
import { plotHistogram } from '../core/histogram-plot.js'
const names = ['输入黑场', '输入白场', '输出黑场', '输出白场', '中间调']
const handle = (i) =>
  `<button data-slider="${i}" aria-label="${names[i]}" title="${names[i]}" role="slider"></button>`
const fields = (...ids) =>
  ids
    .map(
      (i) =>
        `<input type="number" data-index="${i}" aria-label="${names[i]}" title="${names[i]}" step="${i === 4 ? 0.01 : 1}">`,
    )
    .join('')
export const levelsBody = `<div class="levelInputs">
  <div class="levelLabel"><span>输入色阶</span><output></output></div>
  <canvas class="hist" width="640" height="246" aria-label="色阶直方图"></canvas>
  <div class="levelBar" data-input>${handle(0)}${handle(4)}${handle(1)}</div>
  <div class="toneLine">${fields(0, 4, 1)}</div>
  <div class="levelLabel"><span>输出色阶</span></div>
  <div class="toneRamp"></div>
  <div class="levelBar" data-output>${handle(2)}${handle(3)}</div>
  <div class="toneLine">${fields(2, 3)}</div>
 </div>`
const clip = (x, a, b) => Math.min(b, Math.max(a, x))
export function levelsGraph(h) {
  const { q } = h,
    c = q('canvas')
  const controls = levelKeys.map((key, i) => ({
    key,
    field: q('[data-index="' + i + '"]'),
    slider: q('[data-slider="' + i + '"]'),
  }))
  const limits = (i, row) => (i === 4 ? [0.01, 9.99] : [i === 1 ? row[0] + 1 : 0, i === 0 ? row[1] - 1 : 255])
  function draw() {
    const row = h.row(),
      key = h.key()
    const [lo, hi, black, white, gamma] = row
    const bins = h.data()?.table[key]
    const ctx = c.getContext('2d')
    ctx.clearRect(0, 0, c.width, c.height)
    let range
    if (lo || hi !== 255) range = [lo, hi]
    if (bins) {
      plotHistogram(ctx, c.width, c.height, [bins], { range })
      const a = bins.bins
      let low = 0,
        high = 0
      for (let i = 0; i <= lo; i++) low += a[i]
      for (let i = hi; i <= 255; i++) high += a[i]
      const pct = (n) => (bins.count ? ((100 * n) / bins.count).toFixed(2) + '%' : '—')
      q('output').textContent = '黑场 ' + pct(low) + '　白场 ' + pct(high)
    }
    controls.forEach(({ field, slider, key: k }, i) => {
      const [min, max] = limits(i, row)
      field.min = min
      field.max = max
      field.dataset.for = key + '.' + k
      const value = i === 4 ? row[i].toFixed(2) : String(row[i])
      if (document.activeElement !== field) field.value = value
      slider.setAttribute('aria-valuemin', min)
      slider.setAttribute('aria-valuemax', max)
      slider.setAttribute('aria-valuenow', value)
      const pos = i === 4 ? lo + (hi - lo) * 0.5 ** gamma : row[i]
      slider.style.left = (pos / 255) * 100 + '%'
    })
    const ramp = q('.levelInputs .toneRamp')
    const gray = (v) => 'rgb(' + [v, v, v] + ')'
    ramp.style.background = 'linear-gradient(90deg,' + gray(black) + ',' + gray(white) + ')'
  }
  function change(i, x) {
    const row = h.row()
    row[i] = clip(i === 4 ? Math.round(x * 100) / 100 : Math.round(x), ...limits(i, row))
    h.put(row)
  }
  function at(e, i, rect) {
    const x = clip((255 * (e.clientX - rect.left)) / rect.width, 0, 255)
    if (i !== 4) return change(i, x)
    const [lo, hi] = h.row()
    change(i, Math.log2(1 / clip((x - lo) / (hi - lo), 0.000001, 0.999999)))
  }
  controls.forEach(({ field, slider }, i) => {
    field.onfocus = () => h.remember()
    field.oninput = () => {
      if (field.value && field.validity.valid) change(i, +field.value)
    }
    field.onblur = () => {
      field.value = i === 4 ? h.row()[i].toFixed(2) : h.row()[i]
    }
    field.onkeydown = (e) => {
      if (e.key === 'Enter') field.blur()
    }
    slider.onkeydown = (e) => {
      const direction = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 1, ArrowDown: -1 }[e.key]
      if (!direction) return
      e.preventDefault()
      h.remember()
      change(i, h.row()[i] + direction * (e.shiftKey ? 10 : 1) * (i === 4 ? 0.01 : 1))
    }
    slider.onpointerdown = (e) => {
      if (e.button !== 0) return
      h.remember()
      const r = slider.parentElement.getBoundingClientRect()
      slider.setPointerCapture(e.pointerId)
      slider.onpointermove = (event) => at(event, i, r)
      slider.onlostpointercapture = () => {
        slider.onpointermove = null
        h.clipping(false)
      }
      if (e.altKey) h.clipping(true)
    }
  })
  for (const bar of [q('[data-input]'), q('[data-output]')])
    bar.onpointerdown = (e) => {
      if (e.target !== bar) return
      const rect = bar.getBoundingClientRect()
      const sliders = Array.from(bar.children)
      const distance = (b) => Math.abs(e.clientX - rect.left - b.offsetLeft)
      const slider = sliders.sort((a, b) => distance(a) - distance(b))[0]
      h.remember()
      bar.setPointerCapture(e.pointerId)
      const i = Number(slider.dataset.slider)
      at(e, i, rect)
      bar.onpointermove = (ev) => at(ev, i, rect)
      bar.onlostpointercapture = () => {
        bar.onpointermove = null
      }
    }
  let drag
  return {
    draw,
    reset() {
      drag = null
    },
    sample(x, y) {
      drag = [x, y, h.row()[4]]
    },
    pull(y) {
      if (drag) change(4, drag[2] * 2 ** ((drag[1] - y) / 80))
    },
  }
}
