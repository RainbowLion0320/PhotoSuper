import { escape, options, showDialog, onDialogClose } from './ui.js'
import { photoTitle } from '../core/combine.js'
import { validateResponse, responseNames } from '../core/hdr-response.js'
import { check } from '../core/surface.js'
import { combineMarkup, combinationOptions, mergeMix, updateCombine } from './combine-fields.js'
import { photoFile, preparePhoto } from './photo-input.js'
import { combineView } from './combine-view.js'
import { pointEditor } from './align-points.js'
import { makeCombination } from './background-save.js'
import { projectionNames } from './align-panel.js'

const evText = (x) => (x > 0 ? '+' : '') + x.toFixed(2)
function thumb(c, source) {
  const ctx = c.getContext('2d')
  const r = Math.min(c.width / source.width, c.height / source.height)
  const w = r * source.width,
    h = r * source.height
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, (c.width - w) / 2, (c.height - h) / 2, w, h)
}
function detail(ready) {
  const s = ready.session,
    h = s.hdr,
    a = s.alignment,
    info = []
  if (a)
    info.push(
      projectionNames[a.projection] + ' · ' + a.count + ' 对匹配点 · 中位偏差 ' + a.median.toFixed(2) + ' px',
    )
  if (h) {
    const response = h.response === 'estimated' ? '已估计曲线' : responseNames[h.response]
    info.push('参考 ' + h.reference + ' · ' + response + ' · ' + h.span.toFixed(2) + ' 档曝光差')
    info.push(
      '峰值 ' +
        h.peak.toPrecision(4) +
        ' · 超白 ' +
        h.above.toLocaleString() +
        ' px' +
        (ready.ghost ? ' · 去重影 ' + h.changed.toLocaleString() + ' px' : ''),
    )
  }
  if (s.filled != null) info.push('边缘填充 ' + s.filled.toLocaleString() + ' px')
  if (s.stack)
    info.push(
      '有效样本 ' +
        s.stack.observations.toLocaleString() +
        ' 张 · ' +
        s.stack.count.toLocaleString() +
        ' 个像素',
    )
  if (s.stack?.clipped?.some((v) => v))
    info.push('剪切 ' + s.stack.clipped.reduce((a, b) => a + b, 0).toLocaleString() + ' 个通道值')
  if (s.blending) info.push('重叠面积 ' + s.blending.shared.toLocaleString() + ' px')
  return info.join('　')
}
export function combinePanel(method, host) {
  let form,
    root,
    view,
    pairs,
    selected,
    ready,
    controller,
    timer,
    curves,
    readingCurve,
    loading = false,
    closed = false,
    drag
  let serial = 0,
    activePoints = false
  const rows = []
  const lifetime = new AbortController()
  const $ = (s) => form.querySelector(s)
  const tool = (k) => $('[data-combine="' + k + '"]'),
    field = (k) => $('[name="' + k + '"]')
  const error = (e) => {
    $('#formerror').textContent = e?.message || ''
  }
  function report(main, more = '') {
    $('[data-photo-status]').textContent = main
    $('[data-mix-detail]').textContent = more
  }
  function showPoints(on) {
    if (on === activePoints) return
    activePoints = on
    $('.photoView').hidden = on
    $('[data-view]').disabled = on
    tool('points').textContent = on ? '返回合并预览' : '手动对应点…'
    const a = ready?.session.alignment
    const match = a
      ? { pairs: a.pairs.map((pair) => ({ ...pair, a: rows[pair.a - 1].uid, b: rows[pair.b - 1].uid })) }
      : undefined
    pairs.show(on, match)
    if (!on) refresh()
  }
  const controls = () => {
    const position = (id) => rows.findIndex((row) => row.uid === id) + 1
    return pairs.values().map((p) => ({ ...p, id: position(p.id), reference: position(p.reference) }))
  }
  function markExposure(h) {
    rows.forEach((row, i) => {
      const el = $('[data-row="' + row.uid + '"] .mixEV small')
      if (!el) return
      el.textContent = h
        ? { manual: '输入', estimated: '估计', exif: 'EXIF' }[h.source[i]] + ' ' + evText(h.ev[i])
        : row.metadata != null && field('exif').checked
          ? 'EXIF ' + evText(row.metadata)
          : '自动估计'
    })
  }
  function pick(row, original = true) {
    selected = row
    const i = rows.indexOf(row)
    for (const item of root.querySelectorAll('[data-row]'))
      item.classList.toggle('chosen', +item.dataset.row === row?.uid)
    tool('up').disabled = i <= 0
    tool('down').disabled = i < 0 || i >= rows.length - 1
    tool('clear').disabled = tool('remove').disabled = i < 0
    view.show(ready, row, original)
  }
  function list(reference) {
    const target = $('.mixList'),
      scroll = target.scrollTop
    const labels = { auto: '自动' }
    target.innerHTML = rows
      .map((row, i) => {
        const { name, doc, uid } = row
        labels[i + 1] = i + 1 + ' · ' + name
        return `<div data-row="${uid}" draggable="true"><button type="button" class="mixName" title="${escape(name)}"><canvas width="92" height="68"></canvas><span>${i + 1}　${escape(name)}<small>${doc.width} × ${doc.height} · ${doc.depth} 位</small></span></button>
    <div class="mixEV" data-when="hdr"><small></small><input type="number" aria-label="照片 ${i + 1} 曝光档数" value="${row.ev ?? ''}" placeholder="EV" min="-64" max="64" step="any"></div></div>`
      })
      .join('')
    const index = rows.indexOf(reference)
    field('reference').innerHTML = options(labels, index < 0 ? 'auto' : String(index + 1))
    for (const [i, node] of [...target.children].entries()) {
      const row = rows[i]
      thumb(node.querySelector('canvas'), row.screen)
      node.querySelector('button').onclick = () => pick(row)
      const value = node.querySelector('input')
      value.oninput = () => {
        row.ev = value.value === '' ? undefined : value.valueAsNumber
        refresh()
      }
      node.ondragstart = (e) => {
        drag = row
        e.dataTransfer.setData('text/plain', String(row.uid))
      }
      node.ondragend = () => (drag = null)
      node.ondrop = (e) => {
        if (!drag) return
        e.stopPropagation()
        e.preventDefault()
        move(drag, i)
        drag = null
      }
    }
    target.scrollTop = scroll
    pairs.set(rows.map((r) => ({ id: r.uid, name: r.name, canvas: r.screen })))
    pick(selected && rows.includes(selected) ? selected : rows[0], false)
    refresh()
  }
  const ref = () => rows[+field('reference').value - 1]
  function move(row, i) {
    const anchor = ref()
    rows.splice(rows.indexOf(row), 1)
    rows.splice(i, 0, row)
    selected = row
    list(anchor)
    $('[data-row="' + row.uid + '"]').scrollIntoView({ block: 'nearest' })
  }
  function stop() {
    clearTimeout(timer)
    delete root.dataset.review
    controller?.abort()
    controller = null
    root.setAttribute('aria-busy', 'false')
    ready = null
    $('.primary').disabled = tool('useEV').disabled = tool('saveCurve').disabled = true
  }
  function settings() {
    return combinationOptions(root, controls(), curves)
  }
  async function run(signal, o) {
    try {
      report('正在准备源文件…')
      const items = []
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i]
        if (row.raw && row.rawKey !== (o.method === 'hdr') + '/' + !!o.smart) {
          report('重新显影 ' + (i + 1) + ' / ' + rows.length)
          const fresh = await photoFile(row.raw, o, signal)
          if (signal.aborted) return
          Object.assign(row, preparePhoto(fresh))
          thumb($('[data-row="' + row.uid + '"] canvas'), row.screen)
        }
        const { name, doc, bytes, camera } = row
        items.push({
          name,
          doc,
          camera,
          bytes: o.smart ? bytes : undefined,
          sensor: !!row.raw,
          ev: o.method === 'hdr' ? row.ev : undefined,
        })
      }
      report('正在合并 ' + items.length + ' 张照片…', '切换参数或关闭窗口可取消。')
      const result = await makeCombination(items, signal, o)
      if (signal.aborted || closed) return
      const { width, height, layers, depth } = result.doc
      const hdr = result.session.hdr
      ready = { ...result, key: JSON.stringify(o) }
      view.show(ready, selected)
      markExposure(hdr)
      tool('useEV').disabled = tool('saveCurve').disabled = !hdr
      report(`${width} × ${height}　·　RGB / ${depth}　·　${layers.length} 个图层`, detail(result))
      root.dataset.review = result.worker ? 'worker' : 'main'
      $('.primary').disabled = false
    } catch (e) {
      if (!signal.aborted && !closed) {
        ready = null
        report('预览未完成')
        error(e)
      }
    } finally {
      if (!signal.aborted) root.setAttribute('aria-busy', 'false')
    }
  }
  function refresh() {
    if (closed) return
    stop()
    error()
    try {
      updateCombine(root, rows.length)
      markExposure()
      if (activePoints && (!field('align').checked || rows.length < 2)) return showPoints(false)
      if (activePoints) {
        report('对应点编辑', '完成后点“返回合并预览”。')
        return
      }
      view.show(null, selected)
      if (loading || readingCurve || rows.length < 2) {
        if (loading || readingCurve) root.setAttribute('aria-busy', 'true')
        report(readingCurve ? '正在读取响应曲线…' : loading ? '正在读取…' : '至少添加两张照片')
        return
      }
      if (!form.checkValidity()) {
        report('请检查数值范围')
        return
      }
      const o = settings()
      const task = (controller = new AbortController())
      root.setAttribute('aria-busy', 'true')
      report('等待更新…')
      timer = setTimeout(() => run(task.signal, o), 230)
    } catch (e) {
      report('请检查设置')
      error(e)
    }
  }
  async function add(items, files = false) {
    if (!items.length || loading) return
    const anchor = ref()
    stop()
    error()
    loading = true
    tool('tab').disabled = tool('open').disabled = tool('files').disabled = true
    try {
      const more = []
      const opts = { method: field('method').value, smart: field('smart').checked }
      const seen = new Set(rows.map((r) => r.tab))
      let pixels = rows.reduce((n, r) => n + r.doc.width * r.doc.height, 0)
      for (const [i, item] of items.entries()) {
        if (!files && seen.has(item)) continue
        check(rows.length + more.length < 64, '一次最多合并 64 张')
        report('读取 ' + (i + 1) + ' / ' + items.length, item.name)
        if (!files) host.validate(item)
        const src = files
          ? await photoFile(item, opts, lifetime.signal)
          : { name: item.name, tab: item, doc: item.doc }
        if (closed) return
        pixels += src.doc.width * src.doc.height
        check(pixels <= 220_000_000, '源文件共超过 2.2 亿像素，请减小照片尺寸或分批合成')
        more.push({ ...preparePhoto(src), uid: ++serial })
      }
      if (!more.length) throw Error('这些文档已经在列表中')
      rows.push(...more)
      selected = more[0]
      loading = false
      list(anchor)
    } catch (e) {
      loading = false
      if (closed) return
      refresh()
      error(e)
    } finally {
      tool('tab').disabled = tool('open').disabled = tool('files').disabled = false
    }
  }
  async function loadCurve(file) {
    if (!file) return
    // File.text() is asynchronous. Invalidate the previous preview immediately
    // and let only the last request change the current response.
    const request = (readingCurve = {})
    refresh()
    try {
      check(file.size <= 128 * 1024, '响应曲线文件过大')
      const data = JSON.parse(await file.text())
      if (closed || request !== readingCurve) return
      curves = validateResponse(data.curves ?? data)
      readingCurve = null
      field('response').value = 'curve'
      $('[data-curve-name]').hidden = false
      $('[data-curve-name]').textContent = file.name
      refresh()
    } catch (e) {
      if (closed || request !== readingCurve) return
      readingCurve = null
      refresh()
      error(e)
    }
  }
  function setup(el) {
    form = el
    root = $('.combinePanel')
    view = combineView(root)
    pairs = pointEditor($('.photoPairs'), { mode: 'RGB', depth: 8 }, refresh)
    tool('points').onclick = () => {
      if (activePoints && pairs.active()) return error(Error('请完成这一对点，或点“撤销点”'))
      showPoints(!activePoints)
      if (activePoints) refresh()
    }
    tool('actual').onclick = () => (activePoints ? pairs.actual() : view.view.scale(1))
    tool('fit').onclick = () => (activePoints ? pairs.fit() : view.view.focus())
    tool('files').onclick = () => $('[data-source-input]').click()
    $('[data-source-input]').onchange = (e) => {
      add([...e.target.files], true)
      e.target.value = ''
    }
    tool('open').onclick = () => add(host.tabs)
    tool('tab').onclick = () => add([host.tab])
    tool('up').onclick = () => move(selected, rows.indexOf(selected) - 1)
    tool('down').onclick = () => move(selected, rows.indexOf(selected) + 1)
    tool('clear').onclick = () => {
      rows.length = 0
      list()
    }
    tool('remove').onclick = () => {
      const anchor = ref(),
        i = rows.indexOf(selected)
      rows.splice(i, 1)
      selected = rows[i] || rows.at(-1)
      list(anchor)
    }
    tool('useEV').onclick = () => {
      const h = ready.session.hdr
      rows.forEach((r, i) => (r.ev = Number(h.ev[i].toFixed(6))))
      list(ref())
    }
    tool('resetEV').onclick = () => {
      rows.forEach((r) => (r.ev = undefined))
      list(ref())
    }
    tool('loadCurve').onclick = () => $('[data-curve-input]').click()
    $('[data-curve-input]').onchange = (e) => {
      loadCurve(e.target.files[0])
      e.target.value = ''
    }
    tool('saveCurve').onclick = async () => {
      try {
        const bytes = new TextEncoder().encode(
          JSON.stringify({ version: 1, curves: ready.session.hdr.curves }),
        )
        await host.download('PhotoSuper-response.json', bytes, 'application/json')
      } catch (e) {
        error(e)
      }
    }
    root.ondragover = (e) => {
      e.preventDefault()
      e.stopPropagation()
    }
    root.ondrop = (e) => {
      e.preventDefault()
      e.stopPropagation()
      add([...e.dataTransfer.files], true)
    }
    $('.photoSettings').oninput = (e) => {
      if (e.target.type === 'file') return
      if (['method', 'response'].includes(e.target.name)) readingCurve = null
      if (e.target.name === 'method') {
        const m = e.target.value
        field('align').checked = mergeMix(m)
        field('depth').value = m === 'hdr' ? '32' : 'auto'
        field('extent').value = m === 'panorama' ? 'bounds' : 'keep'
        field('seamless').checked = m === 'panorama'
        field('feather').value = m === 'panorama' ? 12 : m === 'focus' ? 1.4 : 6
        field('strength').value = m === 'focus' ? 5 : 1
      }
      if (e.target.name === 'response') $('[data-curve-name]').hidden = !curves || e.target.value !== 'curve'
      refresh()
    }
    onDialogClose(form, () => {
      closed = true
      stop()
      lifetime.abort()
      pairs.close()
      view.close()
    })
    list()
  }
  showDialog(
    '合并照片',
    combineMarkup(method),
    '创建文档',
    () => {
      check(ready && !loading && !readingCurve && ready.key === JSON.stringify(settings()), '请等待合并预览')
      for (const row of rows)
        if (row.tab) {
          host.validate(row.tab)
          check(row.doc === row.tab.doc, '源文档已修改，请重新添加')
        }
      const title = photoTitle(ready.session.method)
      host.newTab(ready.doc, title + (ready.doc.psb ? '.psb' : '.psd'), ready.id, title, true)
    },
    setup,
  )
}
