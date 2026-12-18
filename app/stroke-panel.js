import { dashAppearance } from '../core/stroke-pattern.js'

const presets = [
  ['实线', [], 'butt'],
  ['短划线', [6, 4], 'butt'],
  ['长划线', [18, 6], 'butt'],
  ['圆点', [0, 7], 'round'],
  ['点划线', [12, 5, 0, 5], 'round'],
]

// Give round dots enough separation to remain visible on thick strokes.
function preset(index, width) {
  const [name, values, cap] = presets[index]
  if (cap !== 'round') return [name, values, cap]
  const scale = Math.max(1, (Number(width) || 0) / 3)
  return [name, values.map((v) => Math.min(4096, Math.round(v * scale))), cap]
}

export const dashControls = `
  <div class="dashStrip">
    <div class="dashChoices" role="group" aria-label="描边预设">${presets
      .map(([label], i) => `<button type="button" data-dash-preset="${i}">${label}</button>`)
      .join('')}</div>
    <svg class="dashSample" viewBox="0 0 300 26" role="img" aria-label="线段和间隔预览">
      <path d="M10 13 H290" stroke="currentColor" fill="none"/>
    </svg>
    <div data-dash-label class="note" role="status"></div>
  </div>`

export function parseDashes(text) {
  return text.trim()
    ? text
        .trim()
        .split(/[,，\s]+/)
        .filter(Boolean)
        .map(Number)
    : []
}

export function convertDashes(values, width, unit) {
  if (!(width > 0)) return values
  return values.map(n => +(unit === 'width' ? n / width : n * width).toFixed(8))
}

export function dashPreview(box, open) {
  const field = (name) => box.querySelector('[name="' + name + '"]')
  const input = field('dashes')
  if (!input) return () => {}
  const status = box.querySelector('[data-dash-label]')
  const sample = box.querySelector('.dashSample path')
  const choices = box.querySelectorAll('[data-dash-preset]')
  const display = (value) => String(+value.toFixed(4))
  for (const button of choices)
    button.onclick = () => {
      const width = +field('strokeWidth').value
      const [, values, tip] = preset(+button.dataset.dashPreset, width)
      if (values.length) {
        field('cap').value = tip
        field('cap').dispatchEvent(new Event('input', { bubbles: true }))
      }
      const unit = field('dashUnit').value
      input.value = (unit === 'width' ? convertDashes(values, width, unit) : values).join(' ')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  function refresh() {
    const cap = field('cap').value
    const values = parseDashes(input.value)
    const width = +field('strokeWidth').value
    const relative = field('dashUnit').value === 'width'
    const factor = relative ? width : 1
    const { pattern, period, changed, warning, error } = dashAppearance(
      values,
      cap,
      open || field('position').value === 'center',
      factor,
    )
    const enabled = field('strokeEnabled').checked
    const offset = +field('dashOffset').value
    for (const button of choices) {
      const [, sizes, tip] = preset(+button.dataset.dashPreset, width)
      const match =
        (!sizes.length || cap === tip) &&
        sizes.length === values.length &&
        sizes.every((n, i) => Math.abs(n - values[i] * factor) <= 0.00003)
      button.setAttribute('aria-pressed', String(match))
    }
    input.setAttribute('aria-invalid', String(!!error))
    status.classList.toggle('dashWarn', !!(error || warning))
    sample.setAttribute('visibility', enabled && width > 0 && !error ? 'visible' : 'hidden')
    if (error) {
      status.textContent = error
      return
    }
    const scale = Math.min(2, 14 / Math.max(width, 0.01), 132 / Math.max(period, 1))
    sample.setAttribute('stroke-width', String(Math.max(0.5, width * scale)))
    sample.setAttribute('stroke-linecap', cap)
    sample.setAttribute('stroke-dasharray', pattern.map((n) => n * scale).join(' ') || 'none')
    sample.setAttribute('stroke-dashoffset', String(offset * scale))
    const summary = period ? '每 ' + display(period) + ' px 重复' : '实线'
    const detail = (changed || relative) && period ? '实际绘制 ' + pattern.map(display).join(' ') + ' px' : ''
    status.textContent = [enabled && width > 0 ? summary : '描边已关闭', detail, warning]
      .filter(Boolean)
      .join(' · ')
  }
  refresh()
  return refresh
}
