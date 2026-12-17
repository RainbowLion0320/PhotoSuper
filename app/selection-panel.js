import { prepareSubject } from '../core/subject.js'
import { selectionTask, recognitionEngines } from './subject-provider.js'
import { applyOperation, renderDocument, snapshot } from '../core/document.js'
import { check } from '../core/surface.js'
import { selectionPreview } from '../core/selection-preview.js'
import { combineSelection, describeSelection, invertedSelection } from '../core/selection-mask.js'
import { sampleSource, colorRange } from '../core/selection-color.js'
import { refineSelection } from '../core/selection-refine.js'
import { shapeSelection } from '../core/selection-shape.js'
import { calculateSelection } from '../core/selection.js'
import { wandMatches } from '../core/wand.js'
import { displayCanvas } from '../core/color-view.js'
import { userMask } from '../core/user-mask.js'
import { icon } from './icons.js'
import { options, btn, escape } from './ui.js'

const ranges = {
  sampled: '取样颜色',
  reds: '红色',
  yellows: '黄色',
  greens: '绿色',
  cyans: '青色',
  blues: '蓝色',
  magentas: '洋红',
  highlights: '高光',
  midtones: '中间调',
  shadows: '阴影',
  skin: '肤色',
}
const views = {
  overlay: '叠加',
  black: '黑底',
  white: '白底',
  mask: '黑白',
  cutout: '透明背景',
  original: '原图',
}
function slider(key, label, value, min, max, unit = '', step = 1) {
  const attrs = `min="${min}" max="${max}" step="${step}" value="${value}"`
  return `<div class="selSlider" data-for="${key}"><div><span>${label}</span><input type="number" name="${key}" aria-label="${label}" ${attrs}><small>${unit}</small></div><input type="range" aria-label="${label}滑杆" ${attrs}></div>`
}
const flag = (key, label, checked = false) =>
  `<label class="selCheck"><input type="checkbox" name="${key}" ${checked ? 'checked' : ''}>${label}</label>`
const field = (name, label, choices, selected) =>
  `<label class="selPair">${label}<select name="${name}">${options(choices, selected)}</select></label>`
const action = (key, ico, title, shortcut = '') =>
  btn(key, ico, title + (shortcut ? ' ' + shortcut : ''), '', 18, 'type="button"')
const clamp = (a, b, c) => Math.max(b, Math.min(c, a))
const hex = (p) =>
  '#' +
  p
    .slice(0, 3)
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')
export function refineDialog(host, kind, settings) {
  const t = host.tab(),
    d = t.doc,
    layer = host.active(),
    range = kind === 'colorRange',
    matching = kind === 'match',
    title = matching ? '相似颜色预览' : range ? '色彩范围' : '选择并遮住'
  const image = matching ? displayCanvas(d, renderDocument(d)) : renderDocument(d),
    { width: w, height: h } = image
  const source = matching
    ? null
    : range && !settings.merged
      ? sampleSource(d, layer, false)
      : image.getContext('2d').getImageData(0, 0, w, h)
  const outputs = { selection: '选区', channel: '新建通道' }
  if (!d.fixedChannels) {
    if (!layer.locked && !userMask(layer)) outputs.mask = '图层蒙版'
    if (!layer.locked && !layer.background) outputs.newMasked = '新建带蒙版的图层'
    if (layer.canvas) outputs.copy = '新建图层'
  }
  const box = document.createElement('dialog')
  box.className = 'selectionPanel'
  box.setAttribute('aria-label', title)
  const samples = [],
    exclude = []
  box.innerHTML = `<div class="selHeading">${icon(matching ? 'Wand' : range ? 'Pipette' : 'Lasso', 18)}<strong>${title}</strong><span>${escape(layer.name)}</span><div class="grow"></div>
    ${matching ? btn('seed', 'Lasso', '按住查看匹配前的取样选区', '取样区') : !range ? field('engine', '识别方式', recognitionEngines, settings.engine || 'auto') + btn('subject', null, '重新选择主体', '选择主体') + btn('people', null, '识别画面中的人物', '选择人物') : ''}
    ${btn('original', 'Eye', '按住查看原图', '原图')}${btn('close', 'X', '关闭')}</div>
   <div class="selCenter">
    <div class="selTools">
     ${matching ? '' : range ? action('sample', 'Pipette', '吸管', 'I') : action('refine', 'Paintbrush', '调整边缘画笔', 'R')}
     ${action('add', range ? 'SquarePlus' : 'Brush', range || matching ? '添加取样' : '添加到选区', range ? '⇧' : 'B')}
     ${action('subtract', range ? 'SquareMinus' : 'Eraser', range || matching ? '减去取样' : '从选区减去', range ? '⌥' : 'E')}
     <hr>${action('hand', 'Hand', '抓手工具', 'H')}
     <div class="grow"></div>${action('undo', 'Undo2', '撤销笔迹或取样', '⌘Z')}
    </div>
    <div class="selWorkspace">
      <div class="selStage"><div class="checked selArt"><canvas></canvas><div class="selSamples"></div></div><i class="selCursor"></i></div>
      <div class="selFoot">${btn('minus', 'Minus', '缩小')}<button data-action="fit">适合窗口</button>${btn('plus', 'Plus', '放大')}
       <div class="grow"></div><span class="selStats"></span></div>
    </div>
    <aside class="selControls">
      <section>${field('view', '视图', views, range ? 'mask' : 'overlay')}${slider('opacity', '不透明度', 55, 0, 100, '%')}</section>
      ${
        matching
          ? `<section><b>取样选区</b>
             ${field('method', '范围', { similar: '选取相似 · 整幅图', grow: '扩大选取 · 相连' }, settings.method || 'similar')}
             ${d.fixedChannels ? '' : field('colorMatch', '颜色匹配', wandMatches, settings.colorMatch)}
             ${slider('tolerance', '容差', settings.tolerance, 0, 255)}
             ${flag('merged', '对所有图层取样', settings.merged)}
             ${flag('antialias', '消除锯齿', settings.antialias)}
             <div class="note" data-match-note></div></section>
             <section><b>增减取样</b>${slider('size', '画笔大小', clamp(Math.round(settings.size), 1, 1024), 1, 1024, 'px')}</section>`
          : range
          ? `<section><b>取样</b>${field('range', '选择', ranges, 'sampled')}
        <div class="selSwatches"></div>${slider('fuzziness', '颜色容差', 40, 0, 200)}
        ${slider('low', '下限', 65, 0, 255)}${slider('high', '上限', 190, 0, 255)}
        ${flag('localized', '本地化颜色簇')}${slider('distance', '范围', Math.min(300, w), 1, Math.ceil(Math.hypot(w, h)), 'px')}</section>`
          : `<section><b>边缘检测</b>
          ${slider('size', '画笔大小', Math.min(48, Math.max(6, Math.round(w / 35))), 1, 1024, 'px')}
          ${slider('radius', '半径', 0, 0, 100, 'px', 0.5)}
          ${flag('smart', '智能半径', true)}</section>
          <section><b>全局调整</b>
          ${slider('smooth', '平滑', 0, 0, 100)}
          ${slider('feather', '羽化', 0, 0, 250, 'px', 0.1)}
          ${slider('contrast', '对比度', 0, 0, 100, '%')}
          ${slider('shift', '移动边缘', 0, -100, 100, '%')}</section>`
      }
      <section>${flag('invert', '反相')}${field('output', '输出到', outputs, 'selection')}</section>
    </aside>
   </div>
   <div class="selActions">${btn('reset', 'RotateCcw', '重置', '重置')}<span class="selFeedback"></span><div class="grow"></div>
      ${btn('cancel', null, '取消', '取消')}${btn('apply', null, '确定', '确定', 16, 'class="primary" disabled')}</div>`
  document.body.append(box)
  const q = (s) => box.querySelector(s),
    el = (k) => q('[name="' + k + '"]'),
    btnFor = (k) => q('[data-action="' + k + '"]')
  const canvas = q('canvas'),
    ctx = canvas.getContext('2d'),
    stage = q('.selStage'),
    art = q('.selArt'),
    cursor = q('.selCursor')
  canvas.width = w
  canvas.height = h
  let pending = null,
    current = range ? null : t.selection,
    ready = null,
    tool = matching ? 'hand' : range ? 'sample' : 'refine',
    gesture,
    panX = 0,
    panY = 0,
    zoom = 1,
    space = false,
    peeking = false,
    showSeed = false,
    preview = null,
    timer = 0,
    frame = 0
  const history = []
  const fieldNumber = (k) => Number(el(k).value)
  const defaults = Array.from(box.querySelectorAll('input,select')).map((n) => [n, n.value, n.checked])
  const error = (message, bad = false) => {
    const feedback = q('.selFeedback')
    feedback.textContent = message
    feedback.title = message
    feedback.classList.toggle('bad', bad)
  }
  function mode(k) {
    tool = k
    for (const b of q('.selTools').querySelectorAll('button'))
      b.classList.toggle('active', b.dataset.action === k)
    stage.style.cursor = space || k === 'hand' ? 'grab' : range ? 'crosshair' : 'none'
    cursor.hidden = true
  }
  function place() {
    art.style.width = w * zoom + 'px'
    art.style.height = h * zoom + 'px'
    art.style.transform = 'translate(calc(-50% + ' + panX + 'px),calc(-50% + ' + panY + 'px))'
    btnFor('fit').textContent = (100 * zoom).toFixed(zoom < 0.1 ? 1 : 0) + '%'
    btnFor('fit').title = '适合窗口'
    canvas.style.imageRendering = zoom >= 4 ? 'pixelated' : 'auto'
  }
  function fit() {
    zoom = Math.max(0.001, Math.min((stage.clientWidth - 42) / w, (stage.clientHeight - 42) / h, 2))
    panX = panY = 0
    place()
  }
  function scale(factor, x = stage.clientWidth / 2, y = stage.clientHeight / 2) {
    const next = clamp(zoom * factor, 0.001, 48),
      cx = x - stage.clientWidth / 2,
      cy = y - stage.clientHeight / 2
    panX = cx - ((cx - panX) * next) / zoom
    panY = cy - ((cy - panY) * next) / zoom
    zoom = next
    place()
  }
  function pixels(e) {
    const r = art.getBoundingClientRect()
    return [Math.floor((e.clientX - r.left) / zoom), Math.floor((e.clientY - r.top) / zoom)]
  }
  function draw() {
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage(peeking || !preview ? image : preview, 0, 0)
  }
  function display() {
    const view = showSeed ? 'mask' : el('view').value
    q('[data-for=opacity]').hidden = !['overlay', 'black', 'white'].includes(view)
    if (preview) preview.width = preview.height = 1
    const mask = showSeed ? current : ready
    preview = mask ? selectionPreview(image, mask, view, fieldNumber('opacity') / 100) : null
    draw()
    const info = describeSelection(mask)
    q('.selStats').textContent = info
      ? (info.maximum < 128 ? '全部低于 50%　·　' : '') + info.width + ' × ' + info.height + ' px　·　' + ((100 * info.area) / (w * h)).toFixed(2) + '%'
      : '未选中像素'
  }
  function sampleUI() {
    const family = el('range').value
    q('[data-for=low]').hidden = !['midtones', 'highlights'].includes(family)
    q('[data-for=high]').hidden = !['midtones', 'shadows'].includes(family)
    q('[data-for=distance]').hidden = !el('localized').checked || family !== 'sampled'
    el('localized').closest('label').hidden = family !== 'sampled'
    const chips = [...samples, ...exclude]
    q('.selSamples').innerHTML =
      family === 'sampled'
        ? chips
            .map(
              ([x, y], i) =>
                `<i class="${i >= samples.length ? 'omit' : ''}" style="left:${(100 * (x + 0.5)) / w}%;top:${(100 * (y + 0.5)) / h}%"></i>`,
            )
            .join('')
        : ''
    q('.selSwatches').innerHTML =
      family === 'sampled'
        ? chips
            .map(([x, y], i) => {
              const at = 4 * (y * w + x),
                c = hex(Array.from(source.data.subarray(at, at + 3)))
              return `<button data-chip="${i}" type="button" title="${c} · 移除此取样" style="background:${c}">${i >= samples.length ? '−' : ''}</button>`
            })
            .join('')
        : ''
  }
  const numbers = [...box.querySelectorAll('.selSlider input[type=number]')]
  function validateFields() {
    for (const n of numbers) {
      if (n.closest('[hidden]')) continue
      const unit = n.step === '1' ? '的整数' : '的数值'
      check(n.value && n.validity.valid, n.getAttribute('aria-label') + '应为 ' + n.min + ' 至 ' + n.max + unit)
    }
  }
  function matchOperation() {
    return {
      op: 'select',
      kind: el('method').value,
      id: layer.id,
      merged: el('merged').checked,
      colorMatch: el('colorMatch')?.value ?? 'display',
      tolerance: fieldNumber('tolerance'),
      antialias: el('antialias').checked,
    }
  }
  function update() {
    clearTimeout(timer)
    if (!box.open) return
    ready = null
    try {
      if (range) sampleUI()
      validateFields()
      if (matching) {
        const op = matchOperation()
        const exact = op.colorMatch === 'channels' && op.tolerance === 0
        el('antialias').disabled = exact
        q('[data-match-note]').textContent = exact
          ? '只匹配取样中出现过的原始通道组合，边缘不扩展。'
          : op.colorMatch === 'channels'
            ? '各通道分别比较。容差为 0 时可区分同色但黑版不同的像素。'
            : op.colorMatch === 'display'
              ? '按 8 位预览 RGB 匹配，可能合并不同色版。'
              : '按工作颜色和色差匹配。取样区中少量极端颜色不会拉大范围。'
        check(current, '取样选区为空，请用左侧画笔添加取样')
        ready = calculateSelection({ ...d, selection: current }, op, layer)
      } else if (range) {
        const opts = {
          range: el('range').value,
          fuzziness: fieldNumber('fuzziness'),
          low: fieldNumber('low'),
          high: fieldNumber('high'),
          distance: el('localized').checked ? fieldNumber('distance') : 0,
        }
        if (opts.range !== 'sampled' || samples.length) {
          ready = colorRange(d, source, { ...opts, points: samples.length ? samples : undefined })
          if (exclude.length && opts.range === 'sampled')
            ready = combineSelection(
              d,
              ready,
              colorRange(d, source, { ...opts, points: exclude }),
              'subtract',
            )
        }
      } else if (current) {
        ready = refineSelection(
          d,
          current,
          {
            smartRadius: el('smart').checked,
            radius: fieldNumber('radius'),
            smooth: fieldNumber('smooth'),
            feather: fieldNumber('feather'),
            contrast: fieldNumber('contrast'),
            shift: fieldNumber('shift'),
          },
          source,
        )
      }
      if (el('invert').checked && ready) ready = invertedSelection(d, ready)
      display()
      error(matching ? '按住「取样区」对比 · B 添加取样 · E 减少取样' : range ? '单击图像取样 · Shift 添加 · Option 减去' : '空格平移 · 滚轮缩放 · [ ] 调整画笔')
    } catch (e) {
      ready = null
      if (matching) display()
      error(e.message, true)
    }
    btnFor('apply').disabled = !!pending || !ready
    btnFor('undo').disabled = !history.length
  }
  function schedule() {
    clearTimeout(timer)
    ready = null
    btnFor('apply').disabled = true
    timer = setTimeout(update, 70)
  }
  function logEdit() {
    pending?.cancel()
    if (history.length >= 20) history.shift()
    history.push({ current, samples: [...samples], exclude: [...exclude] })
  }
  function undo() {
    pending?.cancel()
    const item = history.pop()
    if (!item) return
    current = item.current
    samples.splice(0, samples.length, ...item.samples)
    exclude.splice(0, exclude.length, ...item.exclude)
    update()
  }
  function commit() {
    if (pending) return
    check(ready && t === host.tab() && d === t.doc, '请等候预览完成')
    const output = el('output').value
    const ops = []
    if (matching) {
      if (current !== t.selection) ops.push({ op: 'select', kind: 'coverage', coverage: current })
      ops.push(matchOperation())
      if (el('invert').checked) ops.push({ op: 'select', kind: 'invert' })
    } else ops.push({ op: 'select', kind: 'coverage', coverage: ready })
    if (output === 'mask') ops.push({ op: 'maskFromSelection', id: layer.id })
    else if (output === 'newMasked') {
      const duplicate = { op: 'duplicate', id: layer.id, name: layer.name + ' · 蒙版' }
      const id = applyOperation(snapshot(d), duplicate)
      ops.push(
        duplicate,
        { op: 'maskFromSelection', id },
        { op: 'set', id: layer.id, visible: false },
        { op: 'set', id, visible: true },
      )
    } else if (output === 'copy')
      ops.push({ op: 'layerViaSelection', id: layer.id }, { op: 'select', kind: 'none' })
    else if (output === 'channel') ops.push({ op: 'saveSelection' })
    host.apply(ops, title)
    if (matching) {
      const { kind, merged, tolerance, colorMatch, antialias } = matchOperation()
      Object.assign(settings, { method: kind, merged, tolerance, antialias })
      if (!d.fixedChannels) settings.colorMatch = colorMatch
      host.context()
    }
    box.close()
  }
  function perform(fn) {
    try {
      fn()
    } catch (e) {
      error(e.message, true)
    }
  }
  function adjustSize(delta) {
    if (range) return
    el('size').value = String(clamp(fieldNumber('size') + delta, 1, 1024))
    q('[data-for=size] input[type=range]').value = el('size').value
    if (!ready) schedule()
  }
  for (const slider of box.querySelectorAll('.selSlider')) {
    const [n, r] = slider.querySelectorAll('input')
    const refresh = () => {
      if (!ready || !n.value || !n.validity.valid) return schedule()
      if (n.name === 'opacity') return display()
      if (n.name !== 'size') schedule()
    }
    n.oninput = () => {
      if (n.value && n.validity.valid) r.value = n.value
      refresh()
    }
    r.oninput = () => {
      n.value = r.value
      refresh()
    }
  }
  for (const field of box.querySelectorAll('select,[type=checkbox]'))
    field.onchange = () => {
      if (field.name === 'output' || field.name === 'engine') return
      if (field.name === 'view' && ready) return display()
      if (field.name === 'range') {
        if (field.value === 'highlights') el('low').value = '190'
        if (field.value === 'shadows') el('high').value = '65'
        if (field.value === 'midtones') {
          el('low').value = '65'
          el('high').value = '190'
        }
        for (const k of ['low', 'high']) q('[data-for=' + k + '] input[type=range]').value = el(k).value
      }
      update()
    }
  box.onclick = (e) =>
    perform(() => {
      const chip = e.target.closest('[data-chip]')
      if (chip) {
        const i = Number(chip.dataset.chip)
        logEdit()
        if (i < samples.length) samples.splice(i, 1)
        else exclude.splice(i - samples.length, 1)
        return update()
      }
      const k = e.target.closest('button')?.dataset.action
      if (!k) return
      e.stopPropagation()
      if (k === 'close' || k === 'cancel') return box.close()
      if (k === 'apply') return commit()
      if (k === 'subject' || k === 'people') {
        if (pending) return
        const job = (pending = selectionTask())
        const engine = el('engine').value
        const controls = [btnFor('subject'), btnFor('people'), el('engine')]
        for (const control of controls) control.disabled = true
        btnFor('apply').disabled = true
        error(k === 'subject' ? '正在识别前景…' : '正在识别人物…')
        return prepareSubject(
          d,
          {
            op: 'select',
            kind: k,
            image: source,
            engine: k === 'people' && engine === 'local' ? 'offline' : engine,
          },
          layer,
          job,
        )
          .then((op) => {
            if (!box.open || job.obsolete || host.tab() !== t || t.doc !== d) return
            const next = calculateSelection(d, op, layer)
            check(next, '没有找到明显主体，请使用画笔')
            logEdit()
            current = next
            update()
            if (op.fallback) error('已改用颜色分割，请检查选区边缘。')
          })
          .catch((e) => {
            if (box.open && !job.obsolete) error(e.message, true)
          })
          .finally(() => {
            pending = null
            for (const control of controls) control.disabled = false
            btnFor('apply').disabled = !ready
          })
      }
      if (k === 'reset') {
        pending?.cancel()
        current = t.selection
        samples.length = exclude.length = history.length = 0
        for (const [el, value, checked] of defaults) {
          el.value = value
          el.checked = checked
        }
        mode(matching ? 'hand' : range ? 'sample' : 'refine')
        fit()
        return update()
      }
      if (k === 'fit') return fit()
      if (k === 'plus' || k === 'minus') return scale(k === 'plus' ? 1.25 : 0.8)
      if (k === 'undo') return undo()
      if (k !== 'original' && k !== 'seed') mode(k)
    })
  if (matching) {
    btnFor('seed').onpointerdown = (e) => {
      e.currentTarget.setPointerCapture(e.pointerId)
      showSeed = true
      display()
    }
    btnFor('seed').onlostpointercapture = () => {
      showSeed = false
      display()
    }
  }
  btnFor('original').onpointerdown = (e) => {
    peeking = true
    e.currentTarget.setPointerCapture(e.pointerId)
    draw()
  }
  btnFor('original').onlostpointercapture = () => {
    peeking = false
    draw()
  }
  stage.onwheel = (e) => {
    e.preventDefault()
    const r = stage.getBoundingClientRect()
    scale(Math.exp(-clamp(e.deltaY, -300, 300) * 0.002), e.clientX - r.left, e.clientY - r.top)
  }
  stage.onpointerdown = (e) =>
    perform(() => {
      if (gesture || e.button === 2) return
      const [x, y] = pixels(e),
        pan = space || tool === 'hand' || e.button === 1
      if (!pan && (x < 0 || y < 0 || x >= w || y >= h)) return
      if (pan) gesture = { pan: true, x: e.clientX, y: e.clientY, panX, panY }
      else if (range) {
        const k = e.altKey ? 'subtract' : e.shiftKey ? 'add' : tool
        logEdit()
        if (k === 'sample') samples.length = exclude.length = 0
        const list = k === 'subtract' ? exclude : samples
        check(list.length < 64, '请先移除部分取样点')
        list.push([x, y])
        el('range').value = 'sampled'
        return update()
      } else gesture = { points: [[x, y]], action: e.altKey ? 'subtract' : tool }
      stage.setPointerCapture(e.pointerId)
    })
  stage.onpointermove = (e) => {
    if (!range && !space && tool !== 'hand') {
      const r = stage.getBoundingClientRect(),
        v = fieldNumber('size') * zoom
      cursor.hidden = false
      Object.assign(cursor.style, {
        width: v + 'px',
        height: v + 'px',
        left: e.clientX - r.left + 'px',
        top: e.clientY - r.top + 'px',
      })
    }
    const a = gesture
    if (!a) return
    if (a.pan) {
      panX = a.panX + e.clientX - a.x
      panY = a.panY + e.clientY - a.y
      return place()
    }
    const p = pixels(e),
      prev = a.points.at(-1)
    a.points.push(p)
    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineWidth = fieldNumber('size')
    ctx.strokeStyle =
      a.action === 'subtract' ? '#f2485688' : a.action === 'refine' ? '#70b6ff88' : '#68f0b488'
    ctx.beginPath()
    ctx.moveTo(...prev)
    ctx.lineTo(...p)
    ctx.stroke()
    ctx.restore()
  }
  stage.onpointerleave = () => (cursor.hidden = true)
  stage.onpointerup = stage.onpointercancel = (e) =>
    perform(() => {
      const a = gesture
      gesture = null
      if (!a || a.pan) return
      if (e.type === 'pointercancel') return draw()
      const region = shapeSelection(d, { kind: 'brush', size: fieldNumber('size'), points: a.points })
      logEdit()
      if (a.action === 'refine' && current)
        current = refineSelection(
          d,
          current,
          {
            radius: Math.min(80, Math.max(1, fieldNumber('size') / 4)),
            region,
            smartRadius: el('smart').checked,
          },
          source,
        )
      else current = combineSelection(d, current, region, a.action === 'subtract' ? 'subtract' : 'add')
      update()
    })
  box.onkeydown = (e) => {
    if (!box.open) return
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      box.close()
      return
    }
    if (e.key === 'Enter' && !btnFor('apply').disabled) {
      e.preventDefault()
      perform(commit)
      return
    }
    if (e.target.matches('input,select')) return
    const k = e.key.toLowerCase()
    if ((e.metaKey || e.ctrlKey) && k === 'z') {
      e.preventDefault()
      return undo()
    }
    if (k === ' ') {
      e.preventDefault()
      space = true
      mode(tool)
    }
    if (k === '[' || k === ']') adjustSize(k === '[' ? -4 : 4)
    const choice = { b: 'add', e: 'subtract', i: 'sample', h: 'hand', r: 'refine' }[k]
    if (choice && btnFor(choice)) mode(choice)
  }
  box.onkeyup = (e) => {
    if (e.key === ' ') {
      space = false
      mode(tool)
    }
  }
  const observer = new ResizeObserver(fit)
  box.onclose = () => {
    pending?.cancel()
    observer.disconnect()
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    canvas.width = canvas.height = image.width = image.height = 1
    if (preview) preview.width = preview.height = 1
    box.remove()
  }
  box.showModal()
  observer.observe(stage)
  fit()
  mode(tool)
  if (!range && !current) mode('add')
  update()
}
