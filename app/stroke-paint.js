import { gradientPanel, rampCanvas } from './gradient-panel.js'
import { snapshot, applyOperation } from '../core/document.js'

const paints = [
  'strokeColor',
  'strokeGradient',
  'strokePatternId',
  'strokePatternScale',
  'strokePatternAngle',
  'strokePatternX',
  'strokePatternY',
  'strokePatternLinked',
]

// Paint is independent of stroke width, alignment and dash geometry.
// Keep each draft when switching kinds, only submitting the active one.
export function strokePaint({ box, v, doc, changes, ink, inks, download, paint, changed, schedule }) {
  const field = (k) => box.querySelector('[name="' + k + '"]')
  const selector = field('strokeMethod')
  if (!selector) return () => false
  const get = (k) => field(k).value
  let gradient = v.strokeGradient || {
    method: 'classic',
    style: 'linear',
    angle: 90,
    stops: [{ color: v.strokeColor || ink.fg }, { color: ink.bg }],
  }
  let dirty = !v.strokeGradient
  const values = () => ({
    style: get('strokeGStyle'),
    angle: +get('strokeGAngle'),
    scale: +get('strokeGScale') / 100,
    reverse: field('strokeGReverse').checked,
    align: field('strokeGAlign').checked,
    dither: field('strokeGDither').checked,
  })
  const button = box.querySelector('[data-stroke-ramp]')
  function show() {
    for (const area of box.querySelectorAll('[data-stroke-paint]'))
      area.hidden = area.dataset.strokePaint !== selector.value
    if (selector.value === 'gradient') {
      const preview = { ...gradient, ...values() }
      rampCanvas(button.querySelector('canvas'), preview, preview.reverse, doc)
      button.title = (gradient.name || '描边渐变') + ' · 编辑色标和透明度'
    }
  }
  function apply() {
    for (const key of paints) delete changes[key]
    if (selector.value === 'gradient') {
      changes.strokeGradient = { ...(dirty ? gradient : {}), ...values() }
    } else if (selector.value === 'pattern') {
      Object.assign(changes, {
        strokePatternId: get('strokePatternId'),
        strokePatternScale: +get('strokePatternScale') / 100,
        strokePatternAngle: +get('strokePatternAngle'),
        strokePatternX: +get('strokePatternX'),
        strokePatternY: +get('strokePatternY'),
        strokePatternLinked: field('strokePatternLinked').checked,
      })
    } else changes.strokeColor = inks.get('strokeColor', get('strokeColor'))
    show()
  }
  button.onclick = () =>
    gradientPanel({
      doc,
      ink,
      download,
      current: { ...gradient, ...values() },
      preview(next) {
        if (!next) return schedule()
        const temp = snapshot(doc)
        applyOperation(temp, { ...changes, strokeGradient: next, strokeEnabled: true })
        paint(temp)
      },
      save(next) {
        gradient = next
        dirty = true
        changes.strokeEnabled = field('strokeEnabled').checked = true
        apply()
        changed()
      },
      cancel: schedule,
    })
  show()
  return (key) => {
    if (
      key !== 'strokeMethod' &&
      key !== 'strokeColor' &&
      !key.startsWith('strokeG') &&
      !key.startsWith('strokePattern')
    )
      return false
    apply()
    return true
  }
}
