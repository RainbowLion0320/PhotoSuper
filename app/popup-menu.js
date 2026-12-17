// One popup stack for the menu bar, tool variants, panels and context menus.
// Each level scrolls independently. A flyout is a sibling of its parent so
// that overflow on a long list can never crop it.
export function menuController({ host, bar, entries, shortcut, preferences, decorate }) {
  const stack = []
  const triggers = [...bar.querySelectorAll('[data-menu]')]
  const gap = 6
  let anchor, origin, timer, hovered, priorFocus
  const cancel = () => {
    clearTimeout(timer)
    hovered = null
  }
  const select = (button, focus) => {
    if (!button || button.disabled) return
    const pane = button.parentElement
    for (const old of pane.querySelectorAll('.menuCurrent')) old.classList.remove('menuCurrent')
    button.classList.add('menuCurrent')
    if (focus) {
      button.focus({ preventScroll: true })
      button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }
  const row = (target) => target?.closest?.('button')
  const edge = (n, limit) => Math.max(gap, Math.min(n, limit - gap))
  const available = (pane) => [...pane.querySelectorAll('button:enabled')]
  function trim(depth = 0, focus = false) {
    cancel()
    if (stack.length <= depth) return
    const target = stack[depth].button
    while (stack.length > depth) {
      const { pane, button } = stack.pop()
      pane.remove()
      stack.at(-1)?.pane.classList.remove('menuCovered')
      if (button) {
        button.setAttribute('aria-expanded', 'false')
        button.removeAttribute('aria-controls')
      }
    }
    if (!depth) {
      host.hidden = true
      anchor = null
      if (focus) (target || priorFocus)?.focus({ preventScroll: true })
      priorFocus = null
    } else if (focus && target) select(target, true)
  }

  function position(level, i) {
    const { pane, button } = level
    const rect = button?.getBoundingClientRect()
    const outer = i ? pane : host
    const barItem = triggers.includes(anchor)
    const below = rect && Math.ceil(rect.bottom) + 3
    const top = barItem ? Math.ceil(anchor.getBoundingClientRect().bottom) + 3 : gap
    pane.style.maxHeight = Math.max(1, innerHeight - top - gap) + 'px'
    const w = pane.offsetWidth, h = pane.offsetHeight
    let x, y
    if (i) {
      const parent = stack[i - 1].pane.getBoundingClientRect()
      const left = parent.left - w + 2, right = parent.right - 2
      const reverse = right + w > innerWidth - gap && left >= gap
      x = reverse ? left : right
      y = rect.top - 5
      if (right + w > innerWidth - gap && !reverse) {
        // A click or a key can replace the list. Hover must never move a
        // different command under the pointer while the user is aiming.
        if (level.hover) return false
        const back = document.createElement('button')
        back.className = 'menuBack'
        back.setAttribute('role', 'menuitem')
        back.tabIndex = -1
        back.textContent = '‹　返回' + stack[i - 1].key
        back.onclick = (e) => {
          e.stopPropagation()
          trim(i, true)
        }
        pane.prepend(back)
        stack[i - 1].pane.classList.add('menuCovered')
        x = parent.left
        y = parent.top
      }
    } else {
      x = origin.x ?? rect?.left ?? gap
      y = origin.y ?? below ?? gap
      if (origin.y == null && rect && !barItem && y + h > innerHeight - gap) {
        const above = rect.top - h - 3
        if (above >= gap) y = above
        else {
          // Avoid hiding a right-hand panel button with its own long menu.
          const left = rect.left - w - 3
          if (left >= gap) x = left
          else if (rect.right + 3 + w < innerWidth - gap) x = rect.right + 3
          else {
            pane.style.maxHeight = Math.max(1, Math.max(rect.top, innerHeight - rect.bottom) - gap - 3) + 'px'
            if (rect.top > innerHeight - rect.bottom) y = rect.top - pane.offsetHeight - 3
          }
        }
      }
    }
    outer.style.left = edge(Math.round(x), innerWidth - pane.offsetWidth) + 'px'
    outer.style.top = Math.max(top, edge(Math.round(y), innerHeight - pane.offsetHeight)) + 'px'
    scrollIndicator(pane)
    return true
  }
  function scrollIndicator(pane) {
    // Overlay scrollbars disappear even when more commands are off screen.
    const total = pane.scrollHeight, height = pane.clientHeight
    const scroll = total > height && pane.offsetWidth - pane.clientWidth <= 2
    pane.classList.toggle('menuScroll', scroll)
    if (!scroll) return
    const size = Math.max(18, Math.round((height - 12) * height / total))
    const y = 6 + Math.round((height - 12 - size) * pane.scrollTop / (total - height))
    pane.style.setProperty('--scroll-size', size + 'px')
    pane.style.setProperty('--scroll-offset', y + 'px')
  }
  function openLevel(key, button, i, focus = false, all = false, hover = false) {
    const items = entries(key)
    if (!items) return
    trim(i)
    const pane = document.createElement('div')
    pane.id = 'menuPane-' + i
    pane.className = 'menuPane' + (i ? ' menuChild' : '')
    pane.setAttribute('role', 'menu')
    pane.setAttribute('aria-label', key)
    const settings = preferences()
    let hidden = false, divide = false
    for (const item of items) {
      if (!item) {
        divide = !!pane.childElementCount
        continue
      }
      const [id, title, fallback] = item
      if (!all && settings?.hidden.has(id)) {
        hidden = true
        continue
      }
      if (divide) {
        pane.append(document.createElement('hr'))
        divide = false
      }
      const b = document.createElement('button')
      b.setAttribute('role', 'menuitem')
      b.tabIndex = -1
      b.dataset.action = id
      b.className = 'keyMark-' + (settings?.colors[id] || 'none')
      const label = document.createElement('span')
      label.className = 'menuLabel'
      label.textContent = title
      b.append(label)
      if (id.startsWith('menu:')) {
        b.setAttribute('aria-haspopup', 'menu')
        b.setAttribute('aria-expanded', 'false')
        b.dataset.submenu = id.slice(5)
      } else {
        const hint = shortcut(id, fallback)
        if (hint) {
          const k = document.createElement('kbd')
          k.textContent = hint
          b.append(k)
        }
      }
      pane.append(b)
    }
    if (hidden) {
      const reveal = document.createElement('button')
      reveal.textContent = '显示所有菜单项'
      reveal.className = 'showMenuItems'
      reveal.tabIndex = -1
      reveal.setAttribute('role', 'menuitem')
      reveal.onclick = (e) => {
        e.stopPropagation()
        openLevel(key, button, i, !e.detail, true)
      }
      pane.append(reveal)
    }
    if (!pane.childElementCount) return
    if (button) {
      button.setAttribute('aria-haspopup', 'menu')
      button.setAttribute('aria-expanded', 'true')
      button.setAttribute('aria-controls', pane.id)
    }
    if (!i) anchor = button
    const level = { key, pane, button, hover }
    stack.push(level)
    host.hidden = false
    host.append(pane)
    decorate?.(key, pane)
    if (!position(level, i)) return trim(i)
    for (const label of pane.querySelectorAll('.menuLabel')) {
      if (label.scrollWidth > label.clientWidth) label.parentNode.title = label.textContent
    }
    pane.addEventListener('scroll', () => {
      scrollIndicator(pane)
      if (stack[i] === level && stack.length > i + 1) trim(i + 1)
    })
    if (focus) select(pane.querySelector('[data-action]:enabled') || available(pane)[0], true)
  }
  function show(key, button, x, y, focus = false) {
    const same = button && anchor === button && key === stack[0]?.key
    const last = stack.length ? priorFocus : document.activeElement
    trim()
    if (same && !focus) return
    priorFocus = last
    origin = { x, y }
    openLevel(key, button, 0, focus)
  }

  function branch(button, focus, hover = false) {
    const depth = stack.findIndex((v) => v.pane === button.parentElement) + 1
    if (!depth) return
    cancel()
    select(button, false)
    const child = stack[depth]
    if (child?.button === button) {
      if (hover) return
      if (!child.hover && !focus) return trim(depth)
      child.hover = false
      if (focus) select(available(child.pane)[0], true)
    } else if (button.dataset.submenu) openLevel(button.dataset.submenu, button, depth, focus, false, hover)
    else trim(depth)
  }

  bar.addEventListener('pointerover', (e) => {
    const b = row(e.target)
    if (e.pointerType === 'touch' || !triggers.includes(anchor) || !triggers.includes(b)) return
    cancel()
    if (b !== anchor) {
      hovered = b
      timer = setTimeout(() => show(b.dataset.menu, b), 100)
    }
  })
  bar.addEventListener('pointerleave', cancel)
  host.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return
    const b = row(e.target)
    if (b === hovered) return
    cancel()
    if (!b || b.disabled) return
    const i = stack.findIndex((v) => v.pane === b.parentElement)
    if (i < 0) return
    hovered = b
    select(b, false)
    // Give the pointer time to travel diagonally into an existing flyout.
    if (!b.dataset.submenu || innerWidth >= 620)
      timer = setTimeout(() => branch(b, false, true), stack[i + 1] ? 260 : 140)
  })
  host.addEventListener('pointerleave', cancel)
  host.addEventListener('click', (e) => {
    const b = row(e.target)
    if (!b) return
    if (b.dataset.submenu) {
      e.stopPropagation()
      branch(b, !e.detail)
    } else if (b.dataset.action) trim()
  })
  host.addEventListener('contextmenu', (e) => e.preventDefault())

  function outside(e) {
    if (!stack.length || host.contains(e.target) || anchor?.contains(e.target)) return
    trim()
    // A dismissal over the canvas must not also paint, transform or select.
    if (e.type === 'pointerdown' && e.button === 0 && e.target.closest?.('#viewport')) {
      e.preventDefault()
      e.stopPropagation()
    }
  }
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('click', outside, true)
  document.addEventListener('scroll', (e) => {
    if (anchor && e.target.contains?.(anchor)) trim()
  }, true)
  window.addEventListener('blur', () => trim())
  window.addEventListener('resize', () => {
    if (!stack.length) return
    if (!anchor?.getClientRects().length) trim()
    else {
      trim(1)
      position(stack[0], 0)
    }
  })

  function stepHeader(from, amount) {
    const b = triggers[(triggers.indexOf(from) + amount + triggers.length) % triggers.length]
    show(b.dataset.menu, b, null, null, true)
  }
  document.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229 || document.querySelector('dialog[open]')) return
    const { key } = e
    if (e.metaKey || e.ctrlKey || e.altKey) {
      if (!['Control', 'Meta', 'Alt'].includes(key)) trim()
      return
    }
    const trigger = triggers.includes(e.target)
    const enter = key === 'Enter' || key === ' '
    const opener = !e.shiftKey && key === 'F10' && !preferences()?.f10
    if (e.repeat && (key === 'Escape' || opener)) {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if (!stack.length && !opener && !(trigger && (enter || key.startsWith('Arrow')))) return
    if (stack.length && key === 'Tab') {
      trim(0, true)
      e.stopPropagation()
      return
    }
    if (key === 'Shift') return
    e.preventDefault()
    e.stopPropagation()
    if (opener) {
      if (stack.length) trim(0, true)
      else stepHeader(triggers[0], 0)
      return
    }
    if (!stack.length) {
      stepHeader(e.target, key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0)
      if (key === 'ArrowUp' && stack.length) select(available(stack[0].pane).at(-1), true)
      return
    }
    cancel()
    const i = stack.length - 1
    const pane = stack[i].pane
    const buttons = available(pane)
    const at = buttons.indexOf(pane.querySelector('.menuCurrent'))
    const current = buttons[at]
    if (key === 'Escape') trim(i, true)
    else if (key === 'ArrowLeft' && i) trim(i, true)
    else if (key === 'ArrowRight' && current?.dataset.submenu) branch(current, true)
    else if ((key === 'ArrowRight' || key === 'ArrowLeft') && triggers.includes(anchor))
      stepHeader(anchor, key === 'ArrowRight' ? 1 : -1)
    else if (key === 'Home' || key === 'End') select(buttons.at(key === 'Home' ? 0 : -1), true)
    else if (key === 'ArrowUp' || key === 'ArrowDown') {
      const next = key === 'ArrowDown' ? (at + 1) % buttons.length : at <= 0 ? buttons.length - 1 : at - 1
      select(buttons[next], true)
    } else if (enter && !e.repeat) {
      if (current) current.click()
      else select(buttons[0], true)
    }
  }, true)
  return show
}
