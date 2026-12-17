import { floating } from './adjust.js'
import { shapeInks } from './shape-inks.js'
import { check } from '../core/surface.js'
import { parseHex } from '../core/colors.js'
import { maxSample } from '../core/channel-bytes.js'
import { shapeAxes, shapeColor, shapeHex, shapeValues } from '../core/shape-color.js'
import { paintSwatch } from '../core/paint-color.js'
import { screenSamples, screenHex } from '../core/paint-space.js'
import { sameProfile, profileOf } from '../core/color-profile.js'
import { sourceProfile } from '../core/color-view.js'
import { pickerPlane, pickerNumbers, pickerSpectrum } from './picker-spectrum.js'
import { pickerSample } from './picker-sample.js'
import { profileTitle } from './profile-panel.js'
import { icon } from './icons.js'
import { escape } from './ui.js'

// The shortest decimal that round-trips to the same IEEE-754 sample.
function displayNumber(v) {
  if (Number.isInteger(v)) return String(v)
  for (let n = 1; n <= 9; n++) {
    const value = Number(v.toPrecision(n))
    if (Math.fround(value) === Math.fround(v)) return String(value)
  }
  return String(v)
}
const exact = (value) => value.channels.map(displayNumber).join('  ·  ')
const channelLabel = (mode) => (mode === 'Grayscale' ? '灰度' : mode)
const normalize = (s) => s.trim().replace(/^#?/, '#')
function channelGrid(doc, initial, plain) {
  const { depth, mode } = doc
  const axes = mode === 'RGB' ? ['R', 'G', 'B'] : ['灰']
  const title = channelLabel(mode) + ' · ' + depth + ' 位'
  const bounds = depth === 32 ? '线性 · 1 为白点' : '0 至 ' + maxSample(depth)
  const range = depth === 32 ? 'step="any"' : 'min="0" max="' + maxSample(depth) + '" step="1"'
  return `<div class="shapeInks" ${plain ? 'hidden' : ''}>
   <div class="inkHeading"><b>${title}</b><output>${bounds}</output></div>
   <div class="deviceGrid">${axes.map((name, i) => `<label>${name}<input required type="number" aria-label="文档 ${name}" data-channel="${i}" value="${displayNumber(initial.channels[i])}" ${range}></label>`).join('')}</div>
 </div>`
}
function pickerBody(doc, original, grid) {
  return `
 <div class="pickerHeader"><span title="屏幕颜色使用 sRGB">屏幕色 · sRGB</span>
   <button type="button" data-canvas-pick title="在画布上点取合成颜色，Esc 返回">${icon('Pipette', 15)}从画布取色</button></div>
 <div class="pickerWorkspace">
  ${pickerSpectrum}
  <div class="pickerInputs">
   <div class="deviceCompare">
    <div><span>新颜色</span><i data-new></i></div>
    <button type="button" data-original title="恢复原来的颜色"><span>当前颜色</span><i style="background:${original.hex}"></i></button>
   </div>
   ${pickerNumbers}
   <div class="deviceHex">
     <input type="color" name="color" value="${original.hex}" aria-label="系统取色器" title="系统取色器">
     <input type="text" data-code aria-label="十六进制颜色" maxlength="7" value="${original.hex.toUpperCase()}">
   </div>
  </div>
 </div>
 <div class="pickerProfile"><span>文档颜色</span><output title="${escape(profileTitle(doc))}">${escape(profileTitle(doc))}</output></div>
 ${grid}
 <div class="deviceNote note"></div>`
}

// Screen inputs are converted in one direction only. An unedited native
// swatch must not round-trip through HSB, hex or rounded plate percentages.
export function paintPicker(doc, back, original, save) {
  const label = back ? '背景色' : '前景色'
  const { mode, depth } = doc
  const inks = shapeAxes(doc) && shapeInks(doc)
  const initial = original.pixelColor || (!inks && screenSamples(doc, original.hex))
  const prior = original.nativeColor && shapeColor(doc, original.nativeColor)
  const plain = mode === 'RGB' && depth === 8 && sameProfile(sourceProfile(doc), profileOf('srgb'))
  const grid = inks ? inks.html('color', original.hex, prior, label) : channelGrid(doc, initial, plain)
  const { box, q } = floating(
    '拾色器 · ' + label,
    pickerBody(doc, original, grid),
    () => save(read()),
    () => {},
  )
  box.classList.add('paintPicker')
  box.insertAdjacentHTML(
    'beforeend',
    '<div data-canvas-note><i></i><span></span><button type="button">返回</button></div>',
  )
  const picker = q('[name=color]'),
    code = q('[data-code]'),
    chip = q('[data-new]')
  const fields = Array.from(box.querySelectorAll('[data-channel]'))
  const devices = Array.from(box.querySelectorAll('[data-ink-axis]'))
  if (inks) inks.connect(box)
  let draft = original,
    internal = false,
    issue = ''
  const plane = pickerPlane(box, original.hex, (hex) => screen(hex), invalid)
  function invalid(message) {
    issue = message
    q('.warn').textContent = message
    q('.warn').hidden = false
  }
  function read() {
    parseHex(normalize(code.value))
    check(!q('input:invalid'), '请检查通道数值和小数位数')
    check(!issue, issue)
    return draft
  }
  function controls(value) {
    if (inks) {
      const values = shapeValues(doc, value.nativeColor ? shapeColor(doc, value.nativeColor) : value.hex)
      for (const field of devices) field.value = values[field.dataset.inkAxis]
      internal = true
      try {
        devices[0].dispatchEvent(new Event('input', { bubbles: true }))
      } finally {
        internal = false
      }
    } else {
      const pixel = value.pixelColor || screenSamples(doc, value.hex)
      fields.forEach((el, i) => (el.value = displayNumber(pixel.channels[i])))
    }
  }
  function show(value, hex = value.hex, raw = false, keepCode = false) {
    draft = value
    issue = ''
    chip.style.background = value.hex
    chip.title = value.hex.toUpperCase()
    picker.value = hex
    if (!keepCode) code.value = hex.toUpperCase()
    const note = q('.deviceNote')
    note.textContent =
      raw && value.pixelColor
        ? '原始通道值  ' + exact(value.pixelColor)
        : value.hex.toLowerCase() !== hex.toLowerCase()
          ? '转换到文档后，屏幕近似色为 ' + value.hex.toUpperCase()
          : inks
            ? '按文档分量绘制。屏幕色仅供预览。'
            : depth === 32
              ? '负值和超过白点的亮部会保留在像素中。'
              : '按 ' + depth + ' 位通道值绘制。'
    q('.warn').hidden = true
  }
  function screen(hex, keepCode = false) {
    try {
      let value
      if (inks) {
        const nativeColor = shapeValues(doc, hex)
        value = { nativeColor, hex: shapeHex(doc, shapeColor(doc, nativeColor)) }
      } else {
        const pixelColor = screenSamples(doc, hex)
        value = { pixelColor, hex: screenHex(doc, pixelColor.channels) }
      }
      controls(value)
      show(value, hex, false, keepCode)
    } catch (err) {
      invalid(err.message)
    }
  }
  function use(value) {
    controls(value)
    plane.set(value.hex, true)
    show(value, value.hex, true)
  }
  box.oninput = (e) => {
    if (internal) return
    try {
      if (e.target === code || e.target === picker) {
        const hex = e.target === code ? normalize(code.value) : picker.value
        parseHex(hex)
        plane.set(hex)
        screen(hex, e.target === code)
        return
      }
      check(!q('.shapeInks input:invalid'), '请检查通道数值和小数位数')
      let value
      if (inks) {
        const nativeColor = inks.get('color', picker.value)
        value = { nativeColor, hex: shapeHex(doc, shapeColor(doc, nativeColor)) }
      } else {
        const pixelColor = { mode, depth, channels: fields.map((el) => el.valueAsNumber) }
        paintSwatch(doc, pixelColor)
        value = { pixelColor, hex: screenHex(doc, pixelColor.channels) }
      }
      plane.set(value.hex)
      show(value)
    } catch (err) {
      invalid(err.message)
    }
  }
  code.onblur = () => {
    if (!issue) code.value = normalize(code.value).toUpperCase()
  }
  q('[data-original]').onclick = () => use(original)
  box.onkeydown = (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
      e.preventDefault()
      q('[data-commit]').click()
    }
  }
  pickerSample(box, doc, use, (message) => {
    if (issue) return
    q('.warn').textContent = message
    q('.warn').hidden = false
  })
  show(original, original.hex, true)
}
