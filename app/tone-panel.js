import { panelKeys } from './adjust.js'
import { editedAdjustment, readSettings, adjustmentNames } from '../core/adjustment-edit.js'
import { chartFor, curveInput, mapFromPoints, fitMap } from '../core/curve-edit.js'
import { linearMap, linearPoints, levelKeys, levelDefaults } from '../core/curve-record.js'
import { automaticMethods, autoTone, midtoneGamma, toneSource } from '../core/auto-tone.js'
import { readTonePreset, writeTonePreset, tonePreset, presetInputs, toneLimit } from '../core/tone-preset.js'
import { sampleTone } from '../core/histogram.js'
import { check } from '../core/surface.js'
import { icon } from './icons.js'
import { escape, options } from './ui.js'
import { propertyPanel } from './styles-panel.js'
import { loadHistogram } from './histogram-panel.js'
import { curveBody, curveGraph } from './curve-graph.js'
import { levelsBody, levelsGraph } from './levels-graph.js'

const presets = {
  custom: ['自定义'],
  linear: ['默认值', linearPoints, levelDefaults],
  light: [
    '提亮中间调',
    [
      [0, 0],
      [128, 166],
      [255, 255],
    ],
    [0, 255, 0, 255, 1.38],
  ],
  contrast: [
    '增强对比度',
    [
      [0, 0],
      [64, 48],
      [192, 208],
      [255, 255],
    ],
    [18, 237, 0, 255, 1],
  ],
  soft: [
    '柔和对比度',
    [
      [0, 0],
      [64, 70],
      [192, 181],
      [255, 255],
    ],
    [0, 255, 10, 245, 1],
  ],
  shadows: [
    '提亮阴影',
    [
      [0, 9],
      [47, 76],
      [162, 169],
      [255, 255],
    ],
    [0, 255, 23, 255, 1.12],
  ],
  matte: [
    '哑光胶片',
    [
      [0, 24],
      [96, 86],
      [193, 204],
      [255, 243],
    ],
    [9, 248, 23, 243, 0.94],
  ],
  negative: [
    '负片',
    [
      [0, 255],
      [255, 0],
    ],
    [0, 255, 255, 0, 1],
  ],
}
const commandButton = (action, title, symbol, extra = '') =>
  `<button ${action} title="${title}" aria-label="${title}">${icon(symbol, 15)}${extra}</button>`
const dropper = (kind, label) =>
  commandButton('data-pick="' + kind + '"', '在画布上设置' + label, 'Pipette', '<span></span>')
const autoFields = `<div class="toneLine">
 <label>阴影 <input name="shadows" type="number" min=0 max=49.99 step=.01 value=.1>%</label>
 <label>高光 <input name="highlights" type="number" min=0 max=49.99 step=.01 value=.1>%</label></div>
 <div class="toneLine"><label>黑场 <input name="black" type="number" min=0 max=254 value=0></label>
 <label>中灰 <input name="gray" type="number" min=1 max=254 value=128></label>
 <label>白场 <input name="white" type="number" min=1 max=255 value=255></label></div>`
function body(curves, layer, labels, mode) {
  const choices = Object.fromEntries(Object.entries(presets).map(([k, v]) => [k, v[0]]))
  const type = curves ? 'ACV / AMP' : 'ALV'
  return `<div class="toneLine">
 <label for="tonePreset">预设</label>
 <select aria-label="${curves ? '曲线' : '色阶'}预设" id="tonePreset">${options(choices, layer ? 'custom' : 'linear')}</select>
 <input type="file" accept="${curves ? '.acv,.amp' : '.alv'}" hidden name="library">
 ${commandButton('data-load', '导入 ' + type, 'FolderOpen')}${commandButton('data-save', '保存预设 · ' + type, 'Save')}
 </div>
 <div class="channelTabs">${Object.entries(labels)
   .map(([key, value]) => `<button data-channel="${key}">${escape(value)}</button>`)
   .join('')}</div>
 ${curves ? curveBody : levelsBody}
 <div class="toneLine tonePick">
 ${commandButton('data-pick="target"', '在图像上拖动调节亮度', 'Hand')}
 ${dropper('dark', '黑场')}${dropper('neutral', '中性灰')}${dropper('bright', '白场')}
 <span class="grow"></span>
 <button data-auto disabled title="按当前通道自动设置黑场与白场">自动</button>
 ${commandButton('data-config', '自动校正选项', 'Settings2')}
 ${commandButton('data-reset', '复位所有通道', 'RotateCcw')}</div>
 <div class="autoSettings" hidden>${autoFields}
 <div class="toneMethods">${Object.entries(automaticMethods)
   .filter(([k]) => (k !== 'equalize' || curves) && (k !== 'color' || mode === 'RGB'))
   .map(([k, v]) => `<button data-method="${k}">${v}</button>`)
   .join('')}</div>
 <label><input type="checkbox" name="single">只应用于当前通道</label>
 </div>
 <div class="toneLine toneBottom"><label><input type="checkbox" name="clipping">显示剪切</label><span class="grow"></span>
 <button data-back title="撤销本次编辑 ⌘Z">撤销</button>
 <button data-next title="重做 ⇧⌘Z">重做</button></div>
 <div class="toneHint" aria-live="polite">正在统计输入像素…</div>`
}

function clipWarning() {
  const picture = document.getElementById('picture')
  const ctx = picture.getContext('2d')
  const h = Math.max(1, Math.floor(400000 / picture.width))
  for (let y = 0; y < picture.height; y += h) {
    const im = ctx.getImageData(0, y, picture.width, Math.min(h, picture.height - y)),
      p = im.data
    for (let i = 0; i < p.length; i += 4) {
      if (!p[i + 3]) continue
      const lo = Math.min(p[i], p[i + 1], p[i + 2]),
        hi = Math.max(p[i], p[i + 1], p[i + 2])
      if (lo === 0 || hi === 255) {
        p[i] = hi === 255 ? 255 : 45
        p[i + 1] = lo === 0 && hi === 255 ? 98 : hi === 255 ? 77 : 147
        p[i + 2] = lo === 0 ? 255 : 66
      } else {
        p[i] = p[i + 1] = p[i + 2] = 0.19 * (0.3 * p[i] + 0.59 * p[i + 1] + 0.11 * p[i + 2])
      }
    }
    ctx.putImageData(im, 0, y)
  }
}

export function tonePanel({ doc, layer, above, paint, apply, kind, download }) {
  const curves = kind === 'curves'
  const old = layer?.adjustment
  check(!layer || old?.type === kind, '请选择有效的' + adjustmentNames[kind] + '图层')
  const mode = doc.mode,
    labels = chartFor(mode),
    keys = Object.keys(labels)
  const template = old ? { op: 'editAdjustment', id: layer.id, kind } : { op: 'adjustment', above, kind }
  const source = toneSource(doc, template)
  let channel = keys[0],
    data,
    pick,
    drag = false,
    altClip = false,
    notice = false
  const initial = () => ({ rows: {}, pencil: !!old?.values, preset: old ? 'custom' : 'linear' })
  let state = initial()
  const history = [],
    future = []
  const prior = curves ? null : readSettings(editedAdjustment(old, { kind }, mode), mode)
  function row(k = channel) {
    if (state.rows[k]) return structuredClone(state.rows[k])
    return curves ? curveInput(old, mode, k, state.pencil) : levelKeys.map((key) => prior[k + '.' + key])
  }
  function operation() {
    if (!curves) {
      const settings = {}
      for (const [k, values] of Object.entries(state.rows))
        levelKeys.forEach((name, i) => {
          if (prior[k + '.' + name] !== values[i]) settings[k + '.' + name] = values[i]
        })
      return { ...template, settings }
    }
    return {
      ...template,
      curveMode: state.pencil ? 'pencil' : 'points',
      [state.pencil ? 'maps' : 'curves']: state.rows,
    }
  }
  function show(d) {
    paint(d)
    if (d && (altClip || q('[name=clipping]').checked)) clipWarning()
  }
  const { box, q, preview } = propertyPanel({
    title: (old ? '编辑' : '新建') + adjustmentNames[kind] + (old ? '' : '调整图层'),
    body: body(curves, layer, labels, mode),
    doc,
    paint: show,
    apply,
    ops: () =>
      old && !Object.keys(state.rows).length && state.pencil === !!old?.values ? [] : [operation()],
  })
  box.classList.add('tonePanel', curves ? 'curvesPanel' : 'levelsPanel')
  q('.actions').prepend(q('[name=live]').closest('label'))
  const abort = new AbortController()
  box.addEventListener('close', () => abort.abort(), { once: true })
  function note(text, bad = false) {
    notice = !!text
    q('.toneHint').textContent =
      text ||
      (q('[name=clipping]').checked
        ? '屏幕预览 · 蓝为暗部剪切，红为高光剪切，紫为两者。'
        : pick === 'target'
          ? '在画布上按住并上下拖动，调节取样处的亮度。'
          : pick
            ? '在画布取样。按住 Shift 取周围 5 × 5 像素均值。'
            : !data
              ? '正在统计原分辨率输入像素…'
              : !data.visible
                ? '当前输入为空。仍可编辑调整图层。'
                : !curves
                  ? '拖动三角标记，按住 Alt / Option 检查剪切。'
                  : state.pencil
                    ? '拖动手绘曲线，按 Shift 在两点之间画直线。'
                    : '单击加点，方向键微调。双击或 Delete 删除。')
    q('.toneHint').classList.toggle('issue', bad)
  }
  const protect = (fn) => async (e) => {
    try {
      await fn(e)
    } catch (error) {
      note(error.message, true)
    }
  }
  function updateButtons() {
    q('[data-back]').disabled = !history.length
    q('[data-next]').disabled = !future.length
  }
  function remember() {
    if (JSON.stringify(history.at(-1)) !== JSON.stringify(state)) history.push(structuredClone(state))
    if (history.length > 64) history.shift()
    future.length = 0
    updateButtons()
  }
  function clipping(v) {
    altClip = v
    preview()
  }
  function put(value) {
    state.rows[channel] = value
    state.preset = 'custom'
    draw()
  }
  const host = {
    q,
    row,
    keys,
    data: () => data,
    pencil: () => state.pencil,
    key: () => channel,
    remember,
    put,
    note,
    clipping,
  }
  const graph = curves ? curveGraph(host) : levelsGraph(host)
  function draw(reset = false) {
    if (reset) graph.reset()
    for (const el of box.querySelectorAll('[data-channel]'))
      el.setAttribute('aria-pressed', el.dataset.channel === channel)
    q('#tonePreset').value = state.preset
    graph.draw()
    updateButtons()
    note('')
    preview()
  }
  function changeMode(pencil) {
    if (!curves || pencil === state.pencil) return
    remember()
    let error = 0
    for (const k of keys) {
      const v = row(k)
      if (pencil) state.rows[k] = mapFromPoints(v)
      else {
        const fit = fitMap(v)
        error = Math.max(error, fit.max)
        state.rows[k] = fit.points
      }
    }
    state.pencil = pencil
    state.preset = 'custom'
    draw(true)
    if (!pencil) note('控制点拟合 · 可见通道最大误差 ' + error + ' / 255。可撤销。', error > 2)
  }
  function undo(from, to) {
    while (from.length) {
      const next = from.pop()
      if (JSON.stringify(state) === JSON.stringify(next)) continue
      to.push(state)
      state = next
      draw(true)
      return
    }
    updateButtons()
  }
  q('[data-back]').onclick = () => undo(history, future)
  q('[data-next]').onclick = () => undo(future, history)
  panelKeys(box, (e) => {
    if (!(e.metaKey || e.ctrlKey)) return
    if (e.code === 'KeyZ') {
      e.preventDefault()
      q(e.shiftKey ? '[data-next]' : '[data-back]').click()
    }
    if (e.code === 'Digit2' || /^Digit[3-6]$/.test(e.code)) {
      const i = Number(e.code.slice(-1)) - 2
      if (keys[i]) {
        e.preventDefault()
        q('[data-channel="' + keys[i] + '"]').click()
      }
    }
  })
  q('.channelTabs').onclick = (e) => {
    if (!e.target.dataset.channel) return
    channel = e.target.dataset.channel
    state.preset = 'custom'
    draw(true)
  }
  if (curves)
    for (const k of ['points', 'pencil'])
      q('[data-kind=' + k + ']').onclick = protect(() => changeMode(k === 'pencil'))
  q('#tonePreset').onchange = (e) => {
    const k = e.target.value
    if (k === 'custom') return
    remember()
    const points = structuredClone(presets[k][curves ? 1 : 2])
    state.preset = k
    state.rows[channel] = state.pencil ? mapFromPoints(points) : points
    draw(true)
  }
  q('[data-reset]').onclick = () => {
    remember()
    const blank = state.pencil ? linearMap() : curves ? linearPoints : levelDefaults
    state.rows = Object.fromEntries(keys.map((k) => [k, structuredClone(blank)]))
    state.preset = 'linear'
    draw(true)
  }
  q('[name=clipping]').onchange = () => {
    note('')
    preview()
  }
  function load(input, all) {
    check(input.kind === kind, '预设类型与当前调整不匹配')
    remember()
    const pencil = input.curveMode === 'pencil'
    const next = {}
    for (const k of keys) {
      if (curves) {
        const data = (pencil ? input.maps : input.curves)[k]
        if (data) next[k] = data
        else if (!all)
          next[k] = state.pencil === pencil ? row(k) : pencil ? mapFromPoints(row(k)) : fitMap(row(k)).points
        else next[k] = pencil ? linearMap() : linearPoints
      } else {
        next[k] = levelKeys.map(
          (key, i) => input.settings[k + '.' + key] ?? (all ? levelDefaults[i] : row(k)[i]),
        )
      }
    }
    state = { rows: next, pencil, preset: 'custom' }
    draw(true)
  }
  const file = q('[name=library]')
  q('[data-load]').onclick = () => file.click()
  file.onchange = protect(async () => {
    const f = file.files?.[0]
    file.value = ''
    if (!f) return
    check(f.size <= toneLimit, '预设超过 64 KiB')
    const preset = readTonePreset(new Uint8Array(await f.arrayBuffer()), f.name)
    if (!box.open) return
    load(presetInputs(preset, mode), true)
    note('已导入 ' + f.name + ' · ' + preset.rows.size + ' 条记录')
  })
  q('[data-save]').onclick = protect(async () => {
    const a = editedAdjustment(old, operation(), mode)
    const preset = tonePreset(a, mode)
    const bytes = writeTonePreset(preset)
    readTonePreset(bytes, preset.type)
    const name = 'PhotoSuper-' + (curves ? 'Curves' : 'Levels') + '.' + preset.type
    if (await download(name, bytes, 'application/octet-stream')) note('已导出 ' + name)
  })
  function auto(method, single) {
    check(data, '正在计算输入直方图')
    const values = {}
    for (const key of ['shadows', 'highlights', 'black', 'gray', 'white']) {
      const el = q('[name=' + key + ']')
      check(el.value && el.validity.valid, '自动校正参数超出范围')
      values[key] = +el.value
    }
    const correction = autoTone(data, kind, { ...values, method, channel: single ? channel : undefined })
    if (state.pencil && correction.curves) {
      correction.maps = Object.fromEntries(
        Object.entries(correction.curves).map(([k, v]) => [k, mapFromPoints(v)]),
      )
      correction.curveMode = 'pencil'
    }
    load(correction, !single)
    note('已预览' + automaticMethods[method] + ' · ' + (single ? labels[channel] : '所有通道'))
  }
  q('[data-auto]').onclick = protect(() => auto('contrast', true))
  q('[data-config]').onclick = () => {
    const panel = q('.autoSettings')
    panel.hidden = !panel.hidden
    q('[data-config]').setAttribute('aria-pressed', !panel.hidden)
    if (!panel.hidden) panel.scrollIntoView({ block: 'nearest' })
  }
  for (const b of box.querySelectorAll('[data-method]'))
    b.onclick = protect(() => auto(b.dataset.method, q('[name=single]').checked))
  function choosePick(next) {
    pick = pick === next ? null : next
    for (const b of box.querySelectorAll('[data-pick]'))
      b.setAttribute('aria-pressed', b.dataset.pick === pick)
    box.classList.toggle('sampling', !!pick)
    note('')
  }
  for (const el of box.querySelectorAll('[data-pick]')) el.onclick = () => choosePick(el.dataset.pick)
  function sample(values) {
    if (pick === 'target') {
      graph.sample(values[channel], drag.y)
      return
    }
    const keysToSet = channel === 'rgb' ? keys.slice(1) : [channel]
    for (const key of keysToSet) {
      const v = values[key],
        r = row(key)
      if (!curves) {
        if (pick === 'dark') r[0] = Math.min(v, r[1] - 1)
        else if (pick === 'bright') r[1] = Math.max(v, r[0] + 1)
        else r[4] = midtoneGamma(v, r[0], r[1])
        state.rows[key] = r
      } else {
        if (state.pencil) {
          // Compose with the existing hand-drawn table, without fitting
          // it to a limited number of spline points.
          const pivot = r[v]
          check(pick !== 'neutral' || (pivot > 0 && pivot < 255), '请避开完全黑白的区域来设置中性灰')
          const transform = (x) =>
            pick === 'dark'
              ? (255 * (x - pivot)) / Math.max(1, 255 - pivot)
              : pick === 'bright'
                ? (255 * x) / Math.max(1, pivot)
                : x < pivot
                  ? (128 * x) / pivot
                  : 128 + (127 * (x - pivot)) / (255 - pivot)
          state.rows[key] = r.map((x) => Math.min(255, Math.max(0, Math.round(transform(x)))))
          continue
        }
        const anchors = r
        if (pick === 'dark') anchors[0] = [Math.min(v, anchors[1][0] - 1), 0]
        else if (pick === 'bright') anchors[anchors.length - 1] = [Math.max(v, anchors.at(-2)[0] + 1), 255]
        else {
          const pos = anchors.findIndex((p) => p[0] === v)
          if (pos !== -1) anchors[pos] = [v, 128]
          else {
            check(anchors.length < 19, '已有 19 个控制点，先删除一个点')
            anchors.push([v, 128])
            anchors.sort((a, b) => a[0] - b[0])
          }
        }
        state.rows[key] = anchors
      }
    }
    state.preset = 'custom'
    draw(true)
  }
  box.addEventListener('pointerdown', (e) => {
    if (e.target !== box || e.button !== 0 || !pick) return
    const r = document.getElementById('picture').getBoundingClientRect()
    const x = Math.floor(((e.clientX - r.left) * doc.width) / r.width)
    const y = Math.floor(((e.clientY - r.top) * doc.height) / r.height)
    if (x < 0 || x >= doc.width || y < 0 || y >= doc.height) return
    try {
      const v = sampleTone(source, x, y, e.shiftKey ? 2 : 0)
      const previous = structuredClone(state)
      remember()
      drag = { id: e.pointerId, y: e.clientY }
      try {
        sample(v)
      } catch (err) {
        state = previous
        drag = false
        draw(true)
        throw err
      }
      if (pick === 'target') box.setPointerCapture(e.pointerId)
      else drag = false
      note('X ' + x + '  Y ' + y + '　' + keys.map((k) => labels[k] + ' ' + v[k]).join('  '))
      e.preventDefault()
    } catch (error) {
      note(error.message, true)
    }
  })
  box.addEventListener('pointermove', (e) => {
    if (e.target === box && drag && drag.id === e.pointerId && box.hasPointerCapture(e.pointerId))
      graph.pull(e.clientY)
  })
  box.addEventListener('lostpointercapture', (e) => {
    if (e.target === box) drag = false
  })
  draw()
  loadHistogram(source, {}, abort.signal)
    .then((info) => {
      if (!box.open) return
      data = info
      graph.draw()
      q('[data-auto]').disabled = false
      if (!notice) note('')
    })
    .catch((error) => {
      if (box.open) note(error.message, true)
    })
}
