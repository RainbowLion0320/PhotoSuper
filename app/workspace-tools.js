import { showDialog, tools, escape } from './ui.js'
import { icon } from './icons.js'

export function editToolbar(settings, apply, baseline) {
  let selected = settings.order[0]
  let drag, root
  const items = (k) => tools.filter((t) => t && (t[4] || t[0]) === k)
  const btn = (key, text) => `<button type="button" data-ws-action="${key}">${text}</button>`
  const list = (id, title) =>
    `<section><h4>${title}</h4><div class="wsToolList" data-list="${id}" role="listbox" aria-label="${title}"></div></section>`
  const html = `<div class="wsToolsEdit">
   <div class="wsToolPair">${list('shown', '工具栏')}${list('extra', '额外工具')}</div>
   <div class="wsToolFoot"><div class="wsToolName"></div>
    <div class="wsToolButtons">${btn('up', icon('ArrowUp', 15) + '上移')}${btn('down', icon('ArrowDown', 15) + '下移')}${btn('extra', '移到额外工具')}${btn('line', '添加分隔线')}${btn('restore', '恢复默认')}</div>
    <p>将工具组拖到目标位置。额外工具可从工具栏的省略号、快捷键和快速查找中使用。</p>
   </div></div>`
  const group = (key) => (settings.hidden.includes(key) ? 'extra' : 'shown')
  const visible = (id) => settings.order.filter((k) => group(k) === id)
  const toggle = (list, key) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key])
  const q = (s) => root.querySelector(s)
  const control = (k) => q('[data-ws-action="' + k + '"]')
  function draw(scroll = false) {
    for (const id of ['shown', 'extra']) {
      const el = q('[data-list=' + id + ']')
      el.innerHTML =
        visible(id)
          .map((k) => {
            const rows = items(k),
              [, , name, shortcut] = rows[0]
            const hr = id === 'shown' && settings.separators.includes(k)
            const title = rows.map((t) => t[2]).join('、')
            return `<button type="button" role="option" data-ws-slot="${k}" title="${escape(title)}" draggable="true" aria-selected="${k === selected}" class="${hr ? 'wsSeparate' : ''}">${icon('GripVertical', 14)}${icon(rows[0][1], 16)}<span>${escape(name)}</span>${rows.length > 1 ? '<small>+' + (rows.length - 1) + '</small>' : ''}<kbd>${shortcut}</kbd></button>`
          })
          .join('') || '<p>拖放到这里</p>'
    }
    const id = group(selected),
      list = visible(id)
    control('up').disabled = list.indexOf(selected) <= 0
    control('down').disabled = list.indexOf(selected) >= list.length - 1
    control('extra').textContent = id === 'extra' ? '移回工具栏' : '移到额外工具'
    control('line').disabled = id === 'extra'
    control('line').textContent = settings.separators.includes(selected) ? '移除分隔线' : '添加分隔线'
    q('.wsToolName').textContent = items(selected)
      .map((t) => t[2])
      .join('、')
    if (scroll) q('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }
  function move(key, target, side, after) {
    selected = key
    if (!target || target !== key) {
      const order = settings.order
      order.splice(order.indexOf(key), 1)
      order.splice(target ? order.indexOf(target) + Number(after) : order.length, 0, key)
      if (group(key) !== side) settings.hidden = toggle(settings.hidden, key)
    }
    draw(true)
  }
  function action(id) {
    if (['up', 'down'].includes(id)) {
      const list = visible(group(selected))
      const other = list[list.indexOf(selected) + (id === 'up' ? -1 : 1)]
      if (other) move(selected, other, group(selected), id === 'down')
      return
    }
    if (id === 'line') settings.separators = toggle(settings.separators, selected)
    if (id === 'extra') settings.hidden = toggle(settings.hidden, selected)
    if (id === 'restore') for (const k of ['separators', 'order', 'hidden']) settings[k] = [...baseline[k]]
    draw(true)
  }
  showDialog(
    '自定工具栏',
    html,
    '完成',
    () => apply(settings),
    (form) => {
      root = form.querySelector('.wsToolsEdit')
      draw()
      root.onclick = (e) => {
        const b = e.target.closest('button')
        if (b?.dataset.wsSlot) {
          selected = b.dataset.wsSlot
          draw()
          q('[aria-selected=true]').focus({ preventScroll: true })
        } else if (b?.dataset.wsAction) action(b.dataset.wsAction)
      }
      root.onkeydown = (e) => {
        if (!e.target.dataset.wsSlot || !e.key.startsWith('Arrow')) return
        e.preventDefault()
        selected = e.target.dataset.wsSlot
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') action('extra')
        else action(e.key === 'ArrowUp' ? 'up' : 'down')
        q('[aria-selected=true]').focus()
      }
      root.ondragstart = (e) => {
        const b = e.target.closest('[data-ws-slot]')
        if (!b) return
        drag = b.dataset.wsSlot
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData('text/plain', drag)
      }
      function clear() {
        root
          .querySelectorAll('.wsBefore,.wsAfter,.wsOver')
          .forEach((el) => el.classList.remove('wsBefore', 'wsAfter', 'wsOver'))
      }
      const below = (e, b) => b && e.clientY > b.getBoundingClientRect().top + b.offsetHeight / 2
      root.ondragover = (e) => {
        if (!drag) return
        e.preventDefault()
        clear()
        const b = e.target.closest('[data-ws-slot]')
        if (b) b.classList.add(below(e, b) ? 'wsAfter' : 'wsBefore')
        e.target.closest('.wsToolList')?.classList.add('wsOver')
      }
      root.ondrop = (e) => {
        e.preventDefault()
        e.stopPropagation()
        if (!drag) return
        const dest = e.target.closest('.wsToolList')
        const b = e.target.closest('[data-ws-slot]')
        if (dest) move(drag, b?.dataset.wsSlot, dest.dataset.list, below(e, b))
        drag = null
        clear()
      }
      root.ondragend = () => {
        drag = null
        clear()
      }
    },
  )
}
