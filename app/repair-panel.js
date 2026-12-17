import { floating } from './adjust.js'
import { choose, options } from './ui.js'
import { icon } from './icons.js'
import { linkedCanvas } from './linked-canvas.js'
import { pixelJobs, pixelCopy } from './pixel-job.js'
import { check } from '../core/surface.js'
import { calculateSelection } from '../core/selection.js'
import { combineSelection, invertedSelection, selectionWeight, paddedBox } from '../core/selection-mask.js'
import { applyOperation, flatten, renderDocument, snapshot } from '../core/document.js'
import { repairPlan, preparedRepair, repairOutputs, repairMethods } from '../core/repair.js'
import { sourceModes, retouchCanvas } from '../core/retouch-source.js'

const range = (name, label, value, min = 0, max = 100) =>
  `<label class="repairRange">${label}<input name="${name}" type="range" min="${min}" max="${max}" value="${value}"><output>${value}</output></label>`
const checked = (name, label, on = false) =>
  `<label><input name="${name}" type="checkbox" ${on ? 'checked' : ''}>${label}</label>`
const action = (key, label, ico) =>
  `<button data-option="${key}" title="${label}">${ico ? icon(ico, 15) : ''}${label}</button>`

export function repairPanel({ tab, tabs, active, apply }) {
  const { doc, selection, id } = tab
  const layer = active()
  check(doc.compatibility.editable, '此稿仅可查看')
  check(selection, '请用选框、套索或对象选择圈出需要填补的区域')
  const jobs = pixelJobs()
  const original = renderDocument(doc)
  const donors = { auto: '使用取样图层' }
  for (const l of flatten(doc.layers)) if (l.canvas && l.id !== id) donors['l' + l.id] = l.name
  for (let i = 0; i < tabs.length; i++) {
    const t = tabs[i]
    if (t !== tab && t.doc.width === doc.width && t.doc.height === doc.height)
      donors['t' + i] = '文档 · ' + t.name
  }
  const outputs = doc.fixedChannels
    ? { current: '当前图层' }
    : layer.type !== 'pixel' || layer.locked || layer.protected?.composite
      ? { new: '新建图层' }
      : repairOutputs
  const strokeSize = Math.max(8, Math.min(280, Math.round(Math.min(doc.width, doc.height) * 0.065)))
  let canvas,
    prepared,
    preview = original,
    donor,
    seed = 0,
    timer,
    path,
    cursor,
    mode = 'subtract',
    showOriginal = false
  let history = [{ target: selection, area: null, auto: true }],
    index = 0
  const state = () => history[index]
  const { box, q } = floating(
    '内容识别填充',
    `
     <div class="repairBar">
       <div class="repairSet">${action('subtract', '排除', 'Minus')}${action('add', '取样', 'Plus')}${action('target', '填充区', 'Lasso')}</div>
       ${range('size', '画笔', strokeSize, 1, Math.min(4096, Math.max(256, strokeSize * 6)))}
       ${action('undo', '撤销', 'Undo2')}${action('redo', '重做', 'Redo2')}
       <i></i>${action('fit', '适合窗口')}${action('detail', '定位选区')}<button data-option="actual" title="实际像素" class="viewScale"></button>
     </div>
     <div class="repairBody">
       <div class="repairPanes">
        <div><div class="repairLabel"><b>取样区域</b><span><i></i>可用 <i></i>填充</span></div><canvas class="samplingView" tabindex="0" aria-label="取样区画布"></canvas></div>
        <div><div class="repairLabel"><b>预览</b><button data-before>按住对比原图</button></div><canvas class="resultView" aria-label="填充结果"></canvas></div>
       </div>
       <div class="repairControls">
        <h4>取样范围</h4>
        <div class="repairSet">${action('auto', '自动')}${action('rect', '矩形')}${action('custom', '自定')}</div>
        ${choose('取样', 'sample', sourceModes, 'all')}
        ${choose('参考', 'donor', donors, 'auto')}
        ${checked('ignoreAdjustments', '忽略调整图层')}
        ${range('overlay', '叠加', 38)}
        <h4>填充设置</h4>
        ${choose('方法', 'method', repairMethods, 'auto')}
        ${range('colorAdapt', '颜色适应', 62)}
        ${range('structure', '结构', 65)}
        ${range('diffusion', '扩散', 4, 1, 7)}
        ${choose('旋转适应', 'rotation', { none: '无', low: '低', medium: '中', high: '高', full: '完整' }, 'none')}
        <div class="repairFlags">${checked('scale', '缩放')}${checked('mirror', '镜像')}</div>
        ${action('again', '重新取样', 'RotateCcw')}
        <h4>输出设置</h4>
        ${choose('输出到', 'output', outputs, doc.fixedChannels ? 'current' : 'new')}
        ${range('opacity', '不透明度', 100, 1)}
       </div>
     </div>
     <div class="repairFoot"><span class="repairStatus" role="status"></span><span>按住 Alt 反向涂抹 · 滚轮缩放 · 拖动右图平移</span></div>`,
    () => {
      check(prepared, '请等待预览生成')
      const target = state().target
      const ops =
        target === selection ? prepared : [{ op: 'select', kind: 'coverage', coverage: target }, prepared]
      apply(ops, '内容识别填充')
    },
    () => {
      clearTimeout(timer)
      canvas?.close()
      jobs.close()
    },
  )
  box.classList.add('repairPanel')
  const button = (k) => q('[data-option="' + k + '"]')
  const field = (k) => q('[name="' + k + '"]')
  const value = (k) => field(k).value
  const flag = (k) => field(k).checked
  const status = q('.repairStatus')
  const commit = q('[data-commit]')
  const fail = (e) => {
    prepared = null
    preview = original
    commit.disabled = true
    status.textContent = e.message
    status.classList.add('failed')
    canvas?.draw()
  }
  function update() {
    if (!box.open) return
    try {
      const { area, auto, target } = state()
      check(target, '请在左图涂抹填充区域')
      const reference = value('donor')
      const smooth = value('method') === 'smooth'
      const o = {
        op: 'repair',
        id,
        action: 'fill',
        selection: target,
        sample: value('sample'),
        output: value('output'),
        method: value('method'),
        colorAdapt: +value('colorAdapt') / 100,
        structure: +value('structure') / 100,
        diffusion: +value('diffusion'),
        rotation: value('rotation'),
        scale: flag('scale'),
        mirror: flag('mirror'),
        ignoreAdjustments: flag('ignoreAdjustments'),
        opacity: +value('opacity') / 100,
        seed,
      }
      const base = retouchCanvas(doc, layer, o)
      donor = null
      if (!smooth) {
        if (reference[0] === 'l') {
          o.sourceId = +reference.slice(1)
          donor = retouchCanvas(doc, layer, o)
        } else if (reference[0] === 't') {
          donor = { canvas: renderDocument(tabs[+reference.slice(1)].doc) }
          o.sourceCanvas = donor.canvas
        }
      }
      canvas.draw()
      if (!auto && !smooth) {
        check(area, '请在左图添加取样区域')
        o.sourceArea = area
      }
      const job = {
        kind: 'repair',
        o,
        base: pixelCopy(base),
        doc: { width: doc.width, height: doc.height },
        selection: target,
        area: o.sourceArea,
      }
      const transfer = [job.base.data.buffer]
      if (donor) {
        job.source = pixelCopy(donor)
        transfer.push(job.source.data.buffer)
        delete o.sourceCanvas
      }
      const begin = performance.now()
      jobs.run(
        job,
        transfer,
        (plan) => {
          try {
            if (!box.open) return
            const action = { ...o, [preparedRepair]: plan }
            const t = snapshot(doc)
            applyOperation(t, action)
            preview = renderDocument(t)
            prepared = action
            commit.disabled = false
            status.textContent =
              '预览已更新 · ' +
              target.width +
              ' × ' +
              target.height +
              ' px · ' +
              Math.round(performance.now() - begin) +
              ' ms'
            canvas.draw()
          } catch (e) {
            fail(e)
          }
        },
        fail,
        () => {
          const local = o.sourceId == null && donor ? { ...o, sourceCanvas: donor.canvas } : o
          return repairPlan(doc, layer, local)
        },
      )
    } catch (e) {
      fail(e)
    }
  }
  function schedule(delay = 100) {
    jobs.cancel()
    clearTimeout(timer)
    prepared = null
    commit.disabled = true
    status.textContent = '正在计算填充…'
    status.classList.remove('failed')
    const smooth = value('method') === 'smooth'
    for (const k of ['donor', 'rotation', 'scale', 'mirror', 'structure', 'colorAdapt'])
      field(k).disabled = smooth
    button('again').disabled = smooth
    button('undo').disabled = !index
    button('redo').disabled = index >= history.length - 1
    for (const k of ['auto', 'rect', 'custom'])
      button(k).classList.toggle(
        'chosen',
        state().auto ? k === 'auto' : k === (state().rect ? 'rect' : 'custom'),
      )
    canvas?.draw()
    timer = setTimeout(update, delay)
  }
  function push(next) {
    history = history.slice(0, index + 1)
    history.push(next)
    let bytes = 0
    const seen = new Set()
    for (let j = history.length - 1; j >= 0; j--) {
      for (const s of [history[j].area, history[j].target])
        if (s?.mask && !seen.has(s.mask)) {
          seen.add(s.mask)
          bytes += s.mask.byteLength
        }
      if (j < history.length - 2 && (bytes > 48000000 || history.length - j > 30)) {
        history = history.slice(j + 1)
        break
      }
    }
    index = history.length - 1
    schedule()
  }
  function setMode(v) {
    mode = v
    for (const k of ['add', 'subtract', 'target']) button(k).classList.toggle('chosen', k === v)
    canvas?.draw()
  }
  function toggleOriginal(on) {
    showOriginal = on
    canvas?.draw()
  }
  q('[data-before]').onpointerdown = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    toggleOriginal(true)
  }
  q('[data-before]').onlostpointercapture = () => toggleOriginal(false)
  const click = {
    add: () => setMode('add'),
    subtract: () => setMode('subtract'),
    target: () => setMode('target'),
    undo: () => {
      if (index) {
        index--
        schedule()
      }
    },
    redo: () => {
      if (index < history.length - 1) {
        index++
        schedule()
      }
    },
    auto: () => {
      setMode('subtract')
      push({ auto: true, target: state().target })
    },
    rect: () => {
      const target = state().target || selection
      push({
        target,
        rect: true,
        area: paddedBox(doc, target, Math.ceil(Math.max(target.width, target.height) * 0.6)),
      })
    },
    custom: () => {
      setMode('add')
      push({ target: state().target, area: null })
    },
    fit: () => canvas.focus(),
    detail: () => canvas.focus(state().target || selection),
    actual: () => canvas.scale(1),
    again: () => {
      seed++
      schedule(0)
    },
  }
  for (const [key, fn] of Object.entries(click)) button(key).onclick = fn
  for (const el of box.querySelectorAll('input,select')) {
    el.oninput = () => {
      if (el.type === 'range') el.nextElementSibling.textContent = el.value
      if (el.name === 'size' || el.name === 'overlay') canvas.draw()
      else schedule()
    }
  }
  box.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
      e.preventDefault()
      e.shiftKey ? click.redo() : click.undo()
    }
    if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
      field('size').value =
        +value('size') + (e.code === 'BracketLeft' ? -1 : 1) * Math.ceil(+value('size') / 8)
      field('size').oninput()
    }
  }
  setMode(mode)
  canvas = linkedCanvas([q('.samplingView'), q('.resultView')], doc, {
    zoom: (z) => (button('actual').textContent = Math.round(z * 100) + '%'),
    draw(g, i, v) {
      if (i) {
        g.drawImage(showOriginal ? original : preview, 0, 0)
        return
      }
      if (donor) g.drawImage(donor.canvas, donor.left || 0, donor.top || 0)
      else g.drawImage(original, 0, 0)
      const { target, area, auto } = state()
      const alpha = +value('overlay') / 100
      if (alpha)
        drawTint(
          g,
          v,
          doc,
          target,
          area,
          auto && value('method') !== 'smooth',
          alpha,
          !!donor,
          value('method') === 'smooth',
        )
      if (path) {
        g.strokeStyle = path.target ? '#ff696999' : path.add ? '#3ce49999' : '#22232a99'
        g.lineWidth = path.size
        g.lineCap = g.lineJoin = 'round'
        g.beginPath()
        g.moveTo(...path.points[0])
        for (const p of path.points) g.lineTo(...p)
        g.stroke()
      }
      if (cursor) {
        g.beginPath()
        g.arc(...cursor, +value('size') / 2, 0, 2 * Math.PI)
        g.lineWidth = 3 / v.zoom
        g.strokeStyle = '#0009'
        g.stroke()
        g.lineWidth = 1 / v.zoom
        g.strokeStyle = '#fff'
        g.stroke()
      }
    },
    hover(i, e, x, y) {
      if (i) return false
      cursor = [x, y]
      return true
    },
    leave() {
      cursor = null
      return true
    },
    start(i, e, x, y) {
      if (i) return false
      path = {
        points: [[x, y]],
        size: +value('size'),
        target: mode === 'target',
        add: (mode !== 'subtract') !== e.altKey,
      }
      cursor = [x, y]
      return true
    },
    move(i, e, x, y) {
      cursor = [x, y]
      if (path.points.length < 9999) path.points.push(cursor)
    },
    finish(i, e, x, y, cancel) {
      const stroke = path
      path = null
      if (cancel) return
      try {
        const s = state()
        const painted = calculateSelection(doc, { kind: 'brush', points: stroke.points, size: stroke.size })
        if (!painted) return
        const combine = (a) => combineSelection(doc, a, painted, stroke.add ? 'add' : 'subtract')
        if (stroke.target) push({ ...s, target: combine(s.target) })
        else push({ target: s.target, area: combine(s.auto ? invertedSelection(doc, null) : s.area) })
      } catch (error) {
        fail(error)
      }
    },
  })
  schedule(0)
}

function drawTint(g, v, doc, target, area, auto, opacity, distinct, smooth) {
  // Compute the mask only for visible screen pixels. This keeps pan/zoom
  // responsive without a second full-resolution RGBA sampling canvas.
  const { width: w, height: h, zoom: z, x, y } = v
  const tint = document.createElement('canvas')
  tint.width = w
  tint.height = h
  const ctx = tint.getContext('2d')
  const image = ctx.createImageData(w, h)
  for (let j = 0, k = 0; j < h; j++) {
    const yy = Math.floor(y + (j + 0.5 - h / 2) / z)
    for (let i = 0; i < w; i++, k += 4) {
      const xx = Math.floor(x + (i + 0.5 - w / 2) / z)
      if (xx < 0 || xx >= doc.width || yy < 0 || yy >= doc.height) continue
      const red = selectionWeight(target, xx, yy)
      const green = smooth ? 0 : auto ? 255 : selectionWeight(area, xx, yy)
      if (red && (!distinct || !green)) {
        image.data.set([255, 74, 82, Math.round(Math.min(1, opacity + 0.26) * red)], k)
      } else if (green) {
        image.data[k] = 42
        image.data[k + 1] = 229
        image.data[k + 2] = 148
        image.data[k + 3] = green * opacity
      }
    }
  }
  ctx.putImageData(image, 0, 0)
  g.drawImage(tint, x - w / 2 / z, y - h / 2 / z, w / z, h / z)
}
