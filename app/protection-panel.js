import { choose, escape, showDialog, onDialogClose } from './ui.js'
import { icon } from './icons.js'
import { makeProtectedCopy } from './background-save.js'
import { inkOption } from './map-ink-option.js'
import { protectionPlan } from '../core/protected-copy.js'
import { check } from '../core/surface.js'
import { withGroupState, flatten } from '../core/document.js'
import { preview } from './page-film.js'

function inspectionList(doc, plan) {
  const risky = new Map(plan.photoshop.map((r) => [r.id, r]))
  const items = (layers, live) =>
    flatten(layers)
      .reverse()
      .map((l) => {
        const risk = risky.get(l.id)
        const status = risk ? (risk.visible ? '需保护' : '隐藏 · 需保护') : live ? '单独编辑' : '随底稿嵌入'
        return `<li class="${risk ? 'guardRisk' : ''}" title="${escape(risk?.message || l.name)}">
        <span>${escape(l.name)}</span><small>${status}</small></li>`
      })
      .join('')
  const upper = doc.layers.slice(plan.count)
  return `<section class="guardStack" aria-label="副本的图层结构">
    ${upper.length ? `<details open><summary>上方保留 ${plan.remainingLayers} 层</summary><ul>${items(upper, true)}</ul></details>` : ''}
    <details open><summary>嵌入智能对象 ${plan.embeddedLayers} 层</summary>
    <ul>${items(doc.layers.slice(0, plan.count), false)}</ul></details>
  </section>`
}
function draw(canvas, review, key) {
  const { width, height, data } = review[key]
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d'),
    view = ctx.createImageData(width, height)
  if (key === 'peakMap') {
    for (let i = 0; i < data.length; i++) {
      const peak = data[i]
      view.data[i * 4] = peak * 8
      view.data[i * 4 + 1] = peak * 4
      view.data[i * 4 + 2] = peak
      view.data[i * 4 + 3] = 255
    }
  } else view.data.set(data)
  ctx.putImageData(view, 0, 0)
}
export function protectionPanel({ tab, workingPsb, validate, download, done, format, align, inks }) {
  validate(tab)
  const doc = tab.doc,
    plan = protectionPlan(doc)
  check(!plan.blocked, plan.blocked)
  const first = (format ?? workingPsb ?? doc.psb) ? 'psb' : 'psd'
  const html = `<div class="profileSplit guardLayout">
   <section class="proofSample">
    <div class="proofImage"><canvas aria-label="分层兼容副本预览"></canvas></div>
    <div class="guardSwitch" role="group" aria-label="比较预览">
      <button type="button" data-view="before">原稿</button>
      <button type="button" data-view="after">副本</button>
      <button type="button" data-view="peakMap" title="按每个区域的最大色阶差显示，黑色表示相同">差异 ×8</button>
    </div>
    <span class="note" role="status" data-proof-info></span>
   </section>
   <section class="proofFields">
    ${choose('格式', 'format', { psd: 'Photoshop 文档 · PSD', psb: '大型文档 · PSB' }, first)}
    ${doc.depth === 16 ? `<label><input type="checkbox" name="photoshop16" ${align ? 'checked' : ''}> 对齐 Photoshop 的 16 位色阶</label>` : ''}
    ${inkOption({ ...doc, layers: doc.layers.slice(plan.count) }, inks)}
    <div class="guardTitle">${icon('ShieldCheck', 17)}保护 ${plan.photoshop.length} 个图层</div>
    ${inspectionList(doc, plan)}
    <div class="note" data-advice>在 Photoshop 中可编辑外层。请用 PhotoSuper 双击智能对象缩略图修改内部图层。用 Photoshop 直接保存内部文件可能丢失调整或渐变。</div>
    <div class="note" data-guard-size></div>
   </section>
 </div>`
  let form,
    controller,
    product,
    working = false,
    view = 'after'
  const q = (s) => form.querySelector(s)
  const valid = () => {
    check(doc === tab.doc, '文档状态已变化，请重新打开保存面板')
    validate(tab)
  }
  const submit = async () => {
    if (!product || working) return false
    valid()
    const ext = form.elements.format.value
    const name = tab.name.replace(/\.[^.]+$/, '') + ' - 分层兼容副本.' + ext
    working = q('[type=submit]').disabled = true
    const inputs = Array.from(form.querySelectorAll('select,input'))
    inputs.forEach((el) => (el.disabled = true))
    try {
      if (!(await download(name, product.bytes, 'image/vnd.adobe.photoshop'))) return false
      done(name, null, '已保护 ' + plan.photoshop.length + ' 个图层')
    } finally {
      inputs.forEach((el) => (el.disabled = false))
      working = q('[type=submit]').disabled = false
    }
  }
  const setView = (key) => {
    view = key
    for (const b of form.querySelectorAll('[data-view]')) {
      b.disabled = !product
      b.setAttribute('aria-pressed', String(b.dataset.view === key))
    }
    if (product) draw(q('canvas'), product.review, key)
  }
  async function update() {
    if (working) return
    controller?.abort()
    controller = new AbortController()
    const { signal } = controller
    const ok = q('[type=submit]'),
      info = q('[data-proof-info]')
    const f = form.elements
    ok.disabled = true
    product = null
    setView(view)
    q('#formerror').textContent = ''
    q('[data-guard-size]').textContent = ''
    info.textContent = '正在保存并重新读回副本…'
    try {
      valid()
      const result = await makeProtectedCopy(
        withGroupState(doc, tab.closed),
        signal,
        f.format.value === 'psb',
        !!f.photoshop16?.checked,
        !!f.photoshopInks?.checked,
      )
      if (signal.aborted || !form.isConnected) return
      valid()
      product = result
      const { display: m } = result.protection
      info.textContent = m.changed
        ? `屏幕预览最大差 ${m.max} 级 · ${m.affected.toLocaleString()} 个像素超过 ${m.tolerance} 级`
        : '屏幕预览逐像素一致'
      info.classList.toggle('warn', m.affected > 0)
      q('[data-guard-size]').textContent =
        doc.mode +
        ' / ' +
        doc.depth +
        ' 位　·　' +
        (result.bytes.length / 1048576).toFixed(2) +
        ' MiB　·　原稿保持不变'
      setView(view)
      ok.disabled = false
    } catch (e) {
      if (signal.aborted) return
      info.textContent = '未生成副本'
      q('#formerror').textContent = e.message
    }
  }
  showDialog('另存分层兼容副本', html, '存储副本', submit, (el) => {
    form = el
    preview(doc, q('canvas'))
    for (const b of form.querySelectorAll('[data-view]')) b.onclick = () => setView(b.dataset.view)
    el.onchange = update
    onDialogClose(el, () => {
      controller?.abort()
      product = null
    })
    update()
  })
}
