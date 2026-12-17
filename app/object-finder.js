import { locateSubjects, targetAt } from '../core/subject.js'
import { selectionTask } from './subject-provider.js'
import { $, toast } from './ui.js'

// Candidate rectangles live outside the artwork and are never part of a
// snapshot, the exported image or the change history. Keep only geometry
// after detection. Any document or sampling change invalidates the job.
export function objectFinder({ viewport, point }) {
  const overlay = document.createElement('div')
  overlay.id = 'objectHints'
  overlay.setAttribute('aria-hidden', 'true')
  $('#paper').insertBefore(overlay, $('#ants'))
  let current = null,
    hover = null
  function focus(hit) {
    if (hover === hit) return
    hover?.element.classList.remove('over')
    hover = hit
    hover?.element.classList.add('over')
  }
  viewport.addEventListener('pointermove', (event) => {
    if (!current?.items) return
    const [x, y] = point(event)
    focus(event.buttons ? null : targetAt(current.items, x, y))
  })
  viewport.addEventListener('pointerleave', () => focus(null))
  function label() {
    const control = $('#context [data-action="sel:finder"]')
    if (!control) return
    control.setAttribute('aria-pressed', String(!!current))
    control.classList.toggle('pressed', !!current)
    control.textContent = !current ? '查找对象' : current.items ? '候选 ' + current.items.length : '查找中…'
    control.title = current
      ? '点击标记区域选择对象，拖动可自行框选。点击此处隐藏提示'
      : '在本机查找可点选的对象'
  }
  function remove() {
    current?.job.cancel()
    current = null
    focus(null)
    overlay.replaceChildren()
  }
  function update(tab, layer, enabled, settings) {
    if (!enabled || tab?.quickMask || !tab || tab.large) {
      remove()
      label()
      return
    }
    const revision = tab.states?.[tab.index]?.revision || tab.doc
    const key = settings.target + ':' + (settings.merged ? 'merged' : layer?.id)
    if (current?.tab === tab && current.revision === revision && current.key === key) {
      label()
      return
    }
    remove()
    const entry = (current = { tab, key, revision, job: selectionTask() })
    label()
    // Let the newly selected tool paint its toolbar before sampling.
    requestAnimationFrame(async () => {
      if (current !== entry) return
      try {
        const d = tab.doc
        const items = await locateSubjects(
          d,
          { kind: settings.target, merged: settings.merged },
          layer,
          entry.job,
        )
        if (current !== entry) return
        entry.items = items
        const count = new Map()
        for (const p of items) count.set(p.label, 1 + (count.get(p.label) || 0))
        const sequence = new Map()
        for (const p of items.slice().sort((a, b) => a.x - b.x || a.y - b.y)) {
          const n = 1 + (sequence.get(p.label) || 0)
          sequence.set(p.label, n)
          const box = (p.element = document.createElement('div'))
          const text = document.createElement('span')
          text.textContent = p.label + (count.get(p.label) > 1 ? ' ' + n : '')
          const score = document.createElement('small')
          score.textContent = Math.round(p.confidence * 100) + '%'
          text.append(score)
          box.append(text)
          box.className = 'objectHint'
          Object.assign(box.style, {
            left: (100 * p.x) / d.width + '%',
            top: (100 * p.y) / d.height + '%',
            width: (100 * p.width) / d.width + '%',
            height: (100 * p.height) / d.height + '%',
          })
          overlay.append(box)
        }
        if (!items.length) toast('没有找到可靠目标，仍可直接拖框选择。')
      } catch (error) {
        if (current !== entry) return
        entry.items = []
        toast(error.message, true)
      } finally {
        if (current === entry) label()
      }
    })
  }
  return { update }
}
