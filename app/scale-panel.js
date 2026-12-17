import { segmentation } from './subject-provider.js'
import { floating } from './adjust.js'
import { choose } from './ui.js'
import { icon } from './icons.js'
import { linkedCanvas } from './linked-canvas.js'
import { pixelJobs } from './pixel-job.js'
import { check, surface } from '../core/surface.js'
import { calculateSelection } from '../core/selection.js'
import { userMask } from '../core/user-mask.js'
import { prepareSubject } from '../core/subject.js'
import { alphaLocked } from '../core/layer-options.js'
import { anchors } from '../core/geometry-plan.js'
import { carve } from '../core/seam-carving.js'
import {
  scaleJob,
  scaleOffsets,
  scaleSource,
  scaleOutputs,
  scaleScopes,
  preparedScale,
  scaledPixels,
} from '../core/content-scale.js'

const action = (k, text, ic) =>
  `<button data-act="${k}" title="${text}">${ic ? icon(ic, 15) : ''}${text}</button>`
const tick = (name, text, on = false) =>
  `<label><input type="checkbox" name="${name}" ${on ? 'checked' : ''}>${text}</label>`
const range = (k, text, value, min = 0, max = 100) =>
  `<label class="repairRange">${text}<input type="range" name="${k}" min="${min}" max="${max}" value="${value}"><output>${value}</output></label>`
const sizeInput = (k, text, n) =>
  `<label>${text}<input type="number" name="${k}" min="1" max="16384" value="${n}"></label>`
const colors = { protect: '#39dcac', remove: '#fc5c64', erase: '#eeeeee' }
const positions = ['左上', '上', '右上', '左', '中心', '右', '左下', '下', '右下']
const stamp = (ctx, x, y, w, h) => {
  ctx.fillStyle = '#303237'
  ctx.fillRect(x, y, w, h)
}
function maskOverlay(src) {
  const { width, height, protect, remove } = src
  if (!protect && !remove) return
  const canvas = surface(width, height),
    g = canvas.getContext('2d')
  const view = g.createImageData(width, height)
  for (let i = 0, k = 0; i < width * height; i++, k += 4) {
    const p = protect?.[i],
      r = remove?.[i]
    if (!p && !r) continue
    view.data[k] = p ? 57 : 252
    view.data[k + 1] = p ? 220 : 92
    view.data[k + 2] = p ? 172 : 100
    view.data[k + 3] = 0.54 * (p || r)
  }
  g.putImageData(view, 0, 0)
  return canvas
}
export function contentScalePanel({ tab, active, apply }) {
  const { doc, id } = tab,
    l = active()
  check(doc.compatibility.editable && !doc.fixedChannels, '该模式无法缩放单独图层，请先制作 RGB 图层副本')
  const editable =
    l.type === 'pixel' &&
    !l.locked &&
    !l.protected?.composite &&
    !l.protected?.position &&
    !alphaLocked(l) &&
    !l.extraLayerChannels?.length
  const output = editable ? 'current' : 'new'
  let base = scaleSource(doc, l, { scope: 'layer', output })
  const full =
    !doc.artboards && base.x === 0 && base.y === 0 && base.width === doc.width && base.height === doc.height
  const masks = {
    none: '无',
    ...(doc.selection ? { selection: '当前选区' } : {}),
    ...(userMask(l) ? { mask: '图层蒙版' } : {}),
    ...(l.vectorMask ? { vector: '矢量蒙版' } : {}),
    transparency: '不透明像素',
  }
  for (const [i, p] of (doc.plates || []).entries()) masks['c' + i] = p.name
  const jobs = pixelJobs()
  let view,
    preview,
    prepared,
    timer,
    overlay,
    request = 0,
    autoMask,
    showLinear = false,
    brush = 'protect',
    cursor,
    anchor = 'center'
  let vw = base.width,
    vh = base.height,
    drag,
    strokes = [],
    undone = []
  const size = Math.max(5, Math.round(Math.min(vw, vh) * 0.08))
  const { box, q } = floating(
    '内容识别缩放',
    `
   <div class="repairBar">
   <div class="repairSet">${action('protect', '保护', 'Plus')}${action('remove', '优先移除', 'Minus')}${action('erase', '擦除标记', 'Eraser')}</div>
   ${range('size', '画笔', size, 1, Math.min(4096, Math.max(220, size * 5)))}
   ${action('undo', '撤销', 'Undo2')}${action('redo', '重做', 'Redo2')}${action('clear', '清除标记')}
   <i></i>${action('fit', '适合窗口')}<button data-act="zoom" title="实际像素"></button></div>
   <div class="repairBody"><div class="repairPanes">
    <div><div class="repairLabel"><b>原图</b><span><i></i>保护 <i></i>移除</span></div><canvas class="samplingView" aria-label="标记要保护的区域" tabindex="0"></canvas></div>
    <div><div class="repairLabel"><b data-preview>预览</b><button data-linear>按住对比普通缩放</button></div><canvas class="resultView" aria-label="内容识别缩放预览" tabindex="0"></canvas></div>
   </div><div class="repairControls">
    <h4>尺寸与位置</h4>
    ${choose('范围', 'scope', doc.selection ? scaleScopes : { layer: '完整图层' }, 'layer')}
    <div class="scaleSize">${sizeInput('width', '宽', vw)}${sizeInput('height', '高', vh)}<span>px</span></div>
    <div class="scaleLayout"><div class="scaleAnchor" aria-label="固定参考点">${anchors.map((k, i) => `<button data-anchor="${k}" title="${positions[i]}"></button>`).join('')}</div>
    <div>${tick('link', '约束比例')}<div class="repairSet">${action('square', '1∶1')}${action('wide', '16∶9')}${action('portrait', '4∶5')}</div></div></div>
    ${tick('resizeCanvas', '同步更改画布', full && doc.layers.length === 1)}
    ${tick('copy', '保留原选区像素')}
    ${tick('linkedMask', '同步变换图层蒙版', true)}
    <h4>内容保护</h4>
    ${range('amount', '数量', 100)}
    ${choose('保护', 'protect', { ...masks, subject: '识别主体' }, doc.selection ? 'selection' : 'none')}
    ${choose('移除', 'remove', masks, 'none')}
    ${tick('skin', '保护肤色')}
    ${range('rigidity', '保持直线', 20)}
    <h4>输出设置</h4>
    ${choose('输出到', 'output', editable ? scaleOutputs : { new: scaleOutputs.new }, output)}
    ${choose('精度', 'quality', { draft: '快速', normal: '标准', precise: '精细' }, 'normal')}
    <details><summary>高级选项</summary>
    ${choose('顺序', 'order', { auto: '自动', width: '宽度优先', height: '高度优先' }, 'auto')}
    ${choose('插值', 'interpolation', { nearest: '邻近', bilinear: '两次线性', bicubic: '两次立方' }, 'bicubic')}
    </details>
   </div></div><div class="repairFoot"><span class="repairStatus" role="status"></span><span>左图涂抹标记 · 右图拖动边框 · 滚轮缩放</span></div>`,
    () => {
      check(prepared, '请等待预览完成')
      apply(prepared, '内容识别缩放')
    },
    () => {
      request++
      clearTimeout(timer)
      jobs.close()
      view?.close()
    },
  )
  box.classList.add('repairPanel', 'scalePanel')
  const field = (k) => q('[name="' + k + '"]'),
    val = (k) => field(k).value,
    flag = (k) => field(k).checked
  const btn = (k) => q('[data-act="' + k + '"]'),
    accept = q('[data-commit]'),
    status = q('.repairStatus')
  const inputs = [q('.samplingView'), q('.resultView')]
  field('scope').closest('label').hidden = !doc.selection
  field('linkedMask').closest('label').hidden = !userMask(l)?.canvas
  function op() {
    const scope = val('scope')
    const o = {
      op: 'contentScale',
      id,
      output: val('output'),
      scope,
      width: +val('width'),
      height: +val('height'),
      anchor,
      skin: flag('skin'),
      amount: +val('amount') / 100,
      rigidity: +val('rigidity') / 100,
      quality: val('quality'),
      interpolation: val('interpolation'),
      order: val('order'),
      linkedMask: flag('linkedMask'),
      copy: flag('copy'),
      resizeCanvas: scope === 'layer' && full && flag('resizeCanvas'),
      strokes,
    }
    for (const k of ['protect', 'remove']) {
      const value = val(k)
      if (value === 'subject') {
        if (autoMask) o.protectArea = autoMask
      } else if (/^c\d+$/.test(value)) o[k + 'Channel'] = +value.slice(1)
      else o[k] = value
    }
    return o
  }
  function fail(e) {
    accept.disabled = true
    prepared = null
    status.classList.add('failed')
    status.textContent = e.message
  }
  function centered(w, h) {
    return [(vw - w) / 2, (vh - h) / 2]
  }
  function updateBounds() {
    vw = Math.max(base.width, +val('width') || 0)
    vh = Math.max(base.height, +val('height') || 0)
    view?.resize(vw, vh)
    view?.draw()
  }
  async function refresh(token) {
    try {
      if (val('protect') === 'subject' && !autoMask) {
        status.textContent = '正在识别主体…'
        const params = await prepareSubject(
          doc,
          { op: 'select', kind: 'subject', merged: false },
          l,
          segmentation,
        )
        if (request !== token) return
        autoMask = calculateSelection(doc, params, l)
        check(autoMask, '未识别到明确主体，请在左图标记')
      }
      const options = op()
      const { src, base: input, params } = scaleJob(doc, l, options)
      base = input
      overlay = maskOverlay(src)
      updateBounds()
      const { width: w, height: h } = params
      status.textContent = '正在分析图像…'
      const same = w === base.width && h === base.height
      const ready = (plan) => {
        if (!box.open || token !== request) return
        try {
          const b = scaleOffsets(base, options)
          preview = same
            ? base.source.canvas
            : scaledPixels(base, b, plan, doc.depth, options.interpolation).canvas
          prepared = { ...options, [preparedScale]: plan }
          q('[data-preview]').textContent = '预览 · ' + w + ' × ' + h
          status.textContent = same
            ? '更改宽高，或拖动右图边框'
            : plan.protectedHits
              ? '目标过窄，部分保护区域仍会缩放'
              : '宽 ' +
                Math.round((100 * w) / base.width) +
                '%　高 ' +
                Math.round((100 * h) / base.height) +
                '%'
          accept.disabled = same
          view.draw()
        } catch (e) {
          fail(e)
        }
      }
      if (same) return ready(carve(src, params))
      const job = { kind: 'contentScale', src, params }
      const transfer = [src.data, src.protect, src.remove].filter(Boolean).map((a) => a.buffer)
      jobs.run(job, transfer, ready, fail, () => carve(scaleJob(doc, l, options).src, params))
    } catch (e) {
      if (token === request) fail(e)
    }
  }
  function update(delay = 140) {
    clearTimeout(timer)
    jobs.cancel()
    const token = ++request
    accept.disabled = true
    status.classList.remove('failed')
    status.textContent = '正在准备预览…'
    prepared = null
    btn('undo').disabled = !strokes.length
    btn('redo').disabled = !undone.length
    btn('clear').disabled = !strokes.length
    const part = val('scope') === 'selection'
    field('resizeCanvas').closest('label').hidden = !full || part
    field('copy').closest('label').hidden = !part || val('output') === 'new'
    field('linkedMask').closest('label').hidden = part || !userMask(l)?.canvas || val('output') === 'new'
    view?.draw()
    timer = setTimeout(() => refresh(token), delay)
  }
  function setMode(k) {
    brush = k
    for (const m of Object.keys(colors)) btn(m).classList.toggle('chosen', m === k)
    view?.draw()
  }
  function changeSize(w, h, byWidth = true) {
    if (flag('link')) {
      if (byWidth) h = (w * base.height) / base.width
      else w = (h * base.width) / base.height
    }
    const limit = (v) => Math.round(Math.max(1, Math.min(16384, v)))
    field('width').value = limit(w)
    field('height').value = limit(h)
  }
  function resizeTo(ratio) {
    field('link').checked = false
    changeSize(
      base.width / base.height > ratio ? base.height * ratio : base.width,
      base.width / base.height > ratio ? base.height : base.width / ratio,
    )
    update(0)
  }
  function setAnchor(k) {
    anchor = k
    for (const b of box.querySelectorAll('[data-anchor]'))
      b.setAttribute('aria-pressed', b.dataset.anchor === anchor)
    update()
  }
  for (const b of box.querySelectorAll('[data-anchor]')) b.onclick = () => setAnchor(b.dataset.anchor)
  for (const k of Object.keys(colors)) btn(k).onclick = () => setMode(k)
  setMode(brush)
  btn('fit').onclick = () => view.focus()
  btn('zoom').onclick = () => view.scale(1)
  btn('square').onclick = () => resizeTo(1)
  btn('wide').onclick = () => resizeTo(16 / 9)
  btn('portrait').onclick = () => resizeTo(4 / 5)
  btn('clear').onclick = () => {
    undone = strokes.slice().reverse()
    strokes = []
    update()
  }
  btn('undo').onclick = () => {
    if (strokes.length) {
      undone.push(strokes.pop())
      update()
    }
  }
  btn('redo').onclick = () => {
    if (undone.length) {
      strokes.push(undone.pop())
      update()
    }
  }
  for (const e of box.querySelectorAll('input,select'))
    e.oninput = () => {
      if (e.type === 'range') e.nextElementSibling.textContent = e.value
      if (e.name === 'size') {
        view.draw()
        return
      }
      if (e.name === 'scope') {
        try {
          base = scaleSource(doc, l, op())
          preview = base.source.canvas
          field('width').value = base.width
          field('height').value = base.height
          if (val('protect') === 'selection' && e.value === 'selection') field('protect').value = 'none'
        } catch (error) {
          return fail(error)
        }
      }
      if (
        ['width', 'height', 'link'].includes(e.name) &&
        flag('link') &&
        +val('width') > 0 &&
        +val('height') > 0
      )
        changeSize(+val('width'), +val('height'), e.name !== 'height')
      update()
    }
  const compare = q('[data-linear]')
  const restore = () => {
    showLinear = false
    view.draw()
  }
  compare.onpointerdown = (e) => {
    compare.setPointerCapture(e.pointerId)
    showLinear = true
    view.draw()
  }
  compare.onpointerup = compare.onpointercancel = compare.onlostpointercapture = restore
  function outline(g, x, y, w, h, z) {
    g.lineWidth = 1 / z
    g.strokeStyle = '#99ffdd'
    g.strokeRect(x, y, w, h)
    for (let i = 0; i < 9; i++) {
      if (i === 4) continue
      const xx = x + ((i % 3) * w) / 2 - 4 / z,
        yy = y + (Math.floor(i / 3) * h) / 2 - 4 / z
      g.fillStyle = '#ededed'
      g.fillRect(xx, yy, 8 / z, 8 / z)
      g.strokeStyle = '#272b2f'
      g.strokeRect(xx, yy, 8 / z, 8 / z)
    }
  }
  function draw(g, i, state) {
    const z = state.zoom
    if (!i) {
      const [left, top] = centered(base.width, base.height)
      g.translate(left, top)
      stamp(g, 0, 0, base.width, base.height)
      g.drawImage(base.source.canvas, 0, 0)
      if (overlay) g.drawImage(overlay, 0, 0)
      if (drag?.stroke) {
        const s = drag.stroke
        g.lineCap = g.lineJoin = 'round'
        g.lineWidth = s.size
        g.strokeStyle = colors[s.mode]
        g.globalAlpha = 0.52
        g.beginPath()
        for (const [x, y] of s.points) g.lineTo(x - base.x, y - base.y)
        const [x, y] = s.points.at(-1)
        g.lineTo(x - base.x + 0.01, y - base.y)
        g.stroke()
        g.globalAlpha = 1
      }
      if (cursor) {
        g.beginPath()
        g.arc(cursor[0] - left, cursor[1] - top, +val('size') / 2, 0, Math.PI * 2)
        g.lineWidth = 2.5 / z
        g.strokeStyle = '#1a1c20'
        g.stroke()
        g.lineWidth = 1 / z
        g.strokeStyle = colors[brush]
        g.stroke()
      }
    } else {
      const w = +val('width'),
        h = +val('height')
      if (!w || !h) return
      const [x, y] = centered(w, h)
      stamp(g, x, y, w, h)
      const source = showLinear || drag?.resize || !preview ? base.source.canvas : preview
      g.drawImage(source, x, y, w, h)
      outline(g, x, y, w, h, z)
    }
  }
  function edge(x, y) {
    const w = +val('width'),
      h = +val('height'),
      [u, v] = centered(w, h)
    const fuzz = 10 / view.zoom()
    if (x < u - fuzz || x > u + w + fuzz || y < v - fuzz || y > v + h + fuzz) return
    const dx = Math.abs(x - u) < fuzz ? -1 : Math.abs(x - u - w) < fuzz ? 1 : 0
    const dy = Math.abs(y - v) < fuzz ? -1 : Math.abs(y - v - h) < fuzz ? 1 : 0
    if (dx || dy) return { dx, dy }
  }
  const local = (x, y) => [x - (vw - base.width) / 2 + base.x, y - (vh - base.height) / 2 + base.y]
  view = linkedCanvas(
    inputs,
    { width: vw, height: vh },
    {
      draw,
      zoom: (z) => (btn('zoom').textContent = Math.round(z * 100) + '%'),
      hover(i, e, x, y) {
        cursor = i ? null : [x, y]
        const p = i && edge(x, y)
        if (i)
          inputs[i].style.cursor = !p
            ? 'grab'
            : !p.dy
              ? 'ew-resize'
              : !p.dx
                ? 'ns-resize'
                : p.dx === p.dy
                  ? 'nwse-resize'
                  : 'nesw-resize'
        return !i
      },
      leave() {
        cursor = null
        return true
      },
      start(i, e, x, y) {
        if (i) {
          const resize = edge(x, y)
          if (!resize) return false
          drag = { resize, x, y, w: +val('width'), h: +val('height') }
        } else {
          const mode = e.altKey ? (brush === 'protect' ? 'remove' : 'protect') : brush
          drag = { stroke: { mode, size: +val('size'), points: [local(x, y)] } }
        }
        clearTimeout(timer)
        jobs.cancel()
        request++
        accept.disabled = true
        return true
      },
      move(i, e, x, y) {
        if (drag?.resize) {
          const { dx, dy } = drag.resize
          changeSize(drag.w + 2 * dx * (x - drag.x), drag.h + 2 * dy * (y - drag.y), !!dx)
        } else if (drag?.stroke) {
          cursor = [x, y]
          const p = local(x, y),
            old = drag.stroke.points.at(-1)
          if (Math.hypot(old[0] - p[0], old[1] - p[1]) > 0.4) drag.stroke.points.push(p)
        }
      },
      finish(i, e, x, y, cancelled) {
        if (drag?.stroke && !cancelled) {
          strokes.push(drag.stroke)
          undone = []
        }
        if (drag?.resize && cancelled) {
          field('width').value = drag.w
          field('height').value = drag.h
        }
        drag = null
        update(30)
      },
    },
  )
  box.addEventListener('keydown', (e) => {
    if (e.target.matches('input[type=number]')) return
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') {
      e.preventDefault()
      btn(e.shiftKey ? 'redo' : 'undo').click()
    }
    if (e.key === '[' || e.key === ']') {
      field('size').value = +val('size') + (e.key === '[' ? -5 : 5)
      field('size').oninput()
    }
    if (e.key === 'Enter' && !e.target.matches('button,select')) {
      e.preventDefault()
      accept.click()
    }
  })
  setAnchor(anchor)
}
