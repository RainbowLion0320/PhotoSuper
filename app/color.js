import { $, btn, toast } from './ui.js'
import { canSamplePaint, paintSwatch } from '../core/paint-color.js'
import { sameProfile } from '../core/color-profile.js'
import { sourceProfile } from '../core/color-view.js'
import { screenSamples } from '../core/paint-space.js'
import { sameSpace } from '../core/shape-color.js'
import { paintPicker } from './paint-picker.js'
import { sampledInk } from './picker-sample.js'
import { resolveGradient } from '../core/gradient-library.js'
import { workingStop } from '../core/gradient-preview.js'
export const ink = { fg: '#ff8354', bg: '#ffffff' }
const details = {}
function swatch(doc, key) {
  const { nativeColor, pixelColor, space } = details[key] || {}
  const matches =
    pixelColor &&
    pixelColor.mode === doc?.mode &&
    pixelColor.depth === doc.depth &&
    (!space || sameProfile(space, sourceProfile(doc)))
  return {
    hex: ink[key],
    ...(nativeColor && sameSpace(doc, nativeColor) && { nativeColor }),
    ...(matches && { pixelColor }),
  }
}
export function paintColor(doc, key = 'fg', pixels = true) {
  const value = swatch(doc, key)
  if (doc && canSamplePaint(doc) && ['RGB', 'Grayscale'].includes(doc.mode)) {
    const pixel = value.pixelColor || screenSamples(doc, value.hex)
    return pixels ? pixel : paintSwatch(doc, pixel).hex
  }
  return (pixels && value.pixelColor) || value.nativeColor || value.hex
}
export function inkGradient(g, doc, current = ink) {
  const color = (key) =>
    current === ink && doc && ['RGB', 'Grayscale'].includes(doc.mode)
      ? paintColor(doc, key, false)
      : workingStop(doc, current[key])
  const fg = g.stops?.some((s) => s.type === 'foreground') ? color('fg') : undefined
  const bg = g.stops?.some((s) => s.type === 'background') ? color('bg') : undefined
  const out = resolveGradient(g, fg, bg)
  if (doc && current === ink)
    for (const stop of out.stops || []) {
      const key = stop.type === 'foreground' ? 'fg' : stop.type === 'background' ? 'bg' : null
      const value = key && swatch(doc, key).nativeColor
      if (value) stop.nativeColor = value
    }
  return out
}
export function sampleInk(doc, value, back = false) {
  const entry = sampledInk(doc, value)
  if (entry) setInk(back ? 'bg' : 'fg', entry, doc)
}
function setInk(key, entry, doc) {
  if (entry.pixelColor && ['RGB', 'Grayscale'].includes(doc.mode))
    entry = { ...entry, space: sourceProfile(doc) }
  if (key === 'fg') return setColor(entry.hex, entry)
  ink.bg = entry.hex
  details.bg = entry
  update()
}
export function swapColors() {
  const fg = ink.fg,
    prior = details.fg,
    bg = ink.bg,
    next = details.bg
  ink.bg = fg
  details.bg = prior
  setColor(bg, next)
}
export function defaultColors() {
  ink.bg = '#ffffff'
  details.bg = undefined
  setColor('#000000')
}
let h = 16,
  s = 0.67,
  v = 1
function rgbHex(rgb) {
  return '#' + rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')
}
function update() {
  document.dispatchEvent(new Event('inkchange'))
  $('#colors button:first-child').style.background = ink.bg
  $('#colors button:nth-child(2)').style.background = ink.fg
  document.querySelectorAll('.dot,.chip').forEach((e) => (e.style.background = ink.fg))
  if (!$('#hex')) return
  $('#hex').value = ink.fg.toUpperCase()
  $('#sv').style.setProperty('--hue', 'hsl(' + h + ' 100% 50%)')
  $('#sv b').style.left = s * 100 + '%'
  $('#sv b').style.top = (1 - v) * 100 + '%'
  $('#hue b').style.left = h / 3.6 + '%'
  $('#rgb').textContent = ink.fg
    .slice(1)
    .match(/../g)
    .map((c) => parseInt(c, 16))
    .join('  ')
}
export function setColor(c, entry) {
  if (!/^#[a-f0-9]{6}$/i.test(c)) {
    toast('请使用六位十六进制颜色', true)
    update()
    return
  }
  const [r, g, b] = c
    .slice(1)
    .match(/../g)
    .map((c) => parseInt(c, 16) / 255)
  v = Math.max(r, g, b)
  const diff = v - Math.min(r, g, b)
  s = v === 0 ? 0 : diff / v
  if (diff)
    h = ((r === v ? (g - b) / diff : g === v ? (b - r) / diff + 2 : (r - g) / diff + 4) * 60 + 360) % 360
  ink.fg = c
  details.fg = entry
  update()
}
export function showColor(swatches) {
  if (swatches) {
    const colors =
      'fff9e9 ffffff dcdfe1 999da2 6f767a 434745 202124 000000 ffe1d0 fba978 ff8354 f76145 d4402c ca203c ae1d45 751e31 fef0bc fbd471 ffa600 eb892a 905d37 32ad7e 84dfb5 9cebd9 d9faff 99d2f0 55b7e1 2285b9 216b80 155362 0c3642 0b242a ebceff b496ff 8c70d9 5a65bc 293692 bc6ca5 ed84a2 fbc4d1'.split(
        ' ',
      )
    $('#upper').innerHTML =
      '<div class="swatch">' +
      colors.map((c) => `<button data-c="#${c}" title="#${c}" style="background:#${c}"></button>`).join('') +
      '</div>'
    $('#upper')
      .querySelectorAll('button')
      .forEach((b) => (b.onclick = () => setColor(b.dataset.c)))
    return
  }
  $('#upper').innerHTML = `<div id="sv"><b></b></div><div id="hue"><b></b></div>
 <div id="hexrow" class="row"><button class="chip" title="选择前景色" data-action="foreColor"></button><input id="hex" aria-label="十六进制颜色" maxlength="7"><span class="grow"></span><span id="rgb"></span>${btn('tool-pipette', 'Pipette', '吸管 I', '', 15)}</div>`
  $('#hex').onchange = (e) => setColor('#' + e.target.value.replace('#', ''))
  for (const bar of [$('#sv'), $('#hue')]) {
    const pick = (e) => {
      const r = bar.getBoundingClientRect()
      const clamp = (x) => Math.min(1, Math.max(0, x))
      const u = clamp((e.clientX - r.left) / r.width)
      if (bar.id === 'hue') h = 360 * u
      else {
        s = u
        v = 1 - clamp((e.clientY - r.top) / r.height)
      }
      const f = (n) => {
        const k = (n + h / 60) % 6
        return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))
      }
      ink.fg = rgbHex([f(5), f(3), f(1)])
      details.fg = undefined
      update()
    }
    bar.onpointerdown = (e) => {
      bar.setPointerCapture(e.pointerId)
      pick(e)
    }
    bar.onpointermove = (e) => {
      if (bar.hasPointerCapture(e.pointerId)) pick(e)
    }
  }
  setColor(ink.fg, details.fg)
}
export function pickColor(back = false, doc) {
  const key = back ? 'bg' : 'fg'
  if (doc && canSamplePaint(doc))
    return paintPicker(doc, back, swatch(doc, key), (entry) => setInk(key, entry, doc))
  const input = $('#chooser')
  input.value = back ? ink.bg : ink.fg
  input.oninput = () => {
    if (back) {
      ink.bg = input.value
      details.bg = undefined
      update()
    } else setColor(input.value)
  }
  input.click()
}
