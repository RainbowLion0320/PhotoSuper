import { histogramData, histogramStats } from '../core/histogram.js'
import { chartColors, plotHistogram } from '../core/histogram-plot.js'
import { makeHistogram } from './background-save.js'
import { dragWindow } from './analysis-panel.js'
import { escape, options } from './ui.js'
import { icon } from './icons.js'

const fmt = (n) => (n == null ? '—' : n.toLocaleString('zh-CN', { maximumFractionDigits: 2 }))
const peak = (row, lo, hi) => Math.max(...row.bins.subarray(lo, hi + 1))
export async function loadHistogram(doc, options, signal) {
  if (doc.width * doc.height < 480000) return histogramData(doc, options)
  return (await makeHistogram(doc, signal, options)).data
}

export function histogramPanel(getTab, download) {
  const el = document.createElement('section')
  el.id = 'histogramWindow'
  el.hidden = true
  el.setAttribute('aria-label', '直方图')
  el.innerHTML = `<div class="analysisTitle"><strong>直方图</strong><span></span>
 <button data-refresh title="按原像素重新统计" aria-label="重新统计">${icon('RotateCw')}</button>
 <button data-save title="导出区间 CSV" aria-label="导出直方图 CSV">${icon('Download')}</button>
 <button data-close aria-label="关闭直方图">${icon('X')}</button></div>
 <div class="histBody">
 <div class="toneLine"><select name="view" aria-label="显示方式"><option value="detail">扩展视图</option><option value="small">紧凑视图</option><option value="all">全部通道</option></select>
 <select name="scale" aria-label="纵轴"><option value="linear">线性</option><option value="sqrt">平方根</option><option value="log">对数</option></select>
 <select name="source" aria-label="来源"><option value="image">整个图像</option><option value="layer">所选图层</option><option value="through">所选图层及以下</option><option value="below">所选图层以下</option></select></div>
 <div class="toneLine"><select name="channel" aria-label="直方图通道"></select><label><input type="checkbox" name="selection" checked>选区</label>
 <label><input type="checkbox" name="opacity">透明度加权</label></div>
 <canvas width="512" height="194" tabindex="0" aria-label="拖动选取色阶范围，双击复位"></canvas>
 <div class="toneRamp"></div>
 <div class="histStats"></div><div class="histRows"></div>
 <div class="toneLine histRange"><label>色阶 <input type="number" name="low" min=0 max=255 value=0></label>
 <span>—</span><input type="number" name="high" min=0 max=255 value=255 aria-label="色阶上限">
 <button data-clear>全部</button><span></span><output data-total></output></div>
 <div class="histStatus" aria-live="polite"></div></div>`
  document.body.append(el)
  const q = (sel) => el.querySelector(sel)
  const form = (k) => q('[name="' + k + '"]')
  const canvas = q('canvas'),
    status = q('.histStatus'),
    stats = q('.histStats')
  dragWindow(el, q('.analysisTitle'))
  let data,
    reading,
    later,
    lastDoc,
    lastId,
    bounds = [0, 255],
    anchor,
    plate,
    channel,
    selection = true
  const message = (s) => {
    status.textContent = s
  }
  function displayRange(a, b, hover = false) {
    const low = Math.min(a, b),
      high = Math.max(a, b)
    if (!data) return
    if (!hover) {
      bounds = [low, high]
      form('low').value = low
      form('high').value = high
      redraw()
    }
    const row = data.table[channel],
      r = histogramStats(row.bins, low, high)
    const center = [
      ['平均值', fmt(r.mean)],
      ['色阶', low === high ? low : low + ' – ' + high],
      ['标准差', fmt(r.deviation)],
      ['计数', fmt(r.count)],
      ['中位数', fmt(r.median)],
      ['百分位', fmt(r.percentile) + '%'],
      ['峰值', fmt(peak(row, low, high))],
      ['区间占比', fmt(r.percent) + '%'],
    ]
    if (data.depth === 32) center.push(['小于 0', fmt(row.under)], ['大于 1', fmt(row.over)])
    stats.innerHTML = center.map(([k, v]) => `<label>${k}<b>${v}</b></label>`).join('')
  }
  function redraw() {
    if (!data) return
    const scale = form('scale').value
    const [lo, hi] = bounds
    const range = lo === 0 && hi === 255 ? null : bounds
    function plot(c, keys) {
      const ctx = c.getContext('2d')
      ctx.clearRect(0, 0, c.width, c.height)
      plotHistogram(
        ctx,
        c.width,
        c.height,
        keys.map((k) => data.table[k]),
        { scale, overlay: keys.length > 1, range },
      )
    }
    plot(canvas, form('channel').value === 'colors' ? data.components : [channel])
    q('.histRows')
      .querySelectorAll('canvas')
      .forEach((c) => plot(c, [c.dataset.key]))
  }
  function layout() {
    if (!data) return
    const compact = form('view').value === 'small'
    const key = form('channel').value
    channel = key === 'colors' ? data.keys[0] : key.startsWith('spot-') ? 'plate' : key
    if (!data.table[channel]) channel = data.keys[0]
    stats.hidden = compact
    q('.histRange').hidden = compact
    q('.histRows').innerHTML =
      form('view').value === 'all'
        ? data.components
            .map(
              (k) =>
                `<button data-show="${k}" style="color:${chartColors[k] || '#d1d3d9'}">${escape(data.names[k])}<canvas width="512" height="80" data-key="${k}"></canvas></button>`,
            )
            .join('')
        : ''
    q('[data-total]').textContent = fmt(data.table[channel].stats.total) + ' 像素'
    displayRange(...bounds)
  }
  function refresh(doc = getTab().doc, force = false) {
    if (el.hidden) return
    const tab = getTab(),
      id = tab.id
    if (!force && lastDoc === doc && lastId === id) return
    lastDoc = doc
    lastId = id
    reading?.abort()
    clearTimeout(later)
    reading = new AbortController()
    const { signal } = reading
    const source = form('source').value
    const focused = form('channel').value
    const choice = focused.startsWith('spot-') ? Number(focused.slice(5)) : null
    plate = source === 'image' && doc.plates?.[choice] ? choice : undefined
    form('selection').disabled = !doc.selection
    form('selection').checked = selection && !!doc.selection
    message('正在统计原始像素…')
    el.setAttribute('aria-busy', 'true')
    q('[data-save]').disabled = true
    later = setTimeout(
      async () => {
        try {
          const info = await loadHistogram(
            doc,
            {
              source,
              id: source === 'image' ? undefined : id,
              selection: form('selection').checked,
              weighted: form('opacity').checked,
              plate,
            },
            signal,
          )
          if (signal.aborted) return
          data = info
          const { plate: _, ...labels } = info.names
          const choices = { ...labels }
          if (info.components.length > 1) choices.colors = '颜色叠加'
          if (source === 'image')
            doc.plates?.forEach((p, i) => (choices['spot-' + i] = p.name || '通道 ' + (i + 1)))
          form('channel').innerHTML = options(
            choices,
            Object.hasOwn(choices, focused) ? focused : info.keys[0],
          )
          layout()
          message(
            [
              info.mode + ' / ' + info.depth + ' 位',
              info.selection ? '仅选区' : '全部像素',
              doc === tab.doc ? '原始分辨率' : '实时预览',
            ].join('　'),
          )
          q('[data-save]').disabled = false
        } catch (e) {
          if (signal.aborted) return
          data = null
          for (const c of el.querySelectorAll('canvas')) c.getContext('2d').clearRect(0, 0, c.width, c.height)
          stats.textContent = q('[data-total]').textContent = ''
          message(e.message)
        } finally {
          if (!signal.aborted) el.setAttribute('aria-busy', 'false')
        }
      },
      doc === tab.doc ? 35 : 210,
    )
  }
  q('[data-refresh]').onclick = () => refresh(undefined, true)
  q('[data-close]').onclick = () => {
    el.hidden = true
    reading?.abort()
    clearTimeout(later)
    lastDoc = null
    data = null
  }
  q('[data-save]').onclick = async () => {
    if (!data) return
    const keys = Object.keys(data.table)
    const rows = [['level', ...keys]]
    for (let i = bounds[0]; i <= bounds[1]; i++) rows.push([i, ...keys.map((k) => data.table[k].bins[i])])
    try {
      await download('Histogram.csv', rows.map((r) => r.join(',') + '\r\n').join(''), 'text/csv')
    } catch (e) {
      message(e.message)
    }
  }
  q('.histRows').onclick = (e) => {
    const key = e.target.closest('button')?.dataset.show
    if (key) {
      form('channel').value = key
      layout()
    }
  }
  q('[data-clear]').onclick = canvas.ondblclick = () => displayRange(0, 255)
  el.onchange = (e) => {
    const name = e.target.name
    if (name === 'selection') selection = form('selection').checked
    if (name === 'low' || name === 'high') {
      const lo = +form('low').value,
        hi = +form('high').value
      return displayRange(...(form('low').validity.valid && form('high').validity.valid ? [lo, hi] : bounds))
    }
    if (
      name === 'view' ||
      name === 'scale' ||
      (name === 'channel' && !form('channel').value.startsWith('spot-') && plate === undefined)
    )
      layout()
    else refresh(undefined, true)
  }
  const input = (e) => {
    const r = canvas.getBoundingClientRect()
    return Math.min(255, Math.max(0, Math.floor(((e.clientX - r.x) * 256) / r.width)))
  }
  canvas.onpointerdown = (e) => {
    anchor = input(e)
    canvas.setPointerCapture(e.pointerId)
    displayRange(anchor, anchor)
  }
  canvas.onpointermove = (e) =>
    canvas.hasPointerCapture(e.pointerId)
      ? displayRange(anchor, input(e))
      : displayRange(input(e), input(e), true)
  canvas.onpointerleave = () => displayRange(...bounds, true)
  canvas.onkeydown = (e) => {
    const delta = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (!delta) return
    e.preventDefault()
    const x = Math.max(0, Math.min(255, bounds[e.shiftKey ? 1 : 0] + delta))
    displayRange(e.shiftKey ? bounds[0] : x, x)
  }
  return {
    refresh,
    toggle() {
      if (el.hidden) {
        el.hidden = false
        refresh(undefined, true)
      } else q('[data-close]').click()
    },
  }
}
