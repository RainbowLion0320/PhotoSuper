import { escape, field, choose, options, showDialog, onDialogClose } from './ui.js'
import { flatten, locate, renderDocument } from '../core/document.js'
import { displayCanvas } from '../core/color-view.js'
import { lockedPosition } from '../core/align-doc.js'
import { pointOnLayer } from '../core/align-plan.js'
import { userMask } from '../core/user-mask.js'
import { check } from '../core/surface.js'
import { makePhotoPreview } from './background-save.js'
import { linkedCanvas } from './linked-canvas.js'
import { pairEditor, pointEditor } from './align-points.js'

export const projectionNames = {
  auto: '自动',
  perspective: '透视',
  cylindrical: '圆柱',
  spherical: '球面',
  collage: '拼贴',
  affine: '仿射',
  reposition: '重新定位',
}
export const blendNames = { panorama: '全景图', focus: '堆叠图像 · 景深', exposure: '堆叠图像 · 曝光' }
const extentNames = {
  extend: '自动扩展画布',
  keep: '保留原画布',
  bounds: '所有图层边界',
  common: '仅公共区域',
}
const hints = {
  auto: '先检查相邻照片的重叠区域，根据视角选择投影。',
  perspective: '适合平面图与小视角拼接。手动设置至少需要 4 对点。',
  cylindrical: '适合宽幅横向全景。可手动指定水平视角。',
  spherical: '适合多排、广角全景。可手动指定水平视角。',
  collage: '允许移动、旋转与等比缩放。手动设置至少需要 2 对点。',
  affine: '允许倾斜与独立缩放。手动设置至少需要 3 对点。',
  reposition: '只移动图层。手动设置只需 1 对点。',
}
const defaults = { panorama: [12, 3.6, 5], focus: [1.4, 3.6, 5], exposure: [6, 3.6, 1] }
const number = (label, name, value, min, max) =>
  field(label, name, value, 'number', `min="${min}" max="${max}" step="any"`)
const button = (name, caption) => `<button type="button" data-photo="${name}">${caption}</button>`
const toggle = (name, caption, on = false) =>
  `<label><input type="checkbox" name="${name}" ${on ? 'checked' : ''}>${caption}</label>`
const shades = ['#8ee9d1', '#ffc383', '#8dbcff', '#ecadde', '#f1e996', '#abeca3']
const label = (n) => (Number.isFinite(n) ? n.toFixed(2) : '—')
const count = (n) => n.toLocaleString('zh-CN')
function tile(c, src) {
  const g = c.getContext('2d')
  const scale = Math.min(c.width / src.width, c.height / src.height)
  const w = src.width * scale,
    h = src.height * scale
  g.imageSmoothingQuality = 'high'
  g.drawImage(src, (c.width - w) / 2, (c.height - h) / 2, w, h)
}
function frames(ctx, plan, view, crop) {
  if (!plan) return
  const dx = plan.canvas.x + (crop?.x || 0),
    dy = plan.canvas.y + (crop?.y || 0)
  ctx.lineWidth = 1.5 / view.zoom
  ctx.translate(-dx, -dy)
  for (const [j, pose] of plan.poses.entries()) {
    const { width: w, height: h } = pose
    ctx.strokeStyle = shades[j % shades.length]
    ctx.fillStyle = ctx.strokeStyle + '18'
    ctx.beginPath()
    for (const [a, b, c, d] of [
      [0, 0, w, 0],
      [w, 0, w, h],
      [w, h, 0, h],
      [0, h, 0, 0],
    ])
      for (let i = 0; i <= 48; i++)
        ctx.lineTo(...pointOnLayer(pose, a + ((c - a) * i) / 48, b + ((d - b) * i) / 48))
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
  }
}
function sourceMarkup(l, checked, index) {
  return `<label title="${escape(l.name)} · #${l.id}" style="--layer-ink:${shades[index % shades.length]}">
    <input type="checkbox" name="photos" value="${l.id}" ${checked ? 'checked' : ''}>
    <canvas width="92" height="76" aria-hidden="true"></canvas>
    <span><strong>${escape(l.name)}</strong><small>${l.canvas.width} × ${l.canvas.height}${l.type === 'smart' ? ' · 智能' : ''}${lockedPosition(l) ? ' · 锁定' : ''}</small></span>
  </label>`
}
export function alignmentPanel(tab, apply, action, config = {}) {
  const doc = tab.doc,
    align = action === 'autoAlign'
  const candidates = flatten(doc.layers).filter(
    (l) => l.canvas && !l.children && (l.type === 'pixel' || l.type === 'smart'),
  )
  check(candidates.length >= 2, '请在同一文档中放入至少两个像素图层或智能对象')
  const specific = candidates.filter((l) => tab.selected?.includes(l.id)).length >= 2
  const picked = (l) => (specific ? tab.selected.includes(l.id) : !l.hidden)
  const title = config.title || (align ? '自动对齐图层' : '自动混合图层')
  const color = ['RGB', 'Grayscale'].includes(doc.mode)
  const html = `<div class="photoPanel">
    <section class="photoSource">
      <div class="photoRow"><b>源图层 <span data-total></span></b>${button('all', '全选')}</div>
      <div class="photoList">${candidates
        .map((l, i) => sourceMarkup(l, picked(l), i))
        .reverse()
        .join('')}</div>
      <div class="note" data-source-note></div>
    </section>
    <section class="photoViewer">
      <div class="photoRow"><select data-photo="view" aria-label="查看内容"></select><span class="note" data-zoom></span>${button('fit', '适合')}${button('actual', '100%')}</div>
      <div class="photoView"><canvas tabindex="0" aria-label="查看合成效果"></canvas></div>
      ${pairEditor}
      <div class="photoProgress" role="status"><span data-photo-summary></span><span data-photo-report></span></div>
      <div class="photoRow"><span data-photo-status class="note"></span>${button('preview', '更新预览')}</div>
    </section>
    <section class="photoSettings">
      <div class="photoRow photoControl">${toggle('align', align ? '对齐图层' : '先对齐图层', align || config.align)}</div>
      <div data-align>
        ${choose('投影', 'projection', projectionNames, config.projection || 'auto')}
        ${choose('画布', 'extent', extentNames, config.extent || 'extend')}
        ${choose('精度', 'accuracy', { normal: '标准', quick: '快速', fine: '精细' }, 'normal')}
        ${choose('插值', 'interpolation', { bicubic: '双三次', bilinear: '双线性', nearest: '邻近' }, 'bicubic')}
        <label class="field" data-curved hidden><span>视角 °</span><input type="number" name="fov" min="10" max="155" step="any" placeholder="自动估计"></label>
        <div class="note" data-plan-hint></div>
        ${button('points', '校对对应点…')}
      </div>
      <div class="photoRow photoControl">${toggle('blend', align ? '对齐后混合' : '混合图层', !align || config.blend)}</div>
      <div data-blend>
        ${choose('方法', 'method', blendNames, config.method || 'panorama')}
        ${number('羽化 px', 'feather', 12, 0, 512)}
        <div data-local>${number('半径 px', 'radius', 3.6, 0.25, 200)}${number('强度', 'strength', 5, 0.1, 24)}</div>
        ${toggle('seamless', '统一色调和颜色', color)}
        ${toggle('trim', '裁去透明边缘', config.trim)}
        <div data-blend-hint class="note"></div>
      </div>
      ${choose('参考层', 'reference', { '': '自动' }, '')}
    </section>
  </div>`
  let form,
    controls,
    points,
    source,
    active,
    result,
    controller,
    timer,
    closed = false,
    view,
    previous,
    job,
    completed = false
  const list = () => controls.filter((v) => v.check.checked).map((v) => v.l)
  const q = (s) => form.querySelector(s)
  const named = (k) => form.elements.namedItem(k)
  const tool = (k) => q('[data-photo="' + k + '"]')
  const status = (msg, warn = false) => {
    const s = q('[data-photo-status]')
    s.textContent = msg
    s.classList.toggle('attention', warn)
  }
  function read() {
    const ids = list().map((l) => l.id)
    check(ids.length >= 2 && ids.length <= 64, '请选择 2 到 64 个图层')
    check(!points.active(), '请补齐另一张照片的对应点，或撤销未完成的点')
    const steps = []
    const ref = named('reference').value ? { reference: +named('reference').value } : {}
    if (named('align').checked) {
      const projection = named('projection').value
      const controls = points.values()
      const fov = +named('fov').value
      steps.push({
        op: 'autoAlign',
        ids,
        projection,
        extent: named('extent').value,
        accuracy: named('accuracy').value,
        interpolation: named('interpolation').value,
        ...ref,
        ...(controls.length ? { controls } : {}),
        ...(!named('fov').disabled && fov ? { fov } : {}),
      })
    }
    if (named('blend').checked) {
      const method = named('method').value
      steps.push({
        op: 'autoBlend',
        ids,
        method,
        seamless: !named('seamless').disabled && named('seamless').checked,
        trim: named('trim').checked,
        feather: +named('feather').value,
        ...(method !== 'panorama'
          ? { radius: +named('radius').value, strength: +named('strength').value }
          : {}),
        ...ref,
      })
    }
    check(steps.length, '请选中对齐或混合')
    return steps
  }
  function details() {
    const {
      doc: d,
      session: { alignment: p, blending: b },
    } = result
    const lines = [count(d.width) + ' × ' + count(d.height) + ' px']
    const stats = []
    if (p) {
      lines.push(projectionNames[p.projection] + (p.fov ? ' ' + label(p.fov) + '°' : ''))
      stats.push(count(p.count) + ' 对点', '中位差 ' + label(p.median) + ' px', 'P90 ' + label(p.p90) + ' px')
    }
    if (b) {
      const adj = b.layers.filter((l) => l.adjustment)
      lines.push(b.layers.length + ' 张蒙版' + (adj.length ? ' · ' + adj.length + ' 个调整层' : ''))
      if (!p) stats.push('重叠 ' + count(b.shared) + ' px', '覆盖 ' + count(Math.round(b.area)) + ' px')
    }
    q('[data-photo-summary]').textContent = lines.join('  ·  ')
    q('[data-photo-report]').textContent = stats.join('  ·  ')
    status(
      p?.status === 'review' ? '误差较大，建议校对对应点' : result.worker ? '后台预览就绪' : '预览就绪',
      p?.status === 'review',
    )
  }
  function display() {
    const choice = tool('view').value
    const pair = choice === 'points'
    q('.photoView').hidden = pair
    points.show(pair, result?.session.alignment)
    if (pair) {
      q('[data-zoom]').textContent = ''
      return
    }
    if (!source && (choice === 'before' || !result)) source = displayCanvas(doc, renderDocument(doc))
    const before = choice === 'before' || !result
    const d = before ? doc : result.doc
    active = { frame: before ? source : result.preview, choice }
    if (choice.startsWith('mask-') && result) {
      const mask = userMask(locate(d, +choice.slice(5)).l)
      active.mask = mask
    }
    view.resize(d.width, d.height)
    if (previous?.width !== d.width || previous?.height !== d.height) view.focus()
    previous = d
    view.draw()
  }
  function views(fallback = 'preview') {
    const menu = tool('view'),
      last = menu.value
    const choices = { preview: '合成预览', before: '操作前' }
    if (named('align').checked) {
      choices.outlines = '图层范围'
      choices.points = '对应点'
    }
    if (result?.session.blending)
      for (const l of result.session.blending.layers)
        choices['mask-' + l.mask] = '蒙版 · ' + locate(doc, l.id).l.name
    menu.innerHTML = options(choices, Object.hasOwn(choices, last) ? last : fallback)
  }
  function stop() {
    clearTimeout(timer)
    job = null
    controller?.abort()
    controller = null
    q('.photoPanel').setAttribute('aria-busy', 'false')
    tool('preview').textContent = '更新预览'
    form.querySelector('.primary').disabled = false
  }
  function invalidate(auto = true) {
    stop()
    result = null
    delete q('.photoPanel').dataset.review
    q('[data-photo-summary]').textContent = ''
    q('[data-photo-report]').textContent = ''
    q('#formerror').textContent = ''
    status(points.active() ? '等待另一侧的对应点' : '设置已更改')
    const count = points.values().reduce((n, p) => n + p.points.length, 0)
    tool('points').textContent = count ? '校对对应点 · ' + count + ' 对' : '校对对应点…'
    if (tool('view').value !== 'points' || !named('align').checked) {
      views()
      display()
    }
    if (
      auto &&
      !points.active() &&
      tool('view').value !== 'points' &&
      doc.width * doc.height * list().length < 18000000
    )
      timer = setTimeout(preview, 310)
  }
  async function preview() {
    if (closed) return
    stop()
    q('#formerror').textContent = ''
    const ctrl = (controller = new AbortController())
    try {
      if (!form.reportValidity()) return
      const steps = read()
      const run = (job = makePhotoPreview(doc, ctrl.signal, steps))
      q('.photoPanel').setAttribute('aria-busy', 'true')
      tool('preview').textContent = '取消计算'
      form.querySelector('.primary').disabled = true
      status('正在分析 ' + list().length + ' 张照片…')
      const product = await run
      if (closed || ctrl.signal.aborted || job !== run) return
      result = product
      views()
      if (tool('view').value === 'points' || tool('view').value === 'before') tool('view').value = 'preview'
      display()
      details()
      return product
    } catch (e) {
      if (!closed && !ctrl.signal.aborted) {
        result = null
        status('未应用任何变化', true)
        q('#formerror').textContent = e.message
      }
    } finally {
      if (controller === ctrl) stop()
    }
  }
  function setSource() {
    const selected = list(),
      field = named('reference'),
      value = field.value
    field.innerHTML =
      '<option value="">自动</option>' +
      selected.map((l) => `<option value="${l.id}">${escape(l.name)}</option>`).join('')
    field.value = selected.some((l) => l.id === +value) ? value : ''
    q('[data-total]').textContent = selected.length + ' / ' + controls.length
    const all = selected.length === controls.length
    tool('all').textContent = all ? '取消全选' : '全选'
    tool('points').disabled = selected.length < 2
    q('[data-source-note]').textContent = selected.some((l) => userMask(l))
      ? '已有蒙版会保留，新蒙版将放在独立组上。'
      : '按图层顺序合成。勾选要参与处理的照片。'
    points.set(selected)
    for (const [j, l] of selected.entries())
      controls
        .find((v) => v.l === l)
        .check.closest('label')
        .style.setProperty('--layer-ink', shades[j % shades.length])
    if (selected.length < 2) tool('view').value = 'preview'
  }
  function settings(reset = false) {
    const method = named('method').value,
      projection = named('projection').value
    const pano = method === 'panorama',
      curved = ['spherical', 'cylindrical'].includes(projection)
    const aligning = named('align').checked,
      blending = named('blend').checked
    for (const k of ['align', 'blend']) {
      const el = q('[data-' + k + ']')
      const on = named(k).checked
      el.hidden = !on
      for (const field of el.querySelectorAll('input,select')) field.disabled = !on
    }
    named('fov').disabled = !curved || !aligning
    q('[data-curved]').hidden = !curved
    q('[data-plan-hint]').textContent = hints[projection]
    q('[data-local]').hidden = pano
    for (const name of ['radius', 'strength']) named(name).disabled = pano || !blending
    if (reset) {
      for (const [j, n] of ['feather', 'radius', 'strength'].entries()) named(n).value = defaults[method][j]
      named('seamless').checked = pano && color
    }
    named('seamless').disabled = !color || method === 'exposure' || !blending
    q('[data-blend-hint]').textContent = pano
      ? '沿重叠区寻找接缝。可在图层面板直接修改蒙版。'
      : method === 'focus'
        ? '优先保留清晰纹理。调低强度可减轻焦点边缘的光晕。'
        : '从各张照片中选取曝光适中的区域。'
  }
  async function commit() {
    if (job || completed) return false
    const current = result || (await preview())
    if (!current || closed) return false
    if (!result || JSON.stringify(current.steps) !== JSON.stringify(read())) return false
    if (current.session.alignment?.status === 'review' && q('.photoPanel').dataset.review !== 'ok') {
      q('.photoPanel').dataset.review = 'ok'
      status('误差较大，请检查后再次确认', true)
      return false
    }
    const both = current.steps.length === 2
    const step = both
      ? '自动对齐并混合图层'
      : current.steps[0].op === 'autoAlign'
        ? '自动对齐图层'
        : '自动混合图层'
    const keep = current.session.blending?.layers.map((l) => l.mask) ?? current.steps[0].ids
    apply(current.steps, step, keep, current)
    completed = true
  }
  showDialog(title, html, '确定', commit, (el) => {
    form = el
    controls = candidates.map((l) => {
      const check = q('[name="photos"][value="' + l.id + '"]')
      tile(check.nextElementSibling, l.canvas)
      return { l, check }
    })
    points = pointEditor(q('.photoPairs'), doc, () => invalidate(false))
    view = linkedCanvas([q('.photoView canvas')], doc, {
      zoom: (z) => {
        if (tool('view').value !== 'points') q('[data-zoom]').textContent = Number((z * 100).toFixed(1)) + '%'
      },
      draw(ctx, _, v) {
        if (!active) return
        const { frame, mask, choice } = active
        if (mask) {
          ctx.fillStyle = mask.defaultColor === 0 ? '#000' : '#fff'
          ctx.fillRect(0, 0, frame.width, frame.height)
          ctx.drawImage(mask.canvas, mask.left, mask.top)
        } else ctx.drawImage(frame, 0, 0)
        if (choice === 'outlines' && result)
          frames(ctx, result.session.alignment, v, result.session.blending?.crop)
      },
    })
    tool('all').onclick = () => {
      const on = list().length < controls.length
      controls.forEach((v) => (v.check.checked = on))
      setSource()
      invalidate()
    }
    tool('preview').onclick = () => {
      if (job) {
        stop()
        status('已取消计算')
      } else preview()
    }
    tool('fit').onclick = () => (tool('view').value === 'points' ? points.fit() : view.focus())
    tool('actual').onclick = () => (tool('view').value === 'points' ? points.actual() : view.scale(1))
    tool('points').onclick = () => {
      tool('view').value = 'points'
      display()
    }
    tool('view').onchange = display
    form.addEventListener('input', (e) => {
      if (!e.target.name) return
      if (e.target.name === 'photos') setSource()
      settings(e.target.name === 'method')
      invalidate()
    })
    onDialogClose(form, () => {
      closed = true
      stop()
      view.close()
      points.close()
      config.closed?.(completed)
    })
    setSource()
    settings(true)
    invalidate()
  })
}
