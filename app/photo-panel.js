import { panelChanges } from './adjust.js'
import { propertyPanel, slider, toggle, readSetting } from './styles-panel.js'
import { choose, escape } from './ui.js'
import { icon } from './icons.js'
import { readSettings, editedAdjustment } from '../core/adjustment-edit.js'
import { photoGroups, photoPresets, matchPhotoPreset, presetColor } from '../core/photo-preset.js'
import { samplePhoto } from '../core/photo-sample.js'
import { toneSource } from '../core/auto-tone.js'
import { check } from '../core/surface.js'

const kind = 'photo filter'
const hex = /^#?[0-9a-f]{6}$/i
const choices = {
  custom: '自定颜色',
  ...Object.fromEntries(Object.entries(photoPresets).map(([id, [title]]) => [id, title])),
}
const prompt = {
  sample: '在画布上取色，按住 Shift 取 5 × 5 平均色',
  neutralize: '点选应为灰色或白色的区域，按住 Shift 取 5 × 5 平均色',
}
const swatches = photoGroups
  .map(
    ([name, ids]) =>
      `<div role="group" aria-label="${name}滤镜"><span>${name}</span>${ids
        .map((id) => {
          const [label, color] = photoPresets[id]
          return `<button data-photo="${id}" title="${label} · ${color.toUpperCase()}" aria-label="${label}" style="--dye:${color}"></button>`
        })
        .join('')}</div>`,
  )
  .join('')
function body(start, ink, gray) {
  return `${choose('滤镜', 'preset', choices, matchPhotoPreset(start.color) ?? 'custom')}
 <div class="photoChips">${swatches}</div>
 <div class="photoInput"><label>颜色<input type="color" name="color" value="${start.color}"></label>
 <input type="text" name="hex" aria-label="滤镜颜色十六进制" maxlength="7" spellcheck="false" autocomplete="off">
 <button data-ink title="使用前景色" style="--dye:${escape(ink.fg)}"><i></i>前景色</button></div>
 ${slider('浓度', 'density', start.density, 1, 100, '%', 1, 100)}
 ${toggle('保持明度', 'preserveLuminosity', start.preserveLuminosity)}
 <div class="photoSample"><button data-ref="sample">${icon('Pipette')}取色</button>
 <button data-ref="neutralize" ${gray ? 'disabled' : ''}>${icon('Pipette')}中和偏色</button></div>
 <output class="photoHint" aria-live="polite"></output>
 <div class="photoFoot"><button data-reset title="恢复默认照片滤镜">默认</button><button data-original title="还原打开面板时的设置">还原</button></div>`
}
export function photoPanel({ doc, layer, above, paint, apply, ink }) {
  const defaults = readSettings(editedAdjustment(null, { kind }, doc.mode, doc), doc.mode, doc)
  const start = layer ? readSettings(layer.adjustment, doc.mode, doc) : defaults
  const command = layer ? { op: 'editAdjustment', id: layer.id, kind } : { op: 'adjustment', above, kind }
  const source = toneSource(doc, command)
  const state = { ...start }
  let pick
  const ops = () => {
    check(hex.test(q('[name=hex]').value), '颜色应为六位十六进制值')
    const density = q('[data-for=density]')
    check(density.value !== '' && density.validity.valid, '浓度应为 1 到 100 的整数')
    const changes = Object.fromEntries(Object.entries(state).filter(([k, v]) => !layer || v !== start[k]))
    return layer && !Object.keys(changes).length ? [] : [{ ...command, settings: changes }]
  }
  const { box, q, preview } = propertyPanel({
    title: (layer ? '编辑' : '新建') + '照片滤镜',
    body: body(start, ink, doc.mode === 'Grayscale'),
    doc,
    paint,
    apply,
    ops,
  })
  box.classList.add('photoFilterPanel')
  q('.photoFoot').prepend(q('[name=live]').closest('label'))
  const preset = q('[name=preset]'),
    input = q('[name=hex]'),
    color = q('[name=color]'),
    density = q('[data-for=density]'),
    keep = q('[name=preserveLuminosity]')
  const hint = (text, invalid = false) => {
    const out = q('.photoHint')
    out.textContent = text
    out.classList.toggle('invalid', invalid)
  }
  function chooseTool(id) {
    pick = id
    box.classList.toggle('sampling', !!pick)
    for (const b of box.querySelectorAll('[data-ref]')) b.setAttribute('aria-pressed', b.dataset.ref === id)
    hint(id ? prompt[id] : '取色和中和偏色都使用调整前的画面')
  }
  function draw(active) {
    const id = matchPhotoPreset(state.color)
    preset.value = id ?? 'custom'
    for (const b of box.querySelectorAll('[data-photo]'))
      b.setAttribute('aria-pressed', b.dataset.photo === id)
    color.value = state.color
    if (active !== input) input.value = state.color.toUpperCase()
    input.removeAttribute('aria-invalid')
    q('[name=density]').value = Math.round(state.density * 100)
    if (active !== density) density.value = Math.round(state.density * 100)
    keep.checked = state.preserveLuminosity
    preview()
  }
  const change = panelChanges(box, state, draw)
  function use(c) {
    chooseTool()
    change({ color: c.toLowerCase() })
  }
  preset.onchange = () => {
    if (preset.value === 'custom') {
      preset.value = matchPhotoPreset(state.color) ?? 'custom'
      color.click()
      return
    }
    use(presetColor(preset.value))
  }
  for (const b of box.querySelectorAll('[data-photo]')) b.onclick = () => use(presetColor(b.dataset.photo))
  q('[data-ink]').onclick = () => use(ink.fg)
  color.oninput = () => {
    chooseTool()
    change({ color: color.value }, color)
  }
  input.oninput = () => {
    if (!hex.test(input.value)) {
      input.setAttribute('aria-invalid', 'true')
      return
    }
    chooseTool()
    change({ color: '#' + input.value.replace('#', '').toLowerCase() }, input)
  }
  input.onblur = () => {
    if (hex.test(input.value)) input.value = state.color.toUpperCase()
  }
  for (const el of [q('[name=density]'), density, keep])
    el.oninput = () => {
      const kv = readSetting(el)
      if (kv) change({ [kv[0]]: kv[1] }, el)
    }
  for (const b of box.querySelectorAll('[data-ref]'))
    b.onclick = () => chooseTool(pick === b.dataset.ref ? undefined : b.dataset.ref)
  q('[data-reset]').onclick = () => {
    chooseTool()
    change(defaults)
  }
  q('[data-original]').onclick = () => {
    chooseTool()
    change(start)
  }
  box.addEventListener('pointerdown', (e) => {
    if (!pick || e.target !== box || e.button !== 0) return
    const panel = box.getBoundingClientRect()
    if (
      e.clientX >= panel.left &&
      e.clientX < panel.right &&
      e.clientY >= panel.top &&
      e.clientY < panel.bottom
    )
      return
    const r = document.getElementById('picture').getBoundingClientRect()
    const x = Math.floor(((e.clientX - r.left) * doc.width) / r.width),
      y = Math.floor(((e.clientY - r.top) * doc.height) / r.height)
    if (x < 0 || y < 0 || x >= doc.width || y >= doc.height) return
    e.preventDefault()
    try {
      const { sample, settings } = samplePhoto(source, { method: pick, x, y, radius: e.shiftKey ? 2 : 0 })
      change(settings)
      const label = pick === 'sample' ? '取色' : '灰点'
      hint(
        label +
          ' ' +
          sample.toUpperCase() +
          ' · ' +
          (e.shiftKey ? '5 × 5 均值' : '单点') +
          ' · ' +
          x +
          ', ' +
          y,
      )
    } catch (error) {
      hint(error.message, true)
    }
  })
  chooseTool()
  draw()
}
