import { applyOperation, flatten, snapshot } from '../core/document.js'
import { styleInfo } from '../core/style-edit.js'
import { effectNames } from '../core/styles.js'
import { check } from '../core/surface.js'
import { stylesFromLayers, readASL, writeASL, subsetStyles, maxASL } from '../core/style-library.js'
import { sampleStyle } from '../core/style-preview.js'
import { builtinStyles, localStyles, updateShelf } from './style-shelf.js'
import { floating } from './adjust.js'
import { escape, field, showDialog, toast } from './ui.js'
import { icon } from './icons.js'

let imported,
  source = 'builtins'
const fmt = (n, s) => (n ? String(n) + ' ' + s : '')
export function libraryPanel({ doc, layer, ids = [layer.id], paint, apply, download }) {
  const sets = { builtins: builtinStyles(), mine: { entries: [], patterns: [] }, imported }
  const { box, q } = floating(
    '样式库',
    `
   <div class="fxShelfBar">
     <select name="library" aria-label="来源"><option value="builtins">PhotoSuper 预设</option><option value="mine">我的样式</option><option value="document">当前文档</option><option value="imported" hidden>导入的样式</option></select>
     <input name="query" type="search" placeholder="搜索样式和效果" aria-label="搜索样式和效果">
     <button class="outlined" data-open-asl>${icon('FolderOpen', 15)} 导入 ASL…</button>
     <input name="asl" type="file" accept=".asl" hidden>
   </div>
   <div class="fxLibraryGrid"></div>
   <div class="fxShelfInfo"><b></b><span></span></div>
   <div class="fxShelfActions"><button data-save-current class="outlined">${icon('Plus', 14)} 保存当前图层样式…</button><button data-save-pick>收藏预设</button><button data-remove hidden>删除预设</button><span></span>
   <button data-save-asl>导出所选</button><button data-all-asl>导出整库</button></div>
   <div class="fxShelfBottom"><label><input type="checkbox" name="blendOptions" checked>应用混合选项</label>
   <label><input type="checkbox" name="live" checked>实时预览</label><small></small></div>
 `,
    () => {
      check(index >= 0, '请先选择预设')
      apply(operation(), '应用图层样式')
    },
    () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      paint()
    },
  )
  box.classList.add('fxLibrary')
  const grid = q('.fxLibraryGrid'),
    selector = q('[name=library]')
  let lib,
    index = -1,
    frame,
    observer,
    generation = 0
  function fail(e) {
    q('.warn').hidden = !e
    q('.warn').textContent = e?.message || ''
  }
  function action(cb) {
    return async (e) => {
      try {
        fail()
        await cb(e)
      } catch (err) {
        fail(err)
      }
    }
  }
  const operation = () => ({
    op: 'layerStyle',
    action: 'apply',
    ids,
    library: subsetStyles(lib, [index]),
    blending: q('[name=blendOptions]').checked,
  })
  function paintSelected() {
    if (index < 0 || !q('[name=live]').checked) return paint()
    const copy = snapshot(doc)
    applyOperation(copy, operation())
    paint(copy)
  }
  function activate(i) {
    const e = lib.entries[i]
    index = i
    q('[data-commit]').disabled = index < 0 || !!e?.error
    q('[data-save-asl]').disabled = q('[data-save-pick]').disabled = index < 0
    q('[data-remove]').disabled = index < 0
    grid.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false')
    grid.querySelector('[data-preset="' + i + '"]')?.setAttribute('aria-pressed', 'true')
    q('.fxShelfInfo b').textContent = e?.name || ''
    const effects = styleInfo(e ?? {})?.map((s) => effectNames[s.kind])
    q('.fxShelfInfo span').textContent = e
      ? effects?.join(' · ') || '清除效果'
      : '单击在当前图层预览，双击应用'
    fail()
    try {
      if (e?.error) throw Error(e.error)
      paintSelected()
    } catch (err) {
      paint()
      fail(err)
    }
  }
  function render() {
    const g = ++generation
    cancelAnimationFrame(frame)
    observer?.disconnect()
    const term = q('[name=query]').value.toLowerCase().trim()
    const all = lib.entries
      .map((e, i) => ({ e, i }))
      .filter(
        ({ e }) =>
          !term ||
          [e.name, ...(styleInfo(e) || []).map((s) => effectNames[s.kind])]
            .join(' ')
            .toLowerCase()
            .includes(term),
      )
    grid.innerHTML =
      all
        .map(
          ({ e, i }) =>
            `<button data-preset="${i}" aria-pressed="false" title="${escape(e.error || e.name)}"><canvas width="180" height="132"></canvas><span>${escape(e.name)}</span></button>`,
        )
        .join('') || '<div class="fxNoStyles">暂无匹配的样式</div>'
    grid.scrollTop = 0
    q('.fxShelfBottom small').textContent = [
      fmt(all.length, '个预设'),
      fmt(lib.patterns.length, '幅图案'),
      fmt(ids.length, '个目标图层'),
    ]
      .filter(Boolean)
      .join(' · ')
    q('[data-remove]').hidden = source !== 'mine'
    q('[data-save-pick]').hidden = source === 'mine'
    q('[data-all-asl]').disabled = !lib.entries.length && !lib.patterns.length
    q('[data-save-current]').disabled = !layer.effects
    activate(index >= 0 && all.some((t) => t.i === index) ? index : -1)
    let pending = []
    function process() {
      frame = 0
      if (!box.open || g !== generation) return
      const el = pending.shift()
      if (!el) return
      try {
        const { canvas } = sampleStyle(lib, +el.dataset.preset, q('[name=blendOptions]').checked)
        el.querySelector('canvas').getContext('2d').drawImage(canvas, 0, 0)
      } catch (e) {
        el.title = e.message
        el.classList.add('invalid')
      }
      if (pending.length) frame = requestAnimationFrame(process)
    }
    observer = new IntersectionObserver(
      (changes) => {
        if (!box.open || g !== generation) return
        for (const { target, isIntersecting } of changes) {
          if (isIntersecting) {
            observer.unobserve(target)
            pending.push(target)
          }
        }
        if (!frame && pending.length) frame = requestAnimationFrame(process)
      },
      { root: grid, rootMargin: '70px' },
    )
    frame = 0
    for (const el of grid.querySelectorAll('button')) observer.observe(el)
  }
  function change(key, focus = -1) {
    if (key === 'document')
      sets.document = stylesFromLayers(
        doc,
        flatten(doc.layers)
          .reverse()
          .filter((l) => l.effects),
      )
    lib = sets[key] || sets.builtins
    source = sets[key] ? key : 'builtins'
    selector.value = source
    index = focus
    q('[name=query]').value = ''
    render()
    if (lib.warnings?.length) fail(Error(lib.warnings[0]))
    grid.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
  }
  async function update(item, remove) {
    const result = await updateShelf(item, remove)
    sets.mine = result.library
    if (!box.open) return
    change('mine', item ? sets.mine.entries.length - 1 : -1)
    if (!result.persistent) fail(Error('本机存储不可用，预设仅在这次运行中保留。可导出 ASL。'))
  }
  function store(item) {
    showDialog(
      '新建样式',
      field('名称', 'name', item.entries[0].name, 'text', 'autofocus maxlength="255"') +
        `<label><input type="checkbox" name="options" checked>包含混合选项</label>`,
      '保存到我的样式',
      async (data) => {
        const name = data.name.trim()
        check(name, '请填写样式名称')
        const e = { ...item.entries[0], rename: name }
        if (!data.options) {
          delete e.blend
          delete e.raw
        }
        await update({ ...item, entries: [e] })
      },
    )
  }
  async function save(selection) {
    const item = selection ? subsetStyles(lib, [index]) : lib
    const name = (selection ? item.entries[0].name : 'PhotoSuper 样式')
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
      .slice(0, 96)
    const bytes = writeASL(item)
    check(readASL(bytes).entries.length === item.entries.length, '预设数量回读不符')
    if (await download(name + '.asl', bytes, 'application/octet-stream')) toast('已导出 ASL 样式库')
  }
  selector.onchange = action(() => change(selector.value))
  q('[name=query]').oninput = action(render)
  q('[data-open-asl]').onclick = () => q('[name=asl]').click()
  q('[name=asl]').onchange = action(async (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    check(file.size <= maxASL, '样式库超出 64 MiB')
    const input = readASL(new Uint8Array(await file.arrayBuffer()))
    if (!box.open) return
    imported = sets.imported = input
    q('option[value=imported]').hidden = false
    q('option[value=imported]').textContent = file.name
    change('imported')
  })
  q('[name=live]').onchange = action(paintSelected)
  q('[name=blendOptions]').onchange = action(render)
  grid.onclick = action((e) => {
    const b = e.target.closest('button')
    if (b) activate(+b.dataset.preset)
  })
  grid.ondblclick = (e) => {
    if (e.target.closest('button') && index >= 0) q('[data-commit]').click()
  }
  q('[data-save-current]').onclick = action(() => store(stylesFromLayers(doc, [layer])))
  q('[data-save-pick]').onclick = action(() => {
    check(!lib.entries[index].error, '无法收藏未识别的样式')
    store(subsetStyles(lib, [index]))
  })
  q('[data-remove]').onclick = action(() =>
    showDialog('删除预设', '<p>从我的样式中移除“' + escape(lib.entries[index].name) + '”</p>', '删除', () =>
      update(null, index),
    ),
  )
  q('[data-save-asl]').onclick = action(() => save(true))
  q('[data-all-asl]').onclick = action(() => save(false))
  q('option[value=imported]').hidden = !imported
  q('[data-commit]').textContent = '应用'
  change(source === 'document' ? 'builtins' : source)
  localStyles().then((value) => {
    sets.mine = value
    if (box.open && source === 'mine') change(source)
  })
}
