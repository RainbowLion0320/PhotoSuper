import { applyOperation, getTextOptions, locate, snapshot } from '../core/document.js'
import { check } from '../core/surface.js'
import { fontCSS } from '../core/text-style.js'
import { textConfirm } from './adjust.js'
import { frameControls, frameWarning } from './type-frame.js'
import { icon } from './icons.js'
import { defaultTextFont, installedFaces, matchLocalFonts } from './local-fonts.js'
import { escape, confirmKey, options } from './ui.js'

const quickFaces = {
  MicrosoftYaHei: '微软雅黑',
  'MicrosoftYaHei-Bold': '微软雅黑 · 粗体',
  SimSun: '宋体',
  SimHei: '黑体',
  DengXian: '等线',
  'PingFangSC-Regular': '苹方',
  'PingFangSC-Semibold': '苹方 · 中粗',
  'SourceHanSansSC-Regular': '思源黑体',
  ArialMT: 'Arial',
  'Arial-BoldMT': 'Arial Bold',
  Georgia: 'Georgia',
  'Georgia-Italic': 'Georgia Italic',
  TimesNewRomanPSMT: 'Times New Roman',
  CourierNewPSMT: 'Courier New',
  Helvetica: 'Helvetica',
}
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const px = (v) => v + 'px'

// The composition is painted by the document renderer. The transparent
// textarea owns selection, clipboard, undo and the native IME caret.
export function inlineText({
  doc,
  layer,
  x,
  y,
  rect: frameRect,
  zoom: initialZoom,
  ink,
  size,
  paper,
  paint,
  apply,
  advanced,
}) {
  check(
    doc.compatibility.editable && (!doc.txtCache || doc.textDocument) && !layer?.textProtected,
    '文稿中的复杂文字受保护。可双击普通文字或在新文档内编辑。',
  )
  check(!layer?.locked, '文字图层已锁定')
  const p = layer
    ? getTextOptions(layer)
    : { text: '新文字', x, y, font: defaultTextFont(), color: ink, size }
  const fonts = Object.assign(Object.create(null), quickFaces)
  if (!Object.hasOwn(fonts, p.font)) fonts[p.font] = p.font
  const box = document.createElement('dialog')
  box.className = 'inlineText'
  box.setAttribute('aria-label', layer ? '编辑画布文字' : '添加画布文字')
  box.innerHTML = `<div class="inlineBar">
   <select aria-label="字体">${options(fonts, p.font)}</select>
   <label><input aria-label="字号" type="number" min="0.1" max="4096" step="any" required value="${p.size}">px</label>
   <input aria-label="文字颜色" type="color" value="${escape(p.color)}">
   <i class="divider"></i>
   <button data-panel aria-pressed="false" aria-label="独立输入框" title="独立输入框">${icon('PanelTop')}</button>
   <button data-advanced title="字符、段落与路径">字符</button>
   <button data-x aria-label="取消" title="取消 Esc">${icon('X')}</button>
   <button data-ok class="primary" aria-label="确定" title="确定 ${escape(confirmKey)}">${icon('Check')}</button>
 </div>
 <textarea aria-label="画布文字" rows="1" wrap="off" maxlength="65535" spellcheck="false"></textarea>
 <div class="inlineMetric" aria-hidden="true">H<i></i></div>
 <span role="status" hidden></span>`
  document.body.append(box)
  const q = (selector) => box.querySelector(selector)
  const text = q('textarea'),
    family = q('select'),
    field = q('[type=number]'),
    color = q('[type=color]')
  const message = q('[role=status]'),
    bar = q('.inlineBar'),
    metric = q('.inlineMetric'),
    toggle = q('[data-panel]')
  const style = layer?.text?.style || {},
    paragraph = layer?.text?.paragraphStyle || {}
  const measure = document.createElement('canvas').getContext('2d')
  let panel = !!(layer?.mask || layer?.vectorMask || layer?.clipping),
    lastSize = p.size,
    advancedValues,
    frame = 0,
    timer = 0,
    request = 0
  const bounds = frameControls(box, layer, frameRect, schedule)
  if (bounds) {
    toggle.hidden = true
    text.wrap = 'soft'
  }
  text.value = p.text

  function fit() {
    if (!box.open) return
    const rect = paper.getBoundingClientRect()
    const zoom = rect.width / doc.width || initialZoom
    if (field.validity.valid && Number.isFinite(field.valueAsNumber)) lastSize = field.valueAsNumber
    const sz = lastSize * zoom
    const font = fontCSS(family.value, sz, style)
    const lines = text.value.split('\n')
    const spacing = ((style.tracking || 0) * sz) / 1000
    const line =
      style.autoLeading === false && style.leading > 0
        ? style.leading * zoom
        : sz * (paragraph.autoLeading ?? 1.2)
    const leading = px(line)
    measure.font = font
    const kerning = style.autoKerning === false ? 'none' : 'normal'
    measure.fontKerning = kerning
    let width = 0
    for (const s of lines) width = Math.max(width, measure.measureText(s).width + s.length * spacing)
    const w = Math.max(56, Math.ceil(width) + 14),
      h = Math.ceil(line * lines.length) + 8
    // Measure the CSS baseline rather than assuming a fraction of the
    // font size. This matters when switching between Latin and CJK faces.
    metric.style.font = font
    metric.style.lineHeight = leading
    const ascent = metric.firstElementChild.getBoundingClientRect().top - metric.getBoundingClientRect().top
    const align = paragraph.justification || 'left'
    const ax = rect.left + (p.x + (layer?.text?.pointBase?.[0] || 0)) * zoom
    const ay =
      rect.top +
      (p.y + (layer?.text?.pointBase?.[1] || 0) + (paragraph.spaceBefore || 0) - (style.baselineShift || 0)) *
        zoom
    let left = ax - (align === 'center' ? w / 2 : align === 'right' ? w - 4 : 4),
      top = ay - ascent - 4
    const target = bounds?.geometry(rect, zoom)
    if (target) {
      left = target.left
      top = target.top
    }
    const vw = window.visualViewport?.width || innerWidth,
      vh = window.visualViewport?.height || innerHeight
    const fallback =
      bounds ||
      sz < 11 ||
      sz > Math.min(vh * 0.5, 240) ||
      left < 1 ||
      top < 1 ||
      left + w > vw - 1 ||
      top + h > vh - 1 ||
      (style.horizontalScale ?? 1) !== 1 ||
      (style.verticalScale ?? 1) !== 1 ||
      style.fontBaseline ||
      style.fontCaps ||
      paragraph.firstLineIndent ||
      paragraph.startIndent ||
      style.kerning ||
      layer?.hidden ||
      layer?.opacity === 0
    const detached = !!(panel || fallback)
    box.classList.toggle('detached', detached)
    toggle.setAttribute('aria-pressed', String(detached))
    toggle.disabled = !!fallback
    toggle.title = fallback
      ? '画布位置或排版不适合直接输入，已在独立输入框显示'
      : panel
        ? '在画布上输入'
        : '独立输入框'
    const bw = bar.offsetWidth,
      bh = bar.offsetHeight
    const block = detached ? clamp(lines.length * 24 + 16, 60, Math.min(170, vh * 0.32)) : 0
    const total = bh + (detached ? block + 4 : 0)
    const above = top - total - (bounds ? 34 : 10),
      below = top + (target?.height ?? h) + 12
    let bx = left,
      by = above >= 6 ? above : below + total < vh - 6 ? below : top > vh / 2 ? 6 : vh - total - 6
    if (target && above < 6 && below + total >= vh - 6) {
      const right = left + target.width + 13
      if (right + bw < vw - 6 || left > bw + 20) {
        bx = right + bw < vw - 6 ? right : left - bw - 13
        by = top
      }
    }
    bx = clamp(bx, 6, vw - bw - 6)
    by = clamp(by, 6, vh - total - 6)
    bar.style.left = px(bx)
    bar.style.top = px(by)
    message.style.bottom = by > vh / 2 ? 'auto' : '8%'
    message.style.top = by > vh / 2 ? '8%' : 'auto'
    Object.assign(
      text.style,
      detached
        ? {
            left: px(bx),
            top: px(by + bh + 4),
            width: px(bw),
            height: px(block),
            font: '16px system-ui',
            lineHeight: '24px',
            letterSpacing: 'normal',
            fontKerning: 'auto',
            textAlign: 'left',
          }
        : {
            left: px(left),
            top: px(top),
            width: px(w),
            height: px(h),
            font,
            lineHeight: leading,
            letterSpacing: px(spacing),
            fontKerning: kerning,
            textAlign: align === 'right' || align === 'center' ? align : 'left',
          },
    )
    text.style.caretColor = detached ? '#a2ffe6' : color.value
  }
  function changes() {
    const values = bounds?.values() || {}
    for (const [k, v] of Object.entries({
      text: text.value,
      font: family.value,
      size: field.valueAsNumber,
      color: color.value,
    }))
      if (!layer || p[k] !== v) values[k] = v
    return values
  }
  function operation(values) {
    return layer ? { op: 'editText', id: layer.id, ...values } : { op: 'text', x, y, ...values }
  }
  function status(str = '') {
    message.textContent = str
    message.hidden = !str
  }
  function validate() {
    check(field.checkValidity() && Number.isFinite(field.valueAsNumber), '字号应在 0.1 到 4096 px 之间')
    check(text.value.length, '请输入文字，或按 Esc 取消编辑')
  }
  function repaint() {
    frame = 0
    if (!box.open) return
    try {
      status()
      if (!text.value) {
        bounds?.preview()
        fit()
        if (!layer) return paint()
        const temp = snapshot(doc)
        applyOperation(temp, { op: 'set', id: layer.id, visible: false })
        return paint(temp)
      }
      validate()
      const values = changes()
      if (!Object.keys(values).length) {
        if (bounds) {
          bounds.preview(layer)
          status(frameWarning(layer.text, doc))
          fit()
        }
        return paint()
      }
      const preview = snapshot(doc)
      const id = applyOperation(preview, operation(values))
      if (bounds) {
        const current = locate(preview, id).l
        bounds.preview(current)
        status(frameWarning(current.text, doc))
        fit()
      }
      paint(preview)
    } catch (e) {
      status(e.message)
    }
  }
  function cancel() {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
  }
  function schedule() {
    cancel()
    fit()
    if (doc.width * doc.height > 3000000)
      timer = setTimeout(() => {
        frame = requestAnimationFrame(repaint)
      }, 85)
    else frame = requestAnimationFrame(repaint)
  }
  function commit(more = false) {
    if (composing()) return
    try {
      validate()
      const values = changes()
      if (more) advancedValues = values
      else if (Object.keys(values).length) apply(operation(values), layer ? '编辑文字' : '添加文字')
      cancel()
      box.close()
    } catch (e) {
      status(e.message)
    }
  }
  async function resolveFace() {
    const current = ++request
    try {
      await matchLocalFonts([family.value])
    } catch {
      /* local CSS fallbacks still apply */
    }
    if (box.open && current === request) schedule()
  }
  family.onchange = resolveFace
  box.oninput = schedule
  const composing = textConfirm(box, () => commit(), schedule)
  toggle.onclick = () => {
    panel = !panel
    fit()
    text.focus({ preventScroll: true })
  }
  q('[data-advanced]').onclick = () => commit(true)
  q('[data-x]').onclick = () => box.close()
  q('[data-ok]').onclick = () => commit()
  box.onclick = (e) => {
    if (e.target === box) commit()
  }
  const resize = new ResizeObserver(fit)
  box.onclose = () => {
    cancel()
    resize.disconnect()
    window.removeEventListener('resize', fit)
    window.visualViewport?.removeEventListener('resize', fit)
    box.remove()
    paint()
    if (advancedValues) advanced(advancedValues)
  }
  box.showModal()
  resize.observe(paper)
  fit()
  text.focus({ preventScroll: true })
  text.select()
  if (!layer || bounds) repaint()
  window.addEventListener('resize', fit)
  window.visualViewport?.addEventListener('resize', fit)
  // Do not request local font access on a standalone web page.
  if (window.photoSuperWindows || window.photoSuperMac)
    installedFaces()
      .then(({ catalog }) => {
        if (!box.open || !catalog.size) return
        const more = document.createElement('optgroup')
        more.label = '本机字体'
        for (const [name, face] of catalog)
          if (!Object.hasOwn(fonts, name)) more.append(new Option(face.display || name, name))
        if (more.childElementCount) family.append(more)
        fit()
      })
      .catch(() => {})
}
