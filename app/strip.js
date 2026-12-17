import { icon } from './icons.js'

// Keep the options bar and document tabs usable with a mouse, even when
// the OS hides scrollbars. Navigation is visible only when items overflow.
export function bindStrip(list, label) {
  const tabs = list.id === 'tabs'
  function arrow(direction) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'stripArrow'
    b.dataset.step = String(direction)
    b.setAttribute('aria-controls', list.id)
    b.title = (direction < 0 ? '向左查看' : '向右查看') + label
    b.setAttribute('aria-label', b.title)
    b.innerHTML = icon(direction < 0 ? 'ChevronLeft' : 'ChevronRight', 14)
    b.hidden = true
    b.onclick = () => {
      list.scrollLeft += direction * Math.max(32, Math.floor(list.clientWidth * (list.classList.contains('singleTab') ? 1 : 0.78)))
      update()
    }
    return b
  }
  const prev = arrow(-1), next = arrow(1)
  list.before(prev)
  list.after(next)
  function update() {
    prev.disabled = list.scrollLeft < 1
    next.disabled = list.scrollLeft + list.clientWidth >= list.scrollWidth - 1
  }
  let pending = false
  function measure() {
    if (pending) return
    pending = true
    requestAnimationFrame(() => {
      pending = false
      const x = list.scrollLeft
      prev.hidden = next.hidden = true
      if (tabs) list.classList.remove('singleTab')
      if (list.clientWidth === 0 || list.scrollWidth <= list.clientWidth + 1) return
      prev.hidden = next.hidden = false
      // If only one tab fits, never leave a neighbouring close button at the edge.
      if (tabs && list.clientWidth < 212) list.classList.add('singleTab')
      list.scrollLeft = x
      if (tabs) list.querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      update()
    })
  }
  list.addEventListener('scroll', update, { passive: true })
  list.addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey || e.deltaX || !e.deltaY || prev.hidden ||
        e.target.closest('input, select, textarea')) return
    const x = list.scrollLeft
    list.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 22 : e.deltaMode === 2 ? list.clientWidth : 1)
    if (x !== list.scrollLeft) e.preventDefault()
  }, { passive: false })
  const size = new ResizeObserver(measure)
  size.observe(list.parentElement)
  for (const other of list.parentElement.querySelectorAll('#viewControls, #currentTool, #recover')) size.observe(other)
  new MutationObserver(measure).observe(list, { childList: true })
  measure()
}
