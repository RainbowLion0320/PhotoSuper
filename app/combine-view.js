import { linkedCanvas } from './linked-canvas.js'
import { nativeData } from '../core/precision.js'
import { lightPreview } from '../core/hdr-view.js'
import { renderPrecise } from '../core/compositor.js'
import { surface } from '../core/surface.js'
import { userMask } from '../core/user-mask.js'
import { locate } from '../core/document.js'
import { options } from './ui.js'

export function lightChart(canvas, histogram, ev = 0) {
  const ctx = canvas.getContext('2d')
  const { width: w, height: h } = canvas
  ctx.clearRect(0, 0, w, h)
  const ymax = Math.log(1 + Math.max(1, ...histogram))
  for (let i = 0; i < histogram.length; i++) {
    const height = (h * Math.log(1 + histogram[i])) / ymax
    ctx.fillStyle = i + 8 * ev > 127 ? '#ebae7b' : '#98c6cc'
    ctx.fillRect((i * w) / histogram.length, h - height, Math.ceil(w / histogram.length), height)
  }
  ctx.fillStyle = '#f5f6f7'
  ctx.fillRect((w * (16 - ev)) / 32, 0, 1.6, h)
}
function overlay({ doc, ghost }) {
  const { width, height } = doc
  const ctx = surface(width, height).getContext('2d')
  const im = ctx.createImageData(width, height)
  for (let i = 0, j = 0; i < ghost.length; i++, j += 4) {
    im.data[j] = 255
    im.data[j + 1] = 63
    im.data[j + 2] = 101
    im.data[j + 3] = ghost[i] * 0.8
  }
  ctx.putImageData(im, 0, 0)
  return ctx.canvas
}
export function combineView(root) {
  const $ = (s) => root.querySelector(s),
    menu = $('[data-view]'),
    gain = $('[data-light]')
  const canvas = $('.photoView canvas')
  let image, ready, source, ghost, pixels, change
  const view = linkedCanvas(
    [canvas],
    { width: 1, height: 1 },
    {
      draw(ctx) {
        if (image) ctx.drawImage(image, 0, 0)
        if (menu.value === 'ghost' && ghost) ctx.drawImage(ghost, 0, 0)
      },
    },
  )
  function draw() {
    const choice = menu.value
    const hdr = ready?.session.hdr
    const light = hdr && ready.doc.depth === 32 && choice !== 'source'
    $('[data-working-light]').hidden = !light
    const ev = +gain.value
    if (light) {
      lightChart($('[data-light-chart]'), hdr.histogram, ev)
      $('[data-light-reset]').textContent = (ev > 0 ? '+' : '') + ev.toFixed(1) + ' EV'
    }
    if (!ready || choice === 'source') image = source?.screen
    else if (choice.startsWith('mask-')) {
      const l = locate(ready.doc, +choice.slice(5)).l
      const m = userMask(l)
      const ctx = surface(ready.doc.width, ready.doc.height).getContext('2d')
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
      ctx.drawImage(m.canvas, m.left, m.top)
      image = ctx.canvas
    } else if (light) {
      pixels ??= nativeData(locate(ready.doc, ready.id).l.canvas) || renderPrecise(ready.doc)
      image = lightPreview(ready.doc, pixels, {
        exposure: ev,
        clipping: choice === 'clip',
        mode: choice === 'stops' ? 'stops' : 'color',
      })
    } else image = ready.preview
    if (ready && choice === 'ghost') ghost ??= overlay(ready)
    $('[data-empty]').hidden = !!image
    if (image) view.resize(image.width, image.height)
    view.draw()
  }
  menu.onchange = draw
  gain.oninput = () => {
    const ev = +gain.value
    $('[data-light-reset]').textContent = (ev > 0 ? '+' : '') + ev.toFixed(1) + ' EV'
    cancelAnimationFrame(change)
    change = requestAnimationFrame(draw)
  }
  $('[data-light-reset]').onclick = () => {
    gain.value = 0
    draw()
  }
  return {
    view,
    show(result, row, pick = false) {
      source = row
      if (result !== ready) {
        pixels = ghost = null
        ready = result
        const choices = { result: '合并结果', source: '所选原片' }
        if (result?.ghost) choices.ghost = '标记去重影区域'
        if (result?.session.hdr && result.doc.depth === 32)
          Object.assign(choices, { clip: '标记溢出与负值', stops: '亮度色阶 · 18% 灰 ±8 档' })
        for (const item of result?.session.blending?.layers || [])
          choices['mask-' + item.mask] = '蒙版 · ' + locate(result.doc, item.id).l.name
        menu.innerHTML = options(choices, Object.hasOwn(choices, menu.value) ? menu.value : 'result')
      }
      if (pick) menu.value = 'source'
      draw()
    },
    close() {
      cancelAnimationFrame(change)
      view.close()
    },
  }
}
