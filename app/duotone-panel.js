import { choose, field, options } from './ui.js'
import { check } from '../core/surface.js'
import {
  defaultInks,
  inkIdentity,
  inkSteps,
  inkTransfer,
  makeDuotone,
  readADO,
  overprintMasks,
  describeDuotone,
} from '../core/duotone.js'

const masks = (n) =>
  Object.fromEntries(
    overprintMasks(n).map((v, i) => [
      i,
      Array.from({ length: n }, (_, j) => (v & (1 << j) ? j + 1 : null))
        .filter(Boolean)
        .join(' + '),
    ]),
  )
const labels = { 1: '单色调', 2: '双色调', 3: '三色调', 4: '四色调' }
const entries = inkSteps.map((v, i) => [i, v + ' %'])
export function duotoneControls() {
  return `<fieldset data-duotone disabled hidden class="modeFields duoOptions">
  <div class="proofLoad"><button type="button" data-load-ado>载入 ADO…</button><button type="button" data-save-ado>存储 ADO…</button><input type="file" hidden data-ado accept=".ado"></div>
  ${choose('类型', 'inkCount', labels, '2')}
  <div class="inkTabs" role="group" aria-label="选择油墨"></div>
  <label class="duoInkEdit"><input name="inkColor" type="color" aria-label="油墨颜色"><input name="inkName" type="text" aria-label="油墨名称" placeholder="油墨名称" maxlength="63" required></label>
  <div class="inkChart"><canvas data-ink-chart width="608" height="286" aria-label="油墨曲线，按输入值选择下方数值可精确调整"></canvas></div>
  <div class="modeGrid">${choose('输入', 'inkInput', Object.fromEntries(entries), '6')}${field('输出 %', 'inkOutput', 50, 'number', 'step="0.1" min="0" max="100"')}</div>
  <div class="proofLoad"><button type="button" data-ink-clear>移除点</button><button type="button" data-ink-linear>线性</button><button type="button" data-ink-reset>还原</button></div>
  <div class="modeChecks" data-overprint>
   ${choose('叠印', 'overprint', masks(2), '0')}<label><input type="checkbox" name="manual">自定</label><input type="color" name="inkOverlay" aria-label="叠印色">
  </div>
  <div class="note" data-ink-note></div>
 </fieldset>`
}
const copy = (ink) => ({ ...ink, curve: [...ink.curve] })
export function duotoneSettings(d, el, schedule, download) {
  const f = el.elements,
    q = (s) => el.querySelector(s),
    panel = q('[data-duotone]')
  const file = q('[data-ado]'),
    error = q('#formerror'),
    chart = q('[data-ink-chart]'),
    g = chart.getContext('2d')
  let bank,
    base,
    list,
    overlays,
    index = 0
  const active = () => list[index],
    n = () => Number(f.inkCount.value),
    k = () => Number(f.inkInput.value)
  function init(duo) {
    const initial = describeDuotone(duo)
    bank = duo
    f.inkCount.value = String(initial?.inks.length ?? 2)
    base = defaultInks.map((v, i) => initial?.inks[i] ?? v)
    list = base.map(copy)
    overlays = [...(initial?.overprints ?? [])]
    index = 0
    tabs()
  }
  function updateTabs() {
    const nodes = q('.inkTabs').children
    for (let i = 0; i < n(); i++) {
      const b = nodes[i]
      b.title = list[i].name
      b.setAttribute('aria-pressed', String(i === index))
      b.style.setProperty('--ink', list[i].color || 'transparent')
    }
    q('[data-ink-note]').textContent = list.slice(0, n()).some((x) => !x.color)
      ? '专色缺少替代值，请选择对应油墨并指定颜色。'
      : '横轴为原图墨量，纵轴为该版输出。拖动曲线或输入百分比。'
  }
  function tabs() {
    index = Math.min(index, n() - 1)
    q('.inkTabs').replaceChildren(
      ...list.slice(0, n()).map((ink, i) => {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = '油墨 ' + (i + 1)
        button.dataset.ink = i
        button.onclick = () => {
          index = i
          focusInk()
        }
        return button
      }),
    )
    q('[data-overprint]').hidden = n() === 1
    f.overprint.innerHTML = options(masks(n()), '0')
    overlay()
    focusInk()
  }
  function overlay() {
    const value = overlays[Number(f.overprint.value)]
    f.manual.checked = !!value
    f.inkOverlay.disabled = !value
    f.inkOverlay.value = value || '#24130e'
  }
  function focusInk() {
    f.inkName.value = active().name
    f.inkColor.value = active().color || '#000000'
    updateTabs()
    curve()
  }
  function curve(refresh = true) {
    const w = chart.width,
      h = chart.height
    const X = (v) => 12 + v * (w - 24),
      Y = (v) => h - 12 - v * (h - 24)
    const { curve } = active(),
      fn = inkTransfer(curve)
    const selected = k(),
      v = inkSteps[selected] / 100
    if (refresh) f.inkOutput.value = curve[selected] ?? Math.round(fn(v) * 1000) / 10
    q('[data-ink-clear]').disabled = curve[selected] == null || selected === 0 || selected === 12
    g.fillStyle = '#202225'
    g.fillRect(0, 0, w, h)
    g.lineWidth = 1.3
    g.strokeStyle = '#484b50'
    g.beginPath()
    for (let x = 0; x <= 1.01; x += 0.1) {
      g.moveTo(X(x), Y(0))
      g.lineTo(X(x), Y(1))
      g.moveTo(X(0), Y(x))
      g.lineTo(X(1), Y(x))
    }
    g.moveTo(X(0), Y(0))
    g.lineTo(X(1), Y(1))
    g.stroke()
    g.strokeStyle = '#8e979e'
    g.beginPath()
    g.moveTo(X(v), Y(0))
    g.lineTo(X(v), Y(1))
    g.stroke()
    g.strokeStyle = '#cbd7df'
    g.lineWidth = 3.4
    g.beginPath()
    for (let i = 0; i <= 400; i++) g.lineTo(X(i / 400), Y(fn(i / 400)))
    g.stroke()
    for (let j = 0; j < curve.length; j++) {
      if (curve[j] == null && j !== selected) continue
      const t = inkSteps[j] / 100
      g.fillStyle = j === selected ? '#59dfc2' : '#f7f8f9'
      g.beginPath()
      g.arc(X(t), Y(fn(t)), j === selected ? 8 : 6, 0, 2 * Math.PI)
      g.fill()
    }
  }
  function argument() {
    const op = {
      inks: list.slice(0, n()).map(copy),
      overprints: overprintMasks(n()).map((v, i) => overlays[i] ?? null),
    }
    if (bank && bank !== d.duotone) op.inkData = bank.raw
    return op
  }
  function pointer(e) {
    const rect = chart.getBoundingClientRect()
    const x = ((((e.clientX - rect.left) / rect.width) * chart.width - 12) / (chart.width - 24)) * 100
    const y = 1 - (((e.clientY - rect.top) / rect.height) * chart.height - 12) / (chart.height - 24)
    if (e.type === 'pointerdown') {
      chart.setPointerCapture(e.pointerId)
      f.inkInput.value = String(
        inkSteps.reduce((j, t, i) => (Math.abs(t - x) < Math.abs(inkSteps[j] - x) ? i : j), 0),
      )
    }
    if (!chart.hasPointerCapture(e.pointerId)) return
    active().curve[k()] = Math.round(1000 * Math.max(0, Math.min(1, y))) / 10
    curve()
    schedule()
  }
  chart.onpointerdown = chart.onpointermove = pointer
  function change(fn) {
    fn()
    curve()
    schedule(0)
  }
  q('[data-ink-reset]').onclick = () => change(() => (active().curve = [...base[index].curve]))
  q('[data-ink-linear]').onclick = () => change(() => (active().curve = [...inkIdentity]))
  q('[data-ink-clear]').onclick = () => change(() => (active().curve[k()] = null))
  panel.oninput = (e) => {
    e.stopPropagation()
    const t = e.target
    if (t === file) return
    if (t === f.inkCount) tabs()
    if (t === f.inkName) {
      active().name = t.value
      updateTabs()
    }
    if (t === f.inkColor) {
      active().color = t.value
      updateTabs()
    }
    if (t === f.inkInput) return curve()
    if (t === f.inkOutput && t.validity.valid) {
      active().curve[k()] = t.valueAsNumber
      curve(false)
    }
    if (t === f.overprint) return overlay()
    if (t === f.manual || t === f.inkOverlay) {
      overlays[Number(f.overprint.value)] = f.manual.checked ? f.inkOverlay.value : null
      f.inkOverlay.disabled = !f.manual.checked
    }
    schedule()
  }
  q('[data-load-ado]').onclick = () => file.click()
  file.onchange = async () => {
    const item = file.files[0]
    file.value = ''
    if (!item) return
    try {
      check(item.size === 524, '请载入版本 1 的 ADO 文件')
      const record = readADO(new Uint8Array(await item.arrayBuffer()))
      init(record)
      schedule(0)
    } catch (e) {
      error.textContent = e.message
    }
  }
  q('[data-save-ado]').onclick = async () => {
    try {
      const duo = makeDuotone(argument(), bank)
      await download('PhotoSuper-' + n() + '.ado', duo.raw, 'application/octet-stream')
    } catch (e) {
      error.textContent = e.message
    }
  }
  init(d.duotone)
  return {
    add(op, notes) {
      panel.hidden = panel.disabled = op.mode !== 'Duotone'
      if (!panel.hidden) {
        Object.assign(op, argument())
        if (op.flatten) notes.push('透明区域合入白纸。')
        notes.push('叠印颜色仅供屏幕参考。')
      }
    },
  }
}
