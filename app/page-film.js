import { escape } from './ui.js'
import { renderDocument } from '../core/document.js'
import { displayCanvas } from '../core/color-view.js'

export function preview(doc, canvas) {
  const src = renderDocument(doc)
  const scale = Math.min(1, 630 / src.width, 460 / src.height)
  canvas.width = Math.max(1, Math.round(src.width * scale))
  canvas.height = Math.max(1, Math.round(src.height * scale))
  const g = canvas.getContext('2d')
  g.imageSmoothingQuality = 'high'
  g.drawImage(src, 0, 0, canvas.width, canvas.height)
  const color = displayCanvas(doc, canvas)
  if (color !== canvas) {
    g.clearRect(0, 0, canvas.width, canvas.height)
    g.drawImage(color, 0, 0)
  }
}
function filmRows(items) {
  return items
    .map(
      (p, i) => `<div class="tiffPage" data-item="${i}">
   <input type="checkbox" aria-label="选取第 ${i + 1} 页" ${p.selected ? 'checked' : ''}>
   <button type="button"><span>${i + 1}</span><strong>${escape(p.name || '未命名')}</strong><small>${p.width} × ${p.height}　·　${p.bits} 位${p.layered ? '　·　分层' : ''}</small></button>
 </div>`,
    )
    .join('')
}
export function bindFilm(el, items, show) {
  const rows = [...el.querySelectorAll('[data-item]')],
    list = rows[0].parentNode
  const selected = () =>
    [...list.children].filter((x) => x.querySelector('input').checked).map((x) => items[+x.dataset.item])
  const count = () =>
    (el.querySelector('[data-page-count]').textContent = '已选 ' + selected().length + ' / ' + items.length)
  let current
  const focus = (row) => {
    current?.classList.remove('current')
    current = row
    row.classList.add('current')
    el.querySelector('#formerror').textContent = ''
    try {
      show(items[+row.dataset.item])
    } catch (e) {
      el.querySelector('#formerror').textContent = e.message
    }
  }
  rows.forEach((row) => {
    row.onclick = (e) => {
      if (e.target.tagName !== 'INPUT' && !row.querySelector('input').checked) {
        if (!e.shiftKey) for (const x of rows) x.querySelector('input').checked = false
        row.querySelector('input').checked = true
      }
      focus(row)
      count()
    }
  })
  el.querySelector('[data-all-pages]').onclick = () => {
    const on = selected().length < items.length
    for (const row of rows) row.querySelector('input').checked = on
    count()
  }
  const move = (delta) => {
    const to = delta < 0 ? current.previousElementSibling : current.nextElementSibling
    if (!to) return
    if (delta < 0) list.insertBefore(current, to)
    else list.insertBefore(to, current)
    Array.from(list.children).forEach((r, i) => {
      r.querySelector('span').textContent = i + 1
      r.querySelector('input').setAttribute('aria-label', '选取第 ' + (i + 1) + ' 页')
    })
    current.scrollIntoView({ block: 'nearest' })
  }
  const up = el.querySelector('[data-page-up]'),
    down = el.querySelector('[data-page-down]')
  if (up) up.onclick = () => move(-1)
  if (down) down.onclick = () => move(1)
  count()
  focus(rows.find((r) => r.querySelector('input').checked) || rows[0])
  return selected
}
export const film = (
  pages,
  order,
) => `<div class="proofLoad"><span data-page-count></span><button type="button" data-all-pages>全选 / 清空</button>
 ${order ? '<button type="button" data-page-up>上移</button><button type="button" data-page-down>下移</button>' : ''}</div>
 <div class="tiffList">${filmRows(pages)}</div>`
