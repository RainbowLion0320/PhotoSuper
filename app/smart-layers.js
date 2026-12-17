import { applyOperation, flatten, locate, snapshot, typeNames } from '../core/document.js'
import { smartInfo } from '../core/smart.js'
import { escape, showDialog } from './ui.js'
import { icon } from './icons.js'
import { preview } from './page-film.js'

const glyph = {
  text: 'Type',
  pixel: 'Image',
  smart: 'Box',
  group: 'FolderOpen',
  vector: 'PenTool',
  adjustment: 'SlidersHorizontal',
}
function tree(entry) {
  const layers = flatten([entry])
  const rows = []
  function draw(l, depth) {
    const value = escape(l.name)
    if (rows.length >= 96) return
    rows.push(`<div role="listitem" style="padding-left:${10 + Math.min(5, depth) * 13}px">
     ${icon(glyph[l.type] || 'Layers', 14)}<span title="${value}">${value}</span>
     ${l.hidden ? icon('EyeOff', 13) : ''}<small>${typeNames[l.type] || '图层'}</small></div>`)
    if (l.children) for (let i = l.children.length - 1; i >= 0; i--) draw(l.children[i], depth + 1)
  }
  draw(entry, 0)
  const rest = layers.length - rows.length
  if (rest) rows.push(`<div>还有 ${rest} 个图层和组</div>`)
  const leaf = layers.filter((l) => !l.children)
  const types = ['text', 'vector', 'smart']
    .map((k) => {
      const n = leaf.filter((l) => l.type === k).length
      return n ? `${typeNames[k]} ${n}` : ''
    })
    .filter(Boolean)
  const summary = [`${leaf.length} 个图层`, ...types].join(' · ')
  return { rows: rows.join(''), summary }
}

export function smartLayersDialog(doc, layer, apply) {
  const info = smartInfo(doc, layer)
  const title = escape(layer.name)
  const warn = !!(info.stack || layer.placedLayer.filter?.list?.length)
  const notes = []
  if (warn) notes.push('展开后的图层不再应用外层智能滤镜和堆栈运算。')
  if (layer.hidden) notes.push('当前对象已隐藏，展开后仍会隐藏。')
  const titleText = info.sourceName || layer.name
  const body = `<section class="splitObject">
 <div class="soProof">
   <div class="soHead">${icon('Box', 16)}<strong title="${title}">${title}</strong><span>${info.width || '–'} × ${info.height || '–'} px</span></div>
   <div class="soView">
    <div class="soPages">
     <canvas class="soAfter" aria-label="转换后"></canvas>
     <canvas class="soBefore" aria-label="转换前"></canvas>
     <div class="soRule">${icon('Columns2', 16)}</div>
     <input type="range" min="0" max="100" value="50" aria-label="拖动对照分界线">
    </div>
   </div>
   <div class="soCompare" role="group" aria-label="预览方式">
   <button type="button" data-cut="100" aria-pressed="false">转换前</button><button type="button" data-cut="50" aria-pressed="true">${icon('SquareSplitVertical', 14)} 对照</button><button type="button" data-cut="0" aria-pressed="false">转换后</button>
   </div>
 </div>
 <div class="soOptions">
   <strong>图层位置</strong>
   <label><input name="placement" type="radio" value="current" checked><span>保持当前变换<small>沿用位置、旋转和缩放</small></span></label>
   <label><input name="placement" type="radio" value="original"><span>按原始尺寸居中<small>移除变换，显示原画布外的图层内容</small></span></label>
   <div class="soKeep"><label><input name="keepOriginal" type="checkbox" checked><span>保留并隐藏原智能对象</span></label>
   <small data-retain></small></div>
   ${notes.length ? `<div class="soNotice">${icon('TriangleAlert', 15)}<span>${notes.join('')}</span></div>` : ''}
   <div class="soCount" aria-live="polite"></div>
   <div class="soTree" role="list" aria-label="转换后的图层"></div>
 </div>
 </section>`
  let ready
  showDialog(
    '转换为图层',
    body,
    '转换为图层',
    () => {
      if (!ready) return false
      apply(ready)
    },
    (form) => {
      const q = (s) => form.querySelector(s)
      const before = q('.soBefore'),
        after = q('.soAfter'),
        view = q('.soPages'),
        slider = q('.soPages input')
      const confirm = q('.primary')
      const panels = form.querySelectorAll('[data-cut]')
      function cut(value) {
        slider.value = value
        view.style.setProperty('--cut', value + '%')
        const state = value === 0 || value === 100 ? value : 50
        for (const b of panels) b.setAttribute('aria-pressed', String(+b.dataset.cut === state))
        q('.soRule').hidden = state !== 50
        slider.setAttribute('aria-valuetext', `转换前 ${value}%，转换后 ${100 - value}%`)
      }
      for (const b of panels) b.onclick = () => cut(+b.dataset.cut)
      slider.oninput = () => cut(+slider.value)
      function refresh() {
        const keepOriginal = form.elements.keepOriginal.checked
        const steps = [
          { op: 'smartToLayers', id: layer.id, placement: form.elements.placement.value, keepOriginal },
        ]
        const keep = q('[data-retain]')
        keep.textContent = keepOriginal
          ? '只转换当前实例，其他实例不变。'
          : warn
            ? '当前实例及其外层效果将被移除，其他实例不变。'
            : '当前实例将被替换，其他实例不变。'
        keep.classList.toggle('soCaution', !keepOriginal)
        ready = null
        confirm.disabled = true
        try {
          const copy = snapshot(doc)
          const id = applyOperation(copy, steps[0])
          const output = locate(copy, id).l
          preview(copy, after)
          const { rows, summary } = tree(output)
          q('.soTree').innerHTML = rows
          q('.soCount').textContent = summary
          q('#formerror').textContent = ''
          ready = { doc: copy, source: doc, steps, results: [id] }
          confirm.disabled = false
        } catch (e) {
          q('.soTree').replaceChildren()
          q('.soCount').textContent = '无法按当前设置转换'
          q('#formerror').textContent = e.message
          after.width = before.width
          after.height = before.height
          after.getContext('2d').drawImage(before, 0, 0)
        }
      }
      for (const field of form.querySelectorAll('.soOptions input')) field.onchange = refresh
      preview(doc, before)
      view.style.aspectRatio = before.width + ' / ' + before.height
      view.style.setProperty('--so-aspect', before.width / before.height)
      view.title = titleText
      refresh()
      cut(50)
      form.closest('dialog').addEventListener(
        'close',
        () => {
          ready = null
          before.width = after.width = 0
          form.remove()
        },
        { once: true },
      )
    },
  )
}
