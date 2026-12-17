import {
  retouchKinds,
  retouchLabels,
  sourceModes,
  tonalRanges,
  sampleModes,
  replacementModes,
  historyStyles,
} from '../core/retouch-source.js'
import { renderDocument } from '../core/compositor.js'
import { builtinPatterns } from '../core/paint-samples.js'
import { check } from '../core/surface.js'
import { btn, options, $, toast } from './ui.js'
import { cloneSources } from './clone-source.js'

const sets = {
  KeyJ: ['spotHeal', 'remove', 'heal', 'patch', 'contentMove', 'redEye'],
  KeyS: ['clone', 'pattern'],
  KeyB: ['brush', 'pencil', 'replaceColor', 'mixer'],
  KeyY: ['history', 'artHistory'],
  KeyE: ['erase', 'backgroundErase', 'magicErase'],
  KeyO: ['dodge', 'burn', 'sponge'],
  KeyU: ['rect', 'ellipse'],
}
const ranges = {
  strength: ['强度', 0, 100, 100],
  wet: ['潮湿', 0, 100, 100],
  mix: ['混合', 0, 100, 100],
  load: ['载入', 0, 100, 100],
  tolerance: ['容差', 0, 255, 1],
  pupil: ['瞳孔', 1, 100, 100],
  radius: ['半径', 0.1, 60, 1],
  diffusion: ['扩散', 1, 7, 1],
  patternScale: ['比例', 1, 1000, 100],
  patternAngle: ['角度', -360, 360, 1],
}
const config = {
  spotHeal: { sample: 'below', method: 'auto', diffusion: 4 },
  remove: { sample: 'below', method: 'texture', diffusion: 5 },
  heal: { sample: 'below', diffusion: 4, ignoreAdjustments: false },
  redEye: { sample: 'below', pupil: 0.5, strength: 0.5 },
  clone: { sample: 'below', ignoreAdjustments: false },
  pattern: { patternId: '@diagonal', patternScale: 1, patternAngle: 0 },
  history: {},
  artHistory: { style: 'short' },
  blur: { sample: 'current', strength: 0.6, radius: 3 },
  sharpen: { sample: 'current', strength: 0.5, radius: 1.6, protectDetail: true },
  smudge: { sample: 'current', strength: 0.65, fingerPainting: false },
  dodge: { sample: 'current', range: 'midtones', strength: 0.4, protectTones: true },
  burn: { sample: 'current', range: 'midtones', strength: 0.4, protectTones: true },
  sponge: { sample: 'current', saturate: false, strength: 0.65, vibrance: true },
  mixer: { sample: 'current', wet: 0.6, load: 0.8, mix: 0.65 },
  replaceColor: { sampling: 'once', tolerance: 45, replacementMode: 'color', contiguous: true },
  backgroundErase: { sampling: 'once', tolerance: 42, contiguous: true, protectForeground: false },
}
const flagLabels = {
  fingerPainting: '手指绘画',
  vibrance: '自然饱和度',
  saturate: '加色',
  contiguous: '连续',
  protectForeground: '保护前景色',
  protectTones: '保护色调',
  protectDetail: '保护细节',
  ignoreAdjustments: '忽略调整图层',
}
const selectData = {
  sample: ['取样', sourceModes],
  sampling: ['取样方式', sampleModes],
  replacementMode: ['模式', replacementModes],
  range: ['范围', tonalRanges],
  style: ['样式', historyStyles],
  method: ['算法', { auto: '匹配邻域', texture: '合成纹理', smooth: '平滑过渡' }],
}
export function retouchTools(host) {
  const { tool, tab, active, apply, context, ink, cmd } = host
  const sources = cloneSources(host)
  const prefs = Object.fromEntries(Object.entries(config).map(([k, v]) => [k, { ...v }]))
  const on = (kind = tool()) => retouchKinds.includes(kind)
  const clone = (kind = tool()) => ['clone', 'heal'].includes(kind)
  const history = (kind = tool()) => ['history', 'artHistory'].includes(kind)
  function bar() {
    const k = tool(),
      t = tab(),
      s = prefs[k]
    const items = []
    if (clone()) items.push(sources.bar())
    if (history()) {
      const index = Math.max(0, t.states.indexOf(t.historyBrush))
      const labels = Object.fromEntries(t.states.map((row, i) => [i, i + 1 + ' · ' + row.step]))
      items.push(
        `<label>源 <select id="inkHistory" aria-label="历史记录源">${options(labels, String(index))}</select></label>`,
      )
    }
    if (s.sample)
      items.push(btn('brush:retouchLayer', 'SquarePlus', '新建像素图层并切换到下方取样', '修图层'))
    for (const [key, v] of Object.entries(s)) {
      const choice =
        key === 'patternId'
          ? [
              '图案',
              {
                ...builtinPatterns,
                ...Object.fromEntries((t.doc.patterns || []).map((p) => [p.id, p.name || p.id])),
              },
            ]
          : selectData[key]
      if (choice)
        items.push(
          `<select data-fix="${key}" aria-label="${choice[0]}" title="${choice[0]}">${options(choice[1], v)}</select>`,
        )
      else if (ranges[key]) {
        const [name, min, max, scale] = ranges[key]
        const title =
          key === 'strength'
            ? k === 'redEye'
              ? '变暗量'
              : ['dodge', 'burn'].includes(k)
                ? '曝光度'
                : k === 'sponge'
                  ? '流量'
                  : name
            : name
        items.push(
          `<label>${title} <input type="number" data-fix="${key}" aria-label="${title}" min="${min}" max="${max}" step="${key === 'radius' ? 0.1 : 1}" value="${Number((v * scale).toFixed(2))}">${scale === 100 ? '%' : key === 'radius' ? 'px' : key === 'patternAngle' ? '°' : ''}</label>`,
        )
      } else
        items.push(
          `<label><input type="checkbox" data-fix="${key}" ${v ? 'checked' : ''}>${flagLabels[key]}</label>`,
        )
    }
    return items.join('')
  }
  function bind() {
    const root = $('#context'),
      s = prefs[tool()]
    if (clone()) sources.bind(root)
    if (history())
      $('#inkHistory').onchange = (e) => {
        const t = tab()
        t.historyBrush = t.states[+e.target.value]
        if (host.page() === 'history') host.layers()
      }
    for (const el of root.querySelectorAll('[data-fix]')) {
      el.onchange = () => {
        const key = el.dataset.fix
        if (el.type === 'checkbox') s[key] = el.checked
        else if (el.type === 'number') {
          const n = Math.min(+el.max, Math.max(+el.min, +el.value))
          el.value = String(n)
          s[key] = n / ranges[key][3]
        } else s[key] = el.value
      }
    }
  }
  function command(k) {
    if (k === 'source') return sources.details()
    if (k === 'retouchLayer') {
      const t = tab(),
        kind = tool()
      check(prefs[kind]?.sample, '请先选择可取样的修图工具')
      prefs[kind].sample = 'below'
      apply({ op: 'layer', above: t.id, name: retouchLabels[kind] + ' · 修图' }, '新建修图层')
      toast('原层保留在下方，当前绘制到新图层')
    }
  }
  function setHistory(index) {
    const t = tab(),
      source = t.states[index]
    check(source, '找不到历史记录')
    t.historyBrush = source
    context()
    host.layers()
    toast('历史记录画笔源 · ' + source.step)
  }
  function before(e, k, x, y) {
    if (clone(k) && e.altKey) {
      sources.pick(x, y)
      return true
    }
    return false
  }
  function keyboard(e) {
    if (!e.shiftKey || e.altKey || !Object.hasOwn(sets, e.code)) return false
    const list = sets[e.code],
      i = list.indexOf(tool())
    cmd('tool-' + list[i < 0 ? 1 : (i + 1) % list.length])
    return true
  }
  function operation(a, shared) {
    const k = a.kind,
      t = tab()
    const op = { ...shared, op: 'retouch', kind: k, id: t.id, color: a.fg, background: ink.bg, ...prefs[k] }
    if (clone(k)) Object.assign(op, sources.operation(a, prefs[k]))
    if (history(k)) {
      const row = t.states.includes(t.historyBrush) ? t.historyBrush : t.states[0]
      check(
        row.doc.width === t.doc.width && row.doc.height === t.doc.height,
        '历史记录源尺寸不同，请另选一个步骤',
      )
      op.sourceCanvas = renderDocument(row.doc)
    }
    if (
      k === 'pattern' &&
      !Object.hasOwn(builtinPatterns, op.patternId) &&
      !t.doc.patterns?.some((p) => p.id === op.patternId)
    )
      op.patternId = '@diagonal'
    return op
  }
  function cursor(e, size) {
    if (clone()) sources.cursor(e, size, prefs[tool()])
    else sources.hide()
  }
  return {
    on,
    bar,
    bind,
    command,
    before,
    keyboard,
    operation,
    cursor,
    setHistory,
    complete: sources.complete,
    hide: sources.hide,
    forget: sources.forget,
  }
}
