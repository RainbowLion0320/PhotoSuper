import {
  spectrumAxes as axes,
  spectrumScales as scales,
  spectrumPlanes as planes,
  colorState,
  colorHex,
  colorAt,
  adjustColor,
  drawSpectrum,
} from '../core/spectrum.js'

const labels = ['色相', '饱和度', '亮度', '红', '绿', '蓝']
const symbols = ['H', 'S', 'B', 'R', 'G', 'B']
const unit = ['°', '%', '%', '', '', '']
const pair = (axis, i) => `<div class="axisEntry">
 <label title="固定${labels[i]}"><input type="radio" name="fixedColor" data-fixed="${axis}" value="${axis}" aria-label="固定${labels[i]}" ${i === 0 ? 'checked' : ''}>${symbols[i]}</label>
 <input type="number" min="0" max="${scales[i]}" step="1" required data-axis="${axis}" aria-label="屏幕${labels[i]}">
 <small>${unit[i]}</small>
</div>`
export const pickerSpectrum = `
 <div class="spectrumPad">
  <div class="colorSquare"><canvas data-map="square" width="256" height="256" tabindex="0"></canvas><i></i></div>
  <div class="colorRail"><canvas data-map="rail" width="1" height="256" tabindex="0" role="slider" aria-orientation="vertical" aria-valuemin="0"></canvas><i></i></div>
 </div>`
export const pickerNumbers = `<div class="spectrumNumbers">${axes.map(pair).join('')}</div>`
const coord = (index, v) => Math.round(v * scales[index])
const clamp = (x) => Math.min(1, Math.max(0, x))

export function pickerPlane(box, initial, edit, invalid) {
  const q = (selector) => box.querySelector(selector)
  const fields = axes.map((k) => q('[data-axis="' + k + '"]'))
  const square = q('[data-map=square]'),
    rail = q('[data-map=rail]')
  const dot = square.nextElementSibling,
    thumb = rail.nextElementSibling
  let state = colorState(initial),
    axis = 0,
    planeKey,
    railKey
  const draw = (el) => {
    const ctx = el.getContext('2d')
    const im = ctx.createImageData(el.width, el.height)
    ctx.putImageData(drawSpectrum(im, state, axis, el === rail), 0, 0)
  }
  function show(active, keepFields = false) {
    const [a, b] = planes[axis]
    const background = axis + '/' + state[axis]
    const stripe = axis === 0 ? 'hue' : [axis, state[a], state[b]].join('/')
    if (planeKey !== background) draw(square)
    if (railKey !== stripe) draw(rail)
    planeKey = background
    railKey = stripe
    dot.style.left = state[a] * 100 + '%'
    dot.style.top = (1 - state[b]) * 100 + '%'
    thumb.style.top = (1 - state[axis]) * 100 + '%'
    const text = (i) => labels[i] + ' ' + coord(i, state[i]) + unit[i]
    const instructions = text(a) + '、' + text(b) + '。方向键调整，Shift 加速'
    square.title = instructions
    square.setAttribute('aria-label', instructions)
    rail.title = text(axis)
    rail.setAttribute('aria-label', labels[axis])
    rail.setAttribute('aria-valuemax', scales[axis])
    rail.setAttribute('aria-valuenow', coord(axis, state[axis]))
    fields.forEach((field, i) => {
      if (!keepFields && field !== active) field.value = coord(i, state[i])
    })
  }
  function update(next, active) {
    state = next
    show(active)
    edit(colorHex(state))
  }
  for (const el of [square, rail]) {
    const slide = el === rail
    const drag = (e) => {
      const r = el.getBoundingClientRect()
      update(
        colorAt(
          state,
          axis,
          slide ? null : clamp((e.clientX - r.left) / r.width),
          clamp((e.clientY - r.top) / r.height),
        ),
      )
    }
    el.onpointerdown = (e) => {
      if (e.button !== 0) return
      el.focus({ preventScroll: true })
      el.setPointerCapture(e.pointerId)
      drag(e)
    }
    el.onpointermove = (e) => {
      if (el.hasPointerCapture(e.pointerId)) drag(e)
    }
    el.onkeydown = (e) => {
      const [a, b] = planes[axis]
      const sign = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]
      if (!sign && e.key !== 'Home' && e.key !== 'End') return
      e.preventDefault()
      e.stopPropagation()
      const k = slide ? axis : e.key === 'ArrowUp' || e.key === 'ArrowDown' ? b : a
      const value = sign
        ? (coord(k, state[k]) + sign * (e.shiftKey ? 10 : 1)) / scales[k]
        : Number(e.key === 'End')
      update(adjustColor(state, k, value))
    }
  }
  for (const [i, field] of fields.entries()) {
    const radio = q('[data-fixed="' + axes[i] + '"]')
    radio.oninput = (e) => {
      e.stopPropagation()
      axis = i
      show(undefined, true)
    }
    field.oninput = (e) => {
      e.stopPropagation()
      if (!field.validity.valid) {
        invalid(labels[i] + '请输入 0 至 ' + scales[i] + ' 的整数')
        return
      }
      update(adjustColor(state, i, field.valueAsNumber / scales[i]), field)
    }
  }
  show()
  return {
    set(hex, reset = false) {
      state = colorState(hex, reset ? undefined : state)
      show()
    },
  }
}
