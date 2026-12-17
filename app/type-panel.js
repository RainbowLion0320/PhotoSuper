import { framePoints } from '../core/type-path.js'
import { typeOverset } from '../core/type-layout.js'
import { fitChoices, frameWarning } from './type-frame.js'
import { applyOperation, snapshot, locate } from '../core/document.js'
import { check } from '../core/surface.js'
import {
  aliases,
  alignments,
  fontFamilies,
  offsetMap,
  textModel,
  typeOptions,
  warpStyles,
} from '../core/text-style.js'
import { floating, live, textConfirm } from './adjust.js'
import { defaultTextFont, installedFaces, matchLocalFonts } from './local-fonts.js'
import { escape, options } from './ui.js'

const labels = (keys, names) => Object.fromEntries(keys.map((k, i) => [k, names[i]]))
const aligns = labels(alignments, [
  '左对齐',
  '右对齐',
  '居中',
  '两端对齐 · 末行左',
  '两端对齐 · 末行右',
  '两端对齐 · 末行中',
  '全部两端对齐',
])
const antialias = labels(aliases, ['无', '锐利', '犀利', '浑厚', '平滑', '系统', '系统 LCD'])
const warps = labels(warpStyles, [
  '无',
  '扇形',
  '下弧',
  '上弧',
  '弧形',
  '凸出',
  '下壳',
  '上壳',
  '旗帜',
  '波浪',
  '鱼形',
  '上升',
  '鱼眼',
  '膨胀',
  '挤压',
  '扭转',
])
const encode = (key, val) =>
  ['hScale', 'vScale', 'autoLeading'].includes(key) ? Math.round(val * 10000) / 100 : val
const decode = (key, val) => (['hScale', 'vScale', 'autoLeading'].includes(key) ? val / 100 : val)
const sets = { character: '字符', paragraph: '段落', transform: '变形与路径' }
const input = (key, label, min, max, step = 'any') =>
  `<label>${label}<input name="${key}" type="number" step="${step}" min="${min}" max="${max}"></label>`
const select = (key, label, list) => `<label>${label}<select name="${key}">${options(list)}</select></label>`
const toggle = (key, label, title = label) =>
  `<button title="${title}" aria-label="${title}" data-key="${key}" aria-pressed="false">${label}</button>`
const range = (key, label) =>
  `<label>${label}<input name="${key}" type="range" min="-100" max="100"><output></output></label>`
const body = `<textarea aria-label="文字内容" rows="3" name="text" spellcheck="false" autofocus maxlength="65535"></textarea>
<div class="row"><output class="typeRange"></output><button data-select>全选</button>${live}</div>
<div class="channelTabs">${Object.entries(sets)
  .map(([key, label]) => `<button data-tab="${key}">${label}</button>`)
  .join('')}</div>
<div data-set="character">
  <label class="wide">字体 <input type="text" name="font" list="localFonts" maxlength="127" autocomplete="off" spellcheck="false" aria-label="字体"></label>
  <datalist id="localFonts"></datalist>
  <div class="typeGrid">
  ${input('size', '字号 px', 0.1, 4096)}${input('leading', '行距', 0, 4096)}
  ${select('kernMode', '字偶距', { metrics: '度量', optical: '光学', manual: '手动' })}${input('kerning', '手动值', -1000, 10000)}
  ${input('tracking', '字距', -1000, 10000)}
  ${input('hScale', '水平 %', 1, 2000)}${input('vScale', '垂直 %', 1, 2000)}
  ${input('baseline', '基线', -4096, 4096)}
  <label>颜色<input aria-label="文字颜色" type="color" name="color"></label>
  ${select('caps', '大小写', { 0: '原样', 1: '小型大写', 2: '全大写' })}
  ${select('script', '位置', { 0: '正常', 1: '上标', 2: '下标' })}
  ${input('strokeWidth', '描边 px', 0, 512)}<label>描边色<input type="color" name="strokeColor"></label>
  </div>
  <div class="typeSwitch">${toggle('bold', '<b>B</b>', '仿粗体')}${toggle('italic', '<i>I</i>', '仿斜体')}${toggle('underline', '<u>U</u>', '下划线')}${toggle('strike', '<s>S</s>', '删除线')}${toggle('fill', '填色')}${toggle('ligatures', '连字')}${toggle('noBreak', '不换行')}</div>
  <div class="note"><output class="typePair"></output> 光学模式按 Photoshop 属性保存，本机使用字体度量近似预览。行距为 0 时自动计算。</div>
</div>
<div data-set="paragraph">
  <div class="wide">${select('align', '对齐', aligns)}</div>
  <div class="typeGrid">
  ${input('startIndent', '左缩进', -16384, 16384)}${input('endIndent', '右缩进', -16384, 16384)}
  ${input('firstLineIndent', '首行', -16384, 16384)}${input('autoLeading', '行距 %', 10, 1000)}
  ${input('spaceBefore', '段前', 0, 16384)}${input('spaceAfter', '段后', 0, 16384)}
  </div>
  <div class="typeSwitch">${toggle('hyphenate', '自动断字')}${toggle('everyLine', '整段排版', '整段排版，关闭后按单行排版')}${toggle('hanging', '标点悬挂', '西文标点悬挂')}</div>
  <hr>
  <div class="wide" data-layer>${select('shape', '文字类型', { point: '点文字', box: '段落文字框', path: '沿路径排列' })}</div>
  <div class="typeGrid" data-layer data-box>${input('boxWidth', '框宽', 1, 16384)}${input('boxHeight', '框高', 1, 16384)}</div>
  <div class="wide" data-layer data-fit>${select('fitBox','文字框适配', fitChoices)}<output class="frameResult"></output></div>
  <div class="note">缩进与间距以像素为单位。段落设置影响选区所在的整段。文字框和方向应用于整层。</div>
</div>
<div data-set="transform" data-layer>
  <div class="typeGrid">
    ${input('x', 'X', -100000, 100000)}${input('y', 'Y', -100000, 100000)}
    ${select('orientation', '方向', { horizontal: '横排', vertical: '直排' })}
    ${select('antiAlias', '消除锯齿', antialias)}
  </div>
  <div class="wide">${select('warp', '变形样式', warps)}</div>
  <div class="typeSliders">${range('bend', '弯曲')}${range('perspective', '水平扭曲')}${range('perspectiveOther', '垂直扭曲')}</div>
  <div class="row"><label><input type="checkbox" name="pathEnabled">路径文字</label><button data-reverse>反向</button><button data-reset>重设弧线</button></div>
  <canvas width="680" height="264" aria-label="拖动路径锚点或控制柄"></canvas>
  <div class="note">拖动端点和控制柄可修改文字路径。变形、字体替换和排版效果以目标电脑打开结果为准。</div>
</div>
<div class="note typeInfo"></div>`

function updateSpans(previous, text, spans) {
  const refs = offsetMap(previous, text)
  const next = []
  for (const span of spans) {
    let start = 0,
      end = text.length
    while (start < end && refs[start] < span.start) start++
    while (end > start && refs[end - 1] >= span.end) end--
    if (start < end) next.push({ ...span, start, end })
  }
  return next
}
function displayPath(path) {
  const points = framePoints(path)
  if (!points) return null
  const [start, end] = path.data.textRange || []
  const range = start >= 0 && end > start && end <= points.length / 8 ? { start, end } : {}
  return { points, reverse: !!path.data.pathData?.reversed, ...range }
}

function pathControl(c, changed) {
  const g = c.getContext('2d'),
    w = c.width / 2,
    h = c.height / 2
  g.scale(2, 2)
  let path, scale, tx, ty, selection, peers
  function fit(p) {
    path = p
    if (!p) return
    const x = p.points.filter((_, i) => i % 2 === 0),
      y = p.points.filter((_, i) => i % 2)
    const l = Math.min(...x),
      r = Math.max(...x),
      t = Math.min(...y),
      b = Math.max(...y)
    scale = Math.min((w - 32) / Math.max(r - l, 1), (h - 28) / Math.max(b - t, 1))
    tx = (w - (r + l) * scale) / 2
    ty = (h - (b + t) * scale) / 2
    draw()
  }
  const coords = () => path.points.map((v, i) => v * scale + (i % 2 ? ty : tx))
  function draw() {
    const a = coords()
    g.clearRect(0, 0, w, h)
    g.lineWidth = 1
    g.strokeStyle = '#34383d'
    g.beginPath()
    for (let i = 10; i < w; i += 20) {
      g.moveTo(i, 0)
      g.lineTo(i, h)
    }
    for (let i = 6; i < h; i += 20) {
      g.moveTo(0, i)
      g.lineTo(w, i)
    }
    g.stroke()
    g.strokeStyle = '#808998'
    g.beginPath()
    for (let i = 0; i < a.length; i += 4) {
      g.moveTo(a[i], a[i + 1])
      g.lineTo(a[i + 2], a[i + 3])
    }
    g.stroke()
    g.strokeStyle = '#95efd6'
    g.lineWidth = 2
    g.beginPath()
    for (let i = 0; i < a.length; i += 8) {
      g.moveTo(a[i], a[i + 1])
      g.bezierCurveTo(...a.slice(i + 2, i + 8))
    }
    g.stroke()
    for (let i = 0; i < a.length; i += 2) {
      const handle = i % 8 === 2 || i % 8 === 4
      g.fillStyle = i === selection ? '#ffdc97' : handle ? '#c0c8d2' : '#95efd6'
      g.beginPath()
      if (handle) g.arc(a[i], a[i + 1], 3.5, 0, 2 * Math.PI)
      else g.rect(a[i] - 4, a[i + 1] - 4, 8, 8)
      g.fill()
    }
  }
  const point = (e) => {
    const r = c.getBoundingClientRect()
    return [((e.clientX - r.left) * w) / r.width, ((e.clientY - r.top) * h) / r.height]
  }
  c.onpointerdown = (e) => {
    const [x, y] = point(e),
      a = coords()
    let best = 11
    selection = undefined
    for (let i = 0; i < a.length; i += 2) {
      const d = Math.hypot(x - a[i], y - a[i + 1])
      if (d < best) {
        best = d
        selection = i
      }
    }
    if (selection === undefined) return
    peers = [selection]
    if ([0, 6].includes(selection % 8))
      for (let i = 0; i < a.length; i += 2)
        if (
          i !== selection &&
          [0, 6].includes(i % 8) &&
          Math.hypot(a[i] - a[selection], a[i + 1] - a[selection + 1]) < 0.01
        )
          peers.push(i)
    c.setPointerCapture(e.pointerId)
    draw()
  }
  c.onpointermove = (e) => {
    if (!c.hasPointerCapture(e.pointerId) || selection === undefined) return
    const [x, y] = point(e)
    for (const i of peers) {
      path.points[i] = Math.round(((x - tx) / scale) * 100) / 100
      path.points[i + 1] = Math.round(((y - ty) / scale) * 100) / 100
    }
    draw()
    changed()
  }
  c.onlostpointercapture = () => {
    selection = undefined
    fit(path)
  }
  return fit
}

export function openTypePanel({
  doc,
  layer,
  x,
  y,
  ink,
  size,
  paint,
  apply,
  initial = {},
  section = 'character',
}) {
  check(!layer || layer.type === 'text', '请选择文字图层')
  check(
    doc.compatibility.editable && (!doc.txtCache || doc.textDocument) && !layer?.textProtected,
    '此稿含无法安全改写的文字记录，已保护原有内容',
  )
  check(!layer?.locked, '文字图层已锁定')
  const source = layer?.text
  const changes = layer
    ? { op: 'editText', id: layer.id, ...initial }
    : { op: 'text', text: '新文字', x, y, font: defaultTextFont(), size, color: ink, ...initial }
  let str = changes.text ?? source.text,
    spans = [],
    frame,
    range = [0, str.length],
    installed
  const op = () => (spans.length ? { ...changes, spans } : changes)
  const { box, q } = floating(
    layer ? '文字属性' : '新建文字图层',
    body,
    () => {
      if (!layer || Object.keys(changes).length > 2 || spans.length)
        apply(op(), layer ? '编辑文字' : '添加文字')
    },
    () => {
      cancelAnimationFrame(frame)
      paint()
    },
  )
  box.classList.add('typePanel')
  const area = q('textarea'),
    info = q('.typeInfo'),
    warn = q('.warn'),
    canvas = q('canvas')
  const all = (selector) => Array.from(box.querySelectorAll(selector))
  const named = (k) => q('[name="' + k + '"]')
  const fields = all('[data-set] [name]:not([type=checkbox]),[data-key]')
  const status = (s) => {
    warn.textContent = s
    warn.hidden = !s
  }
  const boxBounds = source?.boxBounds
  let width =
    initial.boxWidth ?? (boxBounds ? Math.max(1, boxBounds[2] - boxBounds[0]) : Math.round(doc.width * 0.62))
  let height =
    initial.boxHeight ??
    (boxBounds ? Math.max(1, boxBounds[3] - boxBounds[1]) : Math.round(doc.height * 0.32))
  const original = textModel(source, changes)
  const defaults = typeOptions(original)
  let kind = defaults.shape
  const defaultPath = () => {
    const w = Math.max(40, Math.min(doc.width * 0.88, Math.max(width, defaults.size * 5))),
      h = w * 0.18
    return { points: [0, 0, w / 3, -h, (2 * w) / 3, -h, w, 0], reverse: false }
  }
  let path = displayPath(original.textPath) || defaultPath()
  const fit = pathControl(canvas, () => {
    changes.path = path
    schedule()
  })
  function switchTab(tab) {
    for (const a of all('[data-tab]')) a.setAttribute('aria-pressed', String(a.dataset.tab === tab))
    for (const a of all('[data-set]')) a.hidden = a.dataset.set !== tab
  }
  for (const b of all('[data-tab]')) b.onclick = () => switchTab(b.dataset.tab)
  function frameOptions() {
    const enabled = kind === 'box' && (changes.orientation ?? defaults.orientation) === 'horizontal'
      && (changes.warp ?? defaults.warp) === 'none'
    q('[data-fit]').hidden = !enabled
    if (!enabled || !changes.fitBox) delete changes.fitBox
    named('fitBox').value = changes.fitBox || ''
    if (named('boxHeight').disabled && changes.fitBox !== 'height') named('boxHeight').value = height
    named('boxHeight').disabled = changes.fitBox === 'height'
  }
  function shapeControls() {
    q('[data-box]').hidden = kind !== 'box'
    frameOptions()
    named('shape').value = kind
    named('pathEnabled').checked = kind === 'path'
    canvas.hidden = kind !== 'path'
    q('[data-reverse]').disabled = kind !== 'path'
    q('[data-reverse]').setAttribute('aria-pressed', String(path.reverse))
    if (kind === 'path') fit(path)
  }
  function shape(kindNext) {
    kind = kindNext
    for (const key of ['shape', 'boxWidth', 'boxHeight', 'path']) delete changes[key]
    if (kind === 'path') changes.path = path
    else if (kind === 'box') Object.assign(changes, { shape: kind, boxWidth: width, boxHeight: height })
    else changes.shape = kind
    shapeControls()
    schedule()
  }
  named('pathEnabled').onchange = (e) =>
    shape(e.target.checked ? 'path' : defaults.shape === 'box' ? 'box' : 'point')
  q('[data-reverse]').onclick = () => {
    path.reverse = !path.reverse
    shape('path')
  }
  q('[data-reset]').onclick = () => {
    path = defaultPath()
    shape('path')
  }
  const altKey = /Mac|iPhone|iPad/.test(navigator.platform) ? 'Option' : 'Alt'
  const segmenter = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
  function pairAtCaret() {
    const [pos, end] = range
    if (pos !== end || pos < 1 || pos >= str.length || str[pos - 1] === '\n' || str[pos] === '\n') return
    const segments = segmenter?.segment(str)
    const right = segments?.containing?.(pos)
    if (right && right.index !== pos) return
    const a = segments?.containing?.(pos - 1)?.segment ?? Array.from(str.slice(0, pos)).at(-1)
    const b = right?.segment ?? String.fromCodePoint(str.codePointAt(pos))
    return { end: pos + b.length, glyphs: a + '│' + b }
  }
  function rangeInfo() {
    const [a, b] = range
    const partial = b > a && (a || b !== str.length)
    q('.typeRange').textContent = partial
      ? '已选 ' + Array.from(str.slice(a, b)).length + ' 个字符'
      : '整层 · ' + Array.from(str).length + ' 个字符'
    const pair = pairAtCaret()
    q('.typePair').value = pair
      ? '字偶距 ' + pair.glyphs.replace(/ /g, '␣') + '，' + altKey + ' + ← / → 微调。'
      : '选文字后用 ' + altKey + ' + ← / → 调字距，光标在两字之间时只调这对。'
    return partial
  }
  function selection(force = false) {
    const next = [area.selectionStart, area.selectionEnd]
    if (!force && range[0] === next[0] && range[1] === next[1]) return
    range = next
    rangeInfo()
    if (!str) return
    try {
      const t = textModel(source, op())
      const values = {
        ...typeOptions(t, range[0]),
        x: t.transform[4],
        y: t.transform[5],
        boxWidth: width,
        boxHeight: changes.fitBox === 'height' ? +named('boxHeight').value || height : height,
        fitBox: changes.fitBox || '',
        shape: kind,
      }
      for (const el of fields) {
        const k = el.dataset.key || el.name
        if (el.dataset.key) el.setAttribute('aria-pressed', String(values[k]))
        else if (el !== document.activeElement) {
          const v = encode(k, values[k])
          el.value = typeof v === 'number' ? +v.toFixed(4) : v
          if (el.type === 'range') el.nextElementSibling.value = v + '%'
        }
      }
      fontWarning(values.font)
    } catch (e) {
      status(e.message)
    }
  }
  function fontWarning(font) {
    const missing = installed && !installed.has(font)
    const field = named('font')
    field.classList.toggle('fontSubstitute', !!missing)
    q('.typeInfo').textContent = missing
      ? '本机未匹配到 ' + font + ' 的字形，预览可能替代，PSD 仍保留字体名。'
      : installed
        ? '使用本机字体 · 可输入 PostScript 名称'
        : '预览使用本机可用字体，缺失字体可能替换。'
  }
  function fonts({ catalog = new Map(), families = [] } = {}) {
    const list = catalog.size ? [...catalog.keys()] : families
    const names = new Set([defaults.font, ...Object.keys(fontFamilies), ...list])
    q('#localFonts').innerHTML = Array.from(
      names,
      (n) =>
        `<option value="${escape(n)}">${escape(catalog.get(n)?.display || fontFamilies[n] || n)}</option>`,
    ).join('')
    if (list.length) installed = new Set(list)
    loadFont(named('font').value)
  }
  let fontRequest = 0
  function loadFont(name) {
    const request = ++fontRequest
    fontWarning(name)
    if (name)
      matchLocalFonts([name])
        .then((matches) => {
          if (!box.open || request !== fontRequest || named('font').value !== name) return
          if (matches.get(name)?.status === 'exact') installed?.add(name)
          else installed?.delete(name)
          fontWarning(name)
          schedule()
        })
        .catch(() => {})
  }
  function preview() {
    if (!box.open) return
    try {
      status('')
      const result = q('.frameResult')
      result.value = ''
      if (!named('live').checked) return paint()
      let item = layer
      if (layer && Object.keys(changes).length === 2 && !spans.length) paint()
      else {
        const temp = snapshot(doc)
        item = locate(temp, applyOperation(temp, op())).l
        paint(temp)
      }
      if (typeOverset(item)) status('有文字溢出，扩大文本框、延长路径或缩小字号可显示剩余内容。')
      else status(frameWarning(item.text, doc))
      if (changes.fitBox === 'height') {
        const b = item.text.boxBounds
        named('boxHeight').value = +(b[3] - b[1]).toFixed(4)
        result.value = '已适配'
      } else if (changes.fitBox === 'shrink') {
        result.value = '首字 ' + +typeOptions(item.text).size.toFixed(2) + ' px'
      }
    } catch (e) {
      status(e.message)
    }
  }
  function schedule() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(preview)
  }
  function change(el) {
    const key = el.dataset.key || el.name
    if (key === 'shape') {
      shape(el.value)
      if (kind === 'path') switchTab('transform')
      return
    }
    const numeric = ['number', 'range'].includes(el.type) || ['caps', 'script'].includes(key)
    const value = el.dataset.key
      ? el.getAttribute('aria-pressed') !== 'true'
      : numeric
        ? decode(key, +el.value)
        : el.value
    if (el.dataset.key) el.setAttribute('aria-pressed', String(value))
    if (el.type === 'range') el.nextElementSibling.value = value + '%'
    if (key === 'font') loadFont(value)
    if (key === 'boxWidth') width = value
    if (key === 'boxHeight') height = value
    const kern = key === 'kerning' || key === 'kernMode'
    const patch = { [key]: value }
    if (key === 'kerning') named('kernMode').value = patch.kernMode = 'manual'
    if (key === 'kernMode' && value !== 'manual') named('kerning').value = patch.kerning = 0
    const caret = kern && pairAtCaret()
    if (!el.closest('[data-layer]') && (rangeInfo() || caret)) {
      const start = range[0]
      const end = caret ? caret.end : range[1]
      const last = spans.at(-1)
      if (last?.start === start && last?.end === end) Object.assign(last, patch)
      else spans.push({ start, end, ...patch })
    } else {
      Object.assign(changes, patch)
      for (const s of spans) for (const part of Object.keys(patch)) delete s[part]
      spans = spans.filter((s) => Object.keys(s).length > 2)
    }
    if (['fitBox', 'warp', 'orientation'].includes(key)) frameOptions()
    if (key === 'warp' && value !== 'none' && !+named('bend').value) {
      named('bend').value = changes.bend = 25
      named('bend').nextElementSibling.value = '25%'
    }
    schedule()
  }
  for (const el of fields) {
    if (el.dataset.key) el.onclick = () => change(el)
    else el.oninput = () => change(el)
  }
  area.value = str
  area.onselect = area.onkeyup = area.onpointerup = () => selection()
  area.oninput = () => {
    spans = updateSpans(str, area.value, spans)
    str = area.value
    if (str === source?.text) delete changes.text
    else changes.text = str
    selection(true)
    schedule()
  }
  q('[data-select]').onclick = () => {
    area.focus()
    area.select()
    selection(true)
  }
  named('live').onchange = schedule
  const composing = textConfirm(box, () => q('[data-commit]').click())
  area.onkeydown = (e) => {
    if (e.isComposing || composing() || e.keyCode === 229 || e.shiftKey || !e.altKey) return
    const direction = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    if (!direction || !str) return
    selection()
    const pair = pairAtCaret()
    if (!pair && range[0] === range[1]) return
    e.preventDefault()
    const field = named(pair ? 'kerning' : 'tracking')
    const step = e.ctrlKey || e.metaKey ? 100 : 20
    field.value = Math.max(-1000, Math.min(10000, (+field.value || 0) + step * direction))
    change(field)
  }
  switchTab(section)
  shapeControls()
  area.focus()
  area.select()
  selection(true)
  fonts()
  installedFaces()
    .then((data) => {
      if (box.open) fonts(data)
    })
    .catch(() => {})
  schedule()
}
