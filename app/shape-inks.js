import { shapeAxes, shapeValues, shapeColor, shapeHex, sameSpace } from '../core/shape-color.js'

const names = { c: '青', m: '品红', y: '黄', k: '黑', l: '明度', a: '绿到红', b: '蓝到黄' }
const symbols = { c: 'C', m: 'M', y: 'Y', k: 'K', l: 'L', a: 'a', b: 'b' }

// Keep a draft per paint. Changing tabs or a stroke width must never
// re-separate a swatch through the monitor preview.
export function shapeInks(doc, layer, defaults) {
  const axes = shapeAxes(doc)
  const cmyk = doc.mode === 'CMYK'
  const draft = { ...defaults }
  function html(key, preview, stop, role) {
    if (!axes) return ''
    const prior = stop || (key === 'color' ? layer?.vectorFill?.color : layer?.vectorStroke?.content?.color)
    const label = role || (stop ? '色标' : key === 'color' ? '填充' : '描边')
    const values = shapeValues(doc, prior || (draft[key] && shapeColor(doc, draft[key])) || preview)
    const convert = prior && !sameSpace(doc, prior)
    const fields = Object.entries(axes)
      .map(
        ([k, [min, max]]) =>
          `<label title="${names[k]} · ${min} 至 ${max}"><span>${symbols[k]}</span>
       <input data-ink-axis="${k}" type="number" min="${min}" max="${max}" step="0.01" required
         aria-label="${label} ${symbols[k]} ${names[k]}" value="${values[k]}"></label>`,
      )
      .join('')
    return `<div class="shapeInks" data-shape-ink="${key}">
      <div class="inkHeading"><b>${doc.mode}${cmyk ? ' %' : ''}</b><output></output>
        <button type="button" data-ink-preset title="${cmyk ? '仅用 100% 黑墨' : '保留明度，a 和 b 调为 0'}">${cmyk ? '单黑' : '中性灰'}</button></div>
      <div class="inkFields">${fields}</div>
      ${
        convert
          ? `<div class="inkHeading" data-ink-convert><small>原稿使用其他色彩模式，以上为换算值</small>
        <button type="button" title="将当前数值写入${label}颜色">${cmyk ? '固定分色' : '转为 Lab'}</button></div>`
          : ''
      }
    </div>`
  }
  function read(group) {
    return Object.fromEntries(
      Array.from(group.querySelectorAll('[data-ink-axis]'), (el) => [el.dataset.inkAxis, el.valueAsNumber]),
    )
  }
  function caption(group, values, hex) {
    const total = Object.values(values).reduce((sum, v) => sum + v, 0)
    group.querySelector('output').textContent = !hex
      ? '请检查数值'
      : cmyk
        ? '总墨量 ' + +total.toFixed(2) + '%'
        : hex.toUpperCase()
  }
  function connect(box, picker) {
    for (const group of box.querySelectorAll('[data-shape-ink]')) {
      const key = group.dataset.shapeInk
      const hex = picker || box.querySelector('[name="' + key + '"]')
      const fields = Array.from(group.querySelectorAll('[data-ink-axis]'))
      function set(values) {
        for (const el of fields) el.value = values[el.dataset.inkAxis]
      }
      caption(group, read(group), hex.value)
      const convert = group.querySelector('[data-ink-convert]')
      const commit = () => fields[0].dispatchEvent(new Event('input', { bubbles: true }))
      if (convert) convert.querySelector('button').onclick = commit
      group.querySelector('[data-ink-preset]').onclick = () => {
        set(cmyk ? { c: 0, m: 0, y: 0, k: 100 } : { l: read(group).l, a: 0, b: 0 })
        commit()
      }
      if (!picker)
        hex.oninput = () => {
          const values = shapeValues(doc, hex.value)
          draft[key] = hex.value
          set(values)
          caption(group, values, hex.value)
          if (convert) convert.hidden = true
        }
      group.oninput = () => {
        const values = read(group)
        draft[key] = values
        if (convert) convert.hidden = true
        if (fields.some((el) => !el.validity.valid)) {
          caption(group, values)
          return
        }
        hex.value = shapeHex(doc, shapeColor(doc, values))
        caption(group, values, hex.value)
      }
    }
  }
  return { html, connect, get: (key, fallback) => draft[key] ?? fallback }
}

// Refresh the fields only when changing stops. Recreating them during
// each preview would move the caret while typing a decimal value.
export function stopFields(doc, root, picker, update) {
  if (!shapeAxes(doc)) return
  const inks = shapeInks(doc)
  let selected, last
  root.onchange = (e) => e.stopPropagation()
  root.oninput = (e) => {
    e.stopPropagation()
    if (!selected || root.querySelector(':invalid')) return
    selected.nativeColor = inks.get('stop')
    selected.type = 'user'
    selected.color = picker.value
    last = selected.nativeColor
    update()
  }
  return (stop, swatch) => {
    if (!stop) {
      selected = null
      root.innerHTML = ''
      root.hidden = true
      return
    }
    const native = swatch.nativeColor
    const key = native || swatch.color
    if (selected === stop && last === key) return
    selected = stop
    last = key
    root.hidden = false
    const color = native ? shapeColor(doc, native) : swatch.color
    root.innerHTML = inks.html('stop', swatch.color, color)
    inks.connect(root, picker)
  }
}
