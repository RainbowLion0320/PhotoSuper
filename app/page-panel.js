import { anchors, pagePlan, boundsQuad } from '../core/geometry-plan.js'
import { transformBox } from '../core/geometry.js'
import { locate, flatten } from '../core/document.js'
import { check } from '../core/surface.js'
import { btn, options, showDialog, field, choose } from './ui.js'
import { icon } from './icons.js'
import { expandedLinks } from '../core/layer-options.js'
import { freeTransform } from './free-transform.js'

const physical = { in: '英寸', cm: '厘米', mm: '毫米', pt: '点', pc: '派卡' }
const units = { px: '像素', percent: '百分比', ...physical }
const perInch = { in: 1, cm: 2.54, mm: 25.4, pt: 72, pc: 6 }
const position = ['左上', '上', '右上', '左', '中间', '右', '左下', '下', '右下']
const methods = {
  bicubic: '两次立方',
  area: '面积平均（缩小）',
  bilinear: '两次线性',
  nearest: '邻近（硬边缘）',
}
const presets = {
  original: '原始大小',
  hd: '高清 · 1920 × 1080',
  square: '正方形 · 1080 × 1080',
  print: 'A4 · 300 PPI',
  half: '缩小至 50%',
  twice: '放大至 200%',
  custom: '自定义',
}
const flag = (key, label, checked = false) =>
  `<label class="pageFlag"><input type="checkbox" name="${key}" ${checked ? 'checked' : ''}>${label}</label>`
const precision = (value, d = 3) => Number(value.toFixed(d))
function sizeDialog(host, canvas) {
  const { tab, apply, picture, ink } = host
  const doc = tab.doc
  const w = doc.width,
    h = doc.height,
    originalDpi = doc.resolution || 72
  const title = canvas ? '画布大小' : '图像大小'
  const box = document.createElement('dialog')
  const axis = (name, label) =>
    `<label class="pageValue"><span>${label}</span><input type="number" step="any" aria-label="${label}" name="${name}" required><select name="${name}Unit" aria-label="${label}单位">${options(units, 'px')}</select></label>`
  box.className = 'pagePanel'
  box.setAttribute('aria-label', title)
  box.innerHTML = `<form><div class="dialog-title">${title}${btn('cancel', 'X', '关闭', '', 16, 'type="button"')}</div>
 <div class="pageBody">
  <section><div class="pageProof"><canvas></canvas></div>
  <div class="pageDetails"><span>${w} × ${h} px</span>${icon('ArrowLeftRight', 14)}<strong></strong></div></section>
  <div class="pageFields">
   ${canvas ? flag('relative', '相对大小') : choose('适合于', 'preset', presets, 'original')}
   <div class="pageValues">${axis('width', '宽度')}${axis('height', '高度')}</div>
   ${
     canvas
       ? `<div class="pageAnchor"><span>定位</span><div role="group" aria-label="画布锚点">${anchors.map((k, i) => `<button type="button" aria-label="${position[i]}" data-anchor="${k}"></button>`).join('')}</div></div>
    ${choose('扩展颜色', 'background', doc.fixedChannels ? { transparent: '当前颜色模式' } : { transparent: '透明', fg: '前景色', bg: '背景色', white: '白色', black: '黑色', custom: '其他…' }, 'transparent')}
    <label class="pageColor" hidden>其他颜色<input type="color" name="custom" value="${ink.bg}"></label>`
       : `${flag('linked', '约束宽高比', true)}
    <label class="pageValue"><span>分辨率</span><input name="dpi" type="number" min=".1" max="32000" step="any" required><select name="dpiUnit" aria-label="分辨率单位">${options({ ppi: '像素/英寸', ppc: '像素/厘米' }, 'ppi')}</select></label>
    ${flag('resample', '重新采样', true)}
    ${choose('插值', 'interpolation', methods, doc.fixedChannels ? 'nearest' : 'bicubic')}
    ${flag('scaleStyles', '缩放样式与描边', true)}`
   }
    <div class="pageNote"></div>
  </div>
 </div>
 <div class="pageActions"><button type="button" data-action="reset">重置</button><span class="grow"></span><button type="button" data-action="cancel">取消</button><button type="submit" class="primary">确定</button></div>
 </form>`
  document.body.append(box)
  const form = box.querySelector('form'),
    el = (k) => form.elements.namedItem(k)
  const note = box.querySelector('.pageNote'),
    label = box.querySelector('.pageDetails strong')
  const output = box.querySelector('.pageProof canvas')
  let width = w,
    height = h,
    dpi = originalDpi,
    anchor = 'center',
    problem,
    aspect = w / h
  const relative = () => !!el('relative')?.checked,
    resample = () => canvas || el('resample').checked
  const px = (unit, n) => (unit === 'percent' ? n / 100 : unit === 'px' ? 1 : dpi / perInch[unit])
  const read = (name, n) => +el(name).value * px(el(name + 'Unit').value, n) + (relative() ? n : 0)
  const print = (name, pixels, n) => {
    const unit = el(name + 'Unit').value
    el(name).value = precision((pixels - (relative() ? n : 0)) / px(unit, n), unit === 'px' ? 0 : 4)
  }
  const update = (except) => {
    if (except !== 'width') print('width', width, w)
    if (except !== 'height') print('height', height, h)
    if (!canvas && except !== 'dpi')
      el('dpi').value = precision(dpi / (el('dpiUnit').value === 'ppi' ? 1 : 2.54), 4)
  }
  const axisOf = (i) => [i % 3, Math.floor(i / 3)]
  function buttons() {
    const [cx, cy] = axisOf(anchors.indexOf(anchor))
    for (const [i, b] of [...box.querySelectorAll('[data-anchor]')].entries()) {
      const [x, y] = axisOf(i)
      const dx = x - cx,
        dy = y - cy
      b.setAttribute('aria-pressed', String(!dx && !dy))
      const angle = Math.round((Math.atan2(dy, dx) * 180) / Math.PI / 45) * 45
      b.innerHTML =
        !dx && !dy
          ? '●'
          : Math.max(Math.abs(dx), Math.abs(dy)) === 1
            ? `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" style="transform:rotate(${angle}deg)"><path d="M2 8H14M9 3L14 8L9 13"/></svg>`
            : ''
    }
  }
  function current() {
    if (!canvas)
      return {
        op: 'imageSize',
        resolution: dpi,
        width,
        height,
        resample: resample(),
        interpolation: el('interpolation').value,
        scaleStyles: el('scaleStyles').checked,
      }
    const bg = { fg: ink.fg, bg: ink.bg, white: '#ffffff', black: '#000000', custom: el('custom').value }[
      el('background').value
    ]
    return { op: 'canvasSize', width, height, anchor, background: bg }
  }
  function render() {
    const stage = output.parentElement
    const scale = Math.min((stage.clientWidth - 34) / width, (stage.clientHeight - 34) / height, 4)
    const g = output.getContext('2d')
    const op = current()
    label.textContent = width + ' × ' + height + ' px'
    try {
      const p = pagePlan(doc, op)
      check(dpi >= 1 && dpi <= 32000, '分辨率范围为 1 到 32000 PPI')
      const W = Math.max(1, Math.round(width * scale)),
        H = Math.max(1, Math.round(height * scale))
      output.style.width = W + 'px'
      output.style.height = H + 'px'
      output.width = 2 * W
      output.height = 2 * H
      g.setTransform(output.width / width, 0, 0, output.height / height, 0, 0)
      if (op.background) {
        g.fillStyle = op.background
        g.fillRect(0, 0, width, height)
        g.clearRect(p.m[2], p.m[5], w, h)
      }
      g.imageSmoothingEnabled = op.interpolation !== 'nearest'
      g.imageSmoothingQuality = 'high'
      g.transform(p.m[0], p.m[3], p.m[1], p.m[4], p.m[2], p.m[5])
      g.drawImage(picture, 0, 0)
      if (canvas) {
        g.lineWidth = 1 / Math.max(scale, 0.005)
        g.setLineDash([4 * g.lineWidth, 3 * g.lineWidth])
        g.strokeStyle = '#8ce9c9'
        g.strokeRect(0, 0, w, h)
      }
      problem = null
      const print = precision((width * 25.4) / dpi, 2) + ' × ' + precision((height * 25.4) / dpi, 2) + ' mm'
      const cut = canvas && (width < w || height < h)
      note.textContent = canvas
        ? doc.fixedChannels
          ? '当前颜色模式只支持平面图像，边界外像素将被裁去。'
          : cut
            ? '缩小画布会隐藏边缘像素，可通过“显示全部”恢复。'
            : '保持原有像素大小。虚线表示旧画布。'
        : print + '　·　' + precision(dpi, 2) + ' PPI' + (resample() ? '' : '　·　保持像素不变')
    } catch (e) {
      problem = e
      note.textContent = e.message
    }
    note.classList.toggle('bad', !!problem)
    form.querySelector('[type=submit]').disabled = !!problem
  }
  function toggle() {
    if (canvas) {
      box.querySelector('.pageColor').hidden = el('background').value !== 'custom'
      return buttons()
    }
    for (const name of ['widthUnit', 'heightUnit']) {
      for (const o of el(name).options) o.disabled = !resample() && ['px', 'percent'].includes(o.value)
      if (el(name).selectedOptions[0].disabled) el(name).value = 'cm'
    }
    for (const k of ['linked', 'interpolation', 'scaleStyles']) el(k).disabled = !resample()
  }
  function reset() {
    form.reset()
    width = w
    height = h
    dpi = originalDpi
    anchor = 'center'
    aspect = w / h
    toggle()
    update()
    render()
  }
  form.oninput = (e) => {
    const key = e.target.name
    if (key === 'linked' && el('linked').checked && width > 0 && height > 0) aspect = width / height
    if (!canvas && key !== 'preset') el('preset').value = 'custom'
    toggle()
    if (key === 'preset') {
      const pair = {
        hd: [1920, 1080],
        square: [1080, 1080],
        print: [2480, 3508],
        half: [Math.round(w / 2), Math.round(h / 2)],
        twice: [w * 2, h * 2],
        original: [w, h],
      }[e.target.value]
      if (pair) {
        el('resample').checked = true
        width = Math.max(1, pair[0])
        height = Math.max(1, pair[1])
        aspect = width / height
        dpi = e.target.value === 'print' ? 300 : originalDpi
        toggle()
      }
    } else if (key === 'resample') {
      if (!resample()) {
        width = w
        height = h
        aspect = w / h
      } else el('widthUnit').value = el('heightUnit').value = 'px'
    } else if (key === 'relative') {
      width = w
      height = h
    } else if (key === 'dpi') dpi = +el('dpi').value * (el('dpiUnit').value === 'ppi' ? 1 : 2.54)
    else if (key === 'width' || key === 'height') {
      const isWidth = key === 'width',
        n = isWidth ? w : h
      const pixels = read(key, n)
      if (!resample()) {
        dpi = +el(key).value > 0 ? (n * perInch[el(key + 'Unit').value]) / +el(key).value : 0
      } else if (isWidth) {
        width = Math.round(pixels)
        if (el('linked')?.checked)
          height = Math.max(1, Math.round(width / (Number.isFinite(aspect) && aspect > 0 ? aspect : w / h)))
      } else {
        height = Math.round(pixels)
        if (el('linked')?.checked)
          width = Math.max(1, Math.round(height * (Number.isFinite(aspect) && aspect > 0 ? aspect : w / h)))
      }
    }
    update(key)
    render()
  }
  form.onclick = (e) => {
    const button = e.target.closest('button')
    if (!button) return
    if (button.dataset.action === 'cancel') box.close()
    if (button.dataset.action === 'reset') reset()
    if (button.dataset.anchor) {
      anchor = button.dataset.anchor
      buttons()
      render()
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault()
    if (problem) return
    try {
      apply(current(), title)
      box.close()
    } catch (e) {
      note.textContent = e.message
      note.classList.add('bad')
    }
  }
  const observer = new ResizeObserver(render)
  box.onclose = () => {
    observer.disconnect()
    box.remove()
  }
  box.showModal()
  reset()
  observer.observe(output.parentElement)
  el('width').focus()
  el('width').select()
}
export function pageCommand(host, key) {
  const { tab: t, apply, paper, viewport, paint, smart } = host
  const d = t.doc
  if (key === 'imageSize' || key === 'canvasSize') return sizeDialog(host, key === 'canvasSize')
  if (key === 'resizeLayer') {
    const l = locate(d, t.id).l
    const ids = t.selected.length ? [...t.selected] : [t.id]
    const target =
      t.maskId === t.id
        ? 'mask'
        : ids.length === 1 && l.type === 'pixel' && t.selection
          ? 'selection'
          : 'layers'
    const all = expandedLinks(
      d,
      ids.map((id) => locate(d, id).l),
    )
    if (l.placedLayer && target === 'layers' && all.length === 1) return smart.run('transform')
    const o = { op: 'transform', ids, target }
    const initial = boundsQuad(transformBox(d, o, locate))
    const liveText = target === 'layers' && flatten(all).some((l) => l.text)
    return freeTransform({
      tab: t,
      layer: l,
      paint,
      apply,
      paper,
      viewport,
      initial,
      showInterpolation: true,
      command: (quad, interpolation) => ({ ...o, quad, interpolation }),
      allowPerspective: target !== 'layers' || !liveText,
    })
  }
  if (key === 'crop') {
    const s = t.selection
    check(s, '请先建立选区，或按 C 用裁剪工具调整范围。')
    return apply({ op: 'crop', x: s.x, y: s.y, width: s.width, height: s.height }, '裁剪到选区')
  }
  if (key === 'revealAll') return apply({ op: 'revealAll' }, '显示全部')
  if (key === 'trim') {
    return showDialog(
      '修边',
      choose(
        '基于',
        'basedOn',
        { transparent: '透明像素', topLeft: '左上角像素颜色', bottomRight: '右下角像素颜色' },
        'transparent',
      ) +
        field('容差', 'tolerance', 0, 'number', 'min="0" max="255"') +
        `<div class="pageTrim">${['上', '右', '下', '左'].map((v, i) => flag(['top', 'right', 'bottom', 'left'][i], v, true)).join('')}</div>` +
        flag('deletePixels', '删除画布外的像素图层内容', d.fixedChannels),
      '确定',
      (v) =>
        apply(
          {
            op: 'trim',
            basedOn: v.basedOn,
            tolerance: +v.tolerance,
            top: !!v.top,
            right: !!v.right,
            bottom: !!v.bottom,
            left: !!v.left,
            deletePixels: !!v.deletePixels,
          },
          '修边',
        ),
    )
  }
  const rotation = (changes, label) => apply({ op: 'rotateCanvas', ...changes }, label)
  if (key === 'rotate180') return rotation({ angle: 180 }, '旋转 180°')
  if (key === 'rotateCW') return rotation({ angle: 90 }, '顺时针旋转 90°')
  if (key === 'rotateCCW') return rotation({ angle: -90 }, '逆时针旋转 90°')
  if (key === 'flipCanvasX') return rotation({ flipX: true }, '水平翻转画布')
  if (key === 'flipCanvasY') return rotation({ flipY: true }, '垂直翻转画布')
  if (key === 'rotateCustom') {
    return showDialog(
      '旋转画布',
      field('角度 °', 'angle', 10, 'number', 'min="0" max="360" step=".01" autofocus') +
        choose('方向', 'direction', { cw: '顺时针', ccw: '逆时针' }, 'cw') +
        choose('插值', 'interpolation', methods, 'bicubic') +
        flag('expand', '扩展画布以容纳全部图像', true),
      '确定',
      (v) =>
        rotation(
          {
            angle: +v.angle * (v.direction === 'cw' ? 1 : -1),
            expand: !!v.expand,
            interpolation: v.interpolation,
          },
          '旋转画布',
        ),
    )
  }
}
