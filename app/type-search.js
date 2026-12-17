import { applyOperation, flatten, snapshot } from '../core/document.js'
import { check } from '../core/surface.js'
import { typeChanges, fontRanges } from '../core/type-search.js'
import { fontFamilies } from '../core/text-style.js'
import { floating, live, textConfirm } from './adjust.js'
import { installedFaces, matchLocalFonts } from './local-fonts.js'
import { escape, options } from './ui.js'

export function typeSearch({ doc, paint, apply, font = false, selection = [], findFont }) {
  const layers = flatten(doc.layers).filter((l) => l.text)
  check(layers.length, '此文档还没有文字图层')
  const fonts = new Set(layers.flatMap((l) => fontRanges(l.text).map((r) => r.font)))
  const title = font ? '替换字体' : '查找与替换文字'
  const selected = layers.filter((l) => selection.includes(l.id))
  const find = font
    ? `<select name="find">${options(Object.fromEntries([...fonts].map((f) => [f, f])))}</select>`
    : '<input type="search" autofocus name="find" maxlength="4096" placeholder="在所有文字图层中查找">'
  const skip = new Set()
  let matches = [],
    frame
  const current = () => ({
    op: font ? 'replaceFont' : 'replaceText',
    find: q('[name=find]').value,
    replacement: q('[name=replacement]').value,
    ...(!font ? { matchCase: q('[name=matchCase]').checked, wholeWord: q('[name=wholeWord]').checked } : {}),
    ...(q('[name=scope]')?.checked ? { ids: selected.map((l) => l.id) } : {}),
  })
  const active = () => matches.filter((row) => !row.blocked && !skip.has(row.layer.id))
  const operation = () => {
    const ids = active().map((r) => r.layer.id)
    check(ids.length, '请选择可替换的文字图层')
    return { ...current(), ids }
  }
  const { box, q } = floating(
    title,
    `<label class="field"><span>${font ? '当前字体' : '查找'}</span>${find}</label>
  <label class="field"><span>替换为</span><input name="replacement" type="text" list="replacementList" maxlength="4096" ${font ? 'placeholder="PostScript 名称" autofocus' : ''}></label>
  <datalist id="replacementList"></datalist>
  ${font ? '' : '<div class="row"><label><input type="checkbox" name="matchCase">区分大小写</label><label><input type="checkbox" name="wholeWord">全字匹配</label></div>'}
  <div class="row">${selected.length ? '<label><input name="scope" type="checkbox">仅所选图层</label>' : ''}${live}</div>
  <div class="row"><b class="resultCount"></b><button data-choose>全部勾选</button></div>
  <div class="typeMatches"></div><div class="note">勾选图层后统一应用，保留各层独立样式。可一步撤销。锁定和替换后为空的图层会单独标出。</div>`,
    () => {
      update(false)
      apply(operation(), title)
    },
    () => {
      cancelAnimationFrame(frame)
      paint()
    },
  )
  box.classList.add('textSearch')
  q('[data-commit]').textContent = '应用替换'
  if (font) {
    if (fonts.has(findFont)) q('[name=find]').value = findFont
    const list = ({ catalog = new Map(), families = [] } = {}) =>
      (q('datalist').innerHTML = [
        ...new Set([...fonts, ...Object.keys(fontFamilies), ...(catalog.size ? catalog.keys() : families)]),
      ]
        .map((n) => `<option value="${escape(n)}">${escape(catalog.get(n)?.display || '')}</option>`)
        .join(''))
    list()
    installedFaces()
      .then((data) => {
        if (box.open) list(data)
      })
      .catch(() => {})
  }
  const status = (s = '') => {
    q('.warn').hidden = !s
    q('.warn').textContent = s
  }
  const result = q('.typeMatches')
  function update(show = true) {
    cancelAnimationFrame(frame)
    const data = current()
    matches = []
    try {
      status()
      if (data.find && (!font || data.replacement)) matches = typeChanges(layers, data).reverse()
      const chosen = active()
      const count = chosen.reduce((n, v) => n + v.count, 0)
      q('.resultCount').textContent = matches.length
        ? count + ' 处 · ' + chosen.length + ' / ' + matches.length + ' 层'
        : !data.find
          ? '输入文字开始查找'
          : font && !data.replacement
            ? '请输入目标字体'
            : '未找到匹配项'
      q('[data-commit]').disabled = !count
      q('[data-choose]').textContent = count ? '取消勾选' : '全部勾选'
      q('[data-choose]').disabled = !matches.some((m) => !m.blocked)
      if (!show) return
      const top = result.scrollTop
      result.innerHTML = matches
        .map(
          ({ layer, count, blocked, sample }) =>
            `<label title="${escape(sample.slice(0, 600))}"><input type="checkbox" data-layer="${layer.id}" ${blocked ? 'disabled' : skip.has(layer.id) ? '' : 'checked'}><span><strong>${escape(layer.name)} · #${layer.id}</strong><small>${escape(blocked || sample.slice(0, 120))}</small></span><b>${count}</b></label>`,
        )
        .join('')
      result.scrollTop = top
      if (count && q('[name=live]').checked) {
        const tmp = snapshot(doc)
        applyOperation(tmp, operation())
        paint(tmp)
      } else paint()
    } catch (e) {
      q('[data-commit]').disabled = true
      result.replaceChildren()
      q('.resultCount').textContent = '请检查输入'
      status(e.message)
      paint()
      if (!show) throw e
    }
  }
  function schedule() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => update())
  }
  box.oninput = (e) => {
    if (font && e.target.name === 'replacement' && e.target.value) {
      const name = e.target.value
      matchLocalFonts([name])
        .then(() => {
          if (box.open && current().replacement === name) schedule()
        })
        .catch(() => {})
    }
    if (e.target.hasAttribute('data-layer')) {
      const id = +e.target.dataset.layer
      if (e.target.checked) skip.delete(id)
      else skip.add(id)
    } else if (e.target.name === 'find') skip.clear()
    schedule()
  }
  q('[data-choose]').onclick = () => {
    if (active().length) matches.forEach((r) => skip.add(r.layer.id))
    else skip.clear()
    update()
  }
  textConfirm(box, () => q('[data-commit]').click())
  update()
}
