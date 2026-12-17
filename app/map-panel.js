import { panelKeys } from './adjust.js'
import { gradientPanel, rampCanvas } from './gradient-panel.js'
import { gradients, resolveGradient } from '../core/gradient-library.js'
import { mapRamp } from '../core/gradient-map.js'
import { makeRamp } from './background-save.js'
import { toneSource } from '../core/auto-tone.js'
import { sampleTone } from '../core/histogram.js'
import { sampleColors } from '../core/measurements.js'
import { paintSwatch } from '../core/paint-color.js'
import { sampledInk } from './picker-sample.js'
import { plotHistogram } from '../core/histogram-plot.js'
import { loadHistogram } from './histogram-panel.js'
import { snapshot, applyOperation } from '../core/document.js'
import { options } from './ui.js'
import { icon } from './icons.js'
import { check, number } from '../core/surface.js'

function recipe({ name, stops, opacityStops, noise, method, reverse, dither, smoothness }) {
  return {
    name,
    method,
    reverse: !!reverse,
    dither: !!dither,
    ...(noise ? { noise } : { stops, opacityStops, smoothness }),
  }
}
function controls(refs) {
  return `<section class="mapOptions">
 <div class="toneLine"><label>参考图像</label>
 <select name=reference aria-label="参考图像">${options(Object.fromEntries(refs.map((t, i) => [i, t.name])), 0)}</select>
 <label>色标 <input name=count type=number min=2 max=64 value=8></label>
 <button data-sample class="outlined">提取渐变</button></div>
 <div class="mapSources"><div>
  <div class="toneLine"><label><input name=reverse type=checkbox>反向</label><label><input name=dither type=checkbox>仿色</label></div>
  <div class="toneLine">
  <button data-undo title="撤销渐变编辑" aria-label="撤销渐变编辑">${icon('Undo2', 15)}</button>
  <button data-redo title="重做渐变编辑" aria-label="重做渐变编辑">${icon('Redo2', 15)}</button>
  <button data-restore title="恢复原渐变">复位</button></div></div>
  <div class="mapPlot"><canvas width=768 height=96 data-plot aria-label="输入明度分布" title="点选亮度插入色标"></canvas>
  <canvas width=768 height=6 class="checked" data-effect aria-label="映射结果"></canvas></div>
 </div>
 <output data-instruction>单击图像或明度图添加色标，按住 ⌥ 或 Alt 采用图像原色，⇧ 取周围平均色。</output></section>`
}
export function mapPanel({ doc, layer, above, paint, apply, ink, tabs, download }) {
  const kind = 'gradient map'
  const base = layer ? { op: 'editAdjustment', id: layer.id, kind } : { op: 'adjustment', kind, above }
  const title = (layer ? '编辑' : '新建') + '渐变映射'
  const current = layer
    ? mapRamp(layer.adjustment, doc)
    : { ...resolveGradient(gradients[0], ink.fg, ink.bg), method: 'classic', smoothness: 1 }
  // The editor expects at least two pins on each track. On legacy files
  // with zero or one opacity pin expand that track for display only.
  const originalOpacity = layer && !current.noise && (current.opacityStops?.length || 0) < 2
  if (originalOpacity) {
    const opacity = current.opacityStops?.[0]?.opacity ?? 1
    current.opacityStops = [
      { offset: 0, opacity, midpoint: 0.5 },
      { offset: 1, opacity, midpoint: 0.5 },
    ]
  }
  const source = toneSource(doc, base)
  const refs = [{ name: '当前调整的输入图像', doc: source }, ...tabs.filter((t) => t.doc !== doc)]
  const command = (value) => {
    const gradient = recipe(value)
    if (
      originalOpacity &&
      !gradient.noise &&
      gradient.opacityStops.every(
        (s, i) => s.offset === i && s.opacity === current.opacityStops[0].opacity && s.midpoint === 0.5,
      )
    )
      delete gradient.opacityStops
    return { ...base, gradient }
  }
  function attach({ box, q, field, patch, replace, insert, value, notice }) {
    box.classList.add('mapPanel')
    const hsl = q('[name=colorModel] option[value=hsl]')
    if (hsl) hsl.remove()
    const controller = new AbortController()
    const signal = controller.signal
    let job,
      stamp = 0,
      last,
      gesture = false,
      restoring = false,
      focus
    const undo = [],
      redo = []
    const hint = q('[data-instruction]')
    const warning = (message) => {
      hint.textContent = message
      hint.classList.add('invalid')
    }
    const info = (message) => {
      hint.textContent = message
      hint.classList.remove('invalid')
    }
    function stopJob() {
      if (job) {
        job.abort()
        job = null
      }
      q('[data-sample]').disabled = false
    }
    box.addEventListener(
      'close',
      () => {
        controller.abort()
        stopJob()
      },
      { once: true },
    )
    const begin = (e) => {
      if (!e.target.closest('[data-undo],[data-redo]')) gesture = false
    }
    box.addEventListener('pointerdown', begin, true)
    box.addEventListener('focusout', () => {
      gesture = false
    })
    box.addEventListener('change', () => {
      gesture = false
    })
    function restore(from, to) {
      if (!from.length) return
      const state = from.pop()
      to.push(last)
      restoring = true
      try {
        replace(state.ramp, state.index, state.track)
      } finally {
        restoring = false
      }
      gesture = false
    }
    q('[data-undo]').onclick = () => restore(undo, redo)
    q('[data-redo]').onclick = () => restore(redo, undo)
    q('[data-restore]').onclick = () => replace(current)
    panelKeys(box, (e) => {
      if (e.key.toLowerCase() === 'z' && (e.metaKey || e.ctrlKey) && e.target.type !== 'text') {
        e.stopPropagation()
        e.preventDefault()
        if (e.shiftKey) restore(redo, undo)
        else restore(undo, redo)
      } else if (!e.repeat && !['number', 'text'].includes(e.target.type)) gesture = false
    })
    for (const k of ['reverse', 'dither']) field(k).onchange = (e) => patch({ [k]: e.target.checked })
    q('[data-sample]').onclick = async () => {
      let task
      try {
        const count = number(+field('count').value, 2, 64, true)
        const ref = refs[+field('reference').value]
        stopJob()
        task = job = new AbortController()
        const token = stamp
        q('[data-sample]').disabled = true
        info('正在按明度聚合所选区域的颜色…')
        const { data, worker } = await makeRamp(ref.doc, task.signal, count)
        if (task.signal.aborted || signal.aborted || token !== stamp) return
        job = null
        q('[data-sample]').disabled = false
        gesture = false
        replace({ ...data, reverse: field('reverse').checked, dither: field('dither').checked })
        info((worker ? '后台' : '本机') + '取样完成 · ' + ref.name + ' · ' + data.stops.length + ' 个色标')
      } catch (error) {
        if (error.name !== 'AbortError' && !signal.aborted) warning(error.message)
      } finally {
        if (task && job === task) stopJob()
      }
    }
    field('reference').onchange = field('count').onchange = () => {
      if (job) {
        stopJob()
        info('参数已变化，请重新提取')
      }
    }
    const plot = q('[data-plot]'),
      ctx = plot.getContext('2d')
    let hist
    function graph() {
      const w = plot.width,
        h = plot.height
      ctx.clearRect(0, 0, w, h)
      if (hist) plotHistogram(ctx, w, h, [hist])
      if (focus != null) {
        ctx.fillStyle = '#89f1dc'
        ctx.fillRect(Math.round(w * focus) - 1, 0, 2, h)
      }
    }
    loadHistogram(source, { weighted: true }, signal)
      .then((data) => {
        if (signal.aborted) return
        hist = data.table.luminosity || data.table[data.keys[0]]
        graph()
      })
      .catch((e) => {
        if (!signal.aborted) warning(e.message)
      })
    plot.onpointerdown = (e) => {
      if (e.button !== 0) return
      const rect = plot.getBoundingClientRect()
      const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
      insert(field('reverse').checked ? 1 - u : u)
    }
    box.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target !== box) return
      const r = document.getElementById('picture').getBoundingClientRect()
      const x = Math.floor(((e.clientX - r.x) * doc.width) / r.width),
        y = Math.floor(((e.clientY - r.y) * doc.height) / r.height)
      if (x < 0 || y < 0 || x >= doc.width || y >= doc.height) return
      try {
        check(!value().noise, '请先切换到实底渐变')
        const radius = e.shiftKey ? 2 : 0
        const v = Object.values(sampleTone(source, x, y, radius))[0]
        const where = field('reverse').checked ? 1 - v / 255 : v / 255
        let swatch, color
        if (e.altKey) {
          const entry = sampledInk(source, sampleColors(source, [{ x, y }], radius * 2 + 1)[0])
          check(entry, '当前位置没有可见颜色')
          color = entry.hex
          swatch = entry.nativeColor
            ? { color, nativeColor: entry.nativeColor }
            : { color: entry.pixelColor ? paintSwatch(doc, entry.pixelColor).hex : color }
        }
        insert(where, swatch)
        info(
          'X ' +
            x +
            '　Y ' +
            y +
            '　明度 ' +
            v +
            '　色标位置 ' +
            (where * 100).toFixed(1) +
            '%' +
            (color ? '　' + color : ''),
        )
        e.preventDefault()
      } catch (error) {
        warning(error.message)
      }
    })
    return (g, index, track) => {
      field('reverse').checked = !!g.reverse
      field('dither').checked = !!g.dither
      const ramp = recipe(g),
        key = JSON.stringify(ramp)
      if (last && key !== last.key) {
        if (job) {
          stopJob()
          info('渐变已变化，已取消取样')
        }
        if (!restoring) {
          if (!gesture) undo.push(last)
          if (undo.length > 50) undo.shift()
          gesture = true
          redo.length = 0
        }
        stamp++
      }
      last = { key, index, track, ramp: JSON.parse(key) }
      q('[data-undo]').disabled = !undo.length
      q('[data-redo]').disabled = !redo.length
      focus = g[track]?.[index]?.offset
      if (focus != null && g.reverse) focus = 1 - focus
      graph()
      rampCanvas(q('[data-effect]'), g, g.reverse, doc, true)
    }
  }
  gradientPanel({
    doc,
    current,
    ink,
    download,
    mapping: { title, body: controls(refs), attach },
    preview(g) {
      if (!g) return paint()
      const d = snapshot(doc)
      applyOperation(d, command(g))
      paint(d)
    },
    save: (g) => apply([command(g)], title),
    cancel: () => paint(),
  })
}
