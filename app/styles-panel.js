import { userMask } from '../core/user-mask.js'
import { floating, live } from './adjust.js'
import { applyOperation, snapshot } from '../core/document.js'
import { check } from '../core/surface.js'
export const toggle = (text, key, value) =>
  `<label><input type="checkbox" name="${key}" ${value ? 'checked' : ''}>${text}</label>`
export function slider(label, name, value, min, max, unit = '', step = 1, scale = 1) {
  const n = Number((value * scale).toFixed(3))
  return `<label class="property"><span>${label}</span><input type="range" name="${name}" aria-label="${label}" min="${min}" max="${max}" step="${step}" value="${n}" data-scale="${scale}"><input type="number" data-for="${name}" aria-label="${label}数值" min="${min}" max="${max}" step="${step}" value="${n}"><span>${unit}</span></label>`
}
export function readSetting(el) {
  let field = el
  if (el.dataset.for) {
    field = el.closest('label').querySelector('input[type=range]')
    if (!el.value || !el.validity.valid) return null
    field.value = el.value
  }
  if (field.type === 'range') {
    const value = +field.value
    field.closest('label').querySelector('input[type=number]').value = value
    return [field.name, value / (+field.dataset.scale || 1)]
  }
  return [field.name, field.type === 'checkbox' ? field.checked : field.value]
}
export function propertyPanel({ title, body, doc, paint, apply, ops, step }) {
  const { box, q } = floating(
    title,
    body + live,
    () => {
      const commands = ops()
      if (commands.length) apply(commands, step || title)
    },
    () => paint(),
  )
  box.classList.add('propertyPanel')
  let frame
  const preview = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (!box.open) return
      try {
        q('.warn').hidden = true
        const d = snapshot(doc)
        for (const op of ops()) applyOperation(d, op)
        if (q('[name=live]').checked) paint(d)
        else paint()
      } catch (e) {
        q('.warn').textContent = e.message
        q('.warn').hidden = false
      }
    })
  }
  q('[name=live]').onchange = preview
  return { box, q, preview }
}
export function maskPanel({ doc, layer, paint, apply }) {
  check(userMask(layer), '请先创建图层蒙版')
  const m = userMask(layer),
    cmd = { op: 'maskOptions', id: layer.id }
  const body = `<div class="settings">${slider('浓度', 'density', m.userMaskDensity ?? 1, 0, 100, '%', 1, 100)}
  ${slider('羽化', 'feather', m.userMaskFeather || 0, 0, Math.max(250, m.userMaskFeather || 0), 'px', 0.1)}
  ${toggle('停用蒙版', 'disabled', m.disabled)}</div>`
  const { q, preview } = propertyPanel({
    title: '蒙版属性',
    body,
    doc,
    paint,
    apply,
    ops: () => (Object.keys(cmd).length > 2 ? [cmd] : []),
  })
  q('.settings').oninput = (e) => {
    const pair = readSetting(e.target)
    if (pair) cmd[pair[0]] = pair[1]
    preview()
  }
}
