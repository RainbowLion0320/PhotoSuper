import { colorFiles, colorIO } from './color-files.js'
import { adjustmentNames, controlsFor, readSettings } from '../core/adjustment-edit.js'
import { toneSource } from '../core/auto-tone.js'
import { plotHistogram } from '../core/histogram-plot.js'
import { loadHistogram } from './histogram-panel.js'
import { check } from '../core/surface.js'
import { choose, field } from './ui.js'
import { propertyPanel, readSetting, slider, toggle } from './styles-panel.js'

export function adjustmentPanel({ doc, layer, kind, above, paint, apply, download }) {
  const old = layer?.adjustment
  const config = controlsFor(kind, doc.mode)
  check(config, '请选择有效的调整图层')
  const initial = old ? readSettings(old, doc.mode, doc) : {}
  const settings = {}
  const command = layer
    ? { op: 'editAdjustment', id: layer.id, kind, settings }
    : { op: 'adjustment', kind, above, settings }
  const title = (layer ? '编辑' : '新建') + adjustmentNames[kind]
  const grouping = config.groups
  let zone = grouping ? Object.keys(grouping)[0] : ''
  if (kind === 'channel mixer' && initial.monochrome) zone = 'gray'
  const selective = kind === 'selective color'
  const hasPlot = ['threshold', 'posterize'].includes(kind)
  const body = `${hasPlot ? '<canvas width="512" height="148" class="hist"></canvas>' : ''}
  ${grouping ? choose('通道', 'zone', Object.fromEntries(Object.entries(grouping).map(([k, v]) => [k, v.label])), zone) : ''}
  <div class="settings"></div><div class="row"><button data-reset>复位</button>${selective ? '<span class="grow"></span><span>ASV</span>' + colorFiles('asv') : ''}</div>${selective ? '<output class="hueTip" hidden></output>' : ''}`
  const { box, q, preview } = propertyPanel({ title, body, doc, paint, apply, ops: () => [command] })
  const view = q('.settings')
  const control = (key, def) => {
    const v = settings[key] ?? initial[key] ?? def.initial
    if (def.type === 'choice') return choose(def.label, key, def.values, v)
    if (def.type === 'boolean') return toggle(def.label, key, v)
    if (def.type === 'color') return field(def.label, key, v, 'color')
    return slider(def.label, key, v, def.min, def.max, def.unit, def.step, def.scale)
  }
  function draw() {
    view.innerHTML =
      Object.entries(config.fields || {})
        .map(([key, f]) => control(key, f))
        .join('') +
      Object.entries(grouping?.[zone]?.fields || {})
        .map(([k, f]) => control(zone + '.' + k, f))
        .join('')
    if (q('[name=zone]')) q('[name=zone]').value = zone
  }
  function selectZone(value) {
    zone = value
    if (kind === 'channel mixer') settings.monochrome = zone === 'gray'
    draw()
    preview()
  }
  if (grouping) q('[name=zone]').onchange = (e) => selectZone(e.target.value)
  view.oninput = (e) => {
    const result = readSetting(e.target)
    if (!result) return
    const [k, v] = result
    settings[k] = v
    if (k === 'monochrome') return selectZone(v ? 'gray' : doc.mode === 'CMYK' ? 'cyan' : 'red')
    preview()
  }
  q('[data-reset]').onclick = () => {
    for (const [k, v] of Object.entries(config.fields || {}))
      if (v.initial !== undefined) settings[k] = v.initial
    for (const [z, opt] of Object.entries(grouping || {}))
      for (const [k, v] of Object.entries(opt.fields)) settings[z + '.' + k] = v.initial
    if (grouping) zone = Object.keys(grouping)[0]
    draw()
    preview()
  }
  if (selective) {
    let raw = layer?.adjustmentOrigin?.bodies?.selc
    colorIO({
      box,
      q,
      mode: doc.mode,
      old,
      command: () => command,
      download,
      original: () => raw,
      notify(message, error = false) {
        const out = q('output.hueTip')
        out.hidden = false
        out.textContent = message
        out.classList.toggle('invalid', error)
      },
      importPreset(values, bytes) {
        raw = bytes
        Object.assign(settings, values)
        draw()
        preview()
      },
    })
  }
  draw()
  if (hasPlot) {
    const read = new AbortController()
    box.addEventListener('close', () => read.abort(), { once: true })
    loadHistogram(toneSource(doc, command), {}, read.signal)
      .then((data) => {
        if (!box.open) return
        const c = q('canvas')
        plotHistogram(c.getContext('2d'), c.width, c.height, [
          data.table.luminosity || data.table[data.keys[0]],
        ])
      })
      .catch((error) => {
        if (box.open) q('canvas').title = error.message
      })
  }
  preview()
}
