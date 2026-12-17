import { btn, line, options, $ } from './ui.js'
import { surface, renderDocument } from '../core/document.js'
import { boundaryLoops } from '../core/selection-shape.js'
import { selectionWeight } from '../core/selection-mask.js'
import { sourceModes, retouchCanvas } from '../core/retouch-source.js'
import { repairOutputs, repairNames } from '../core/repair.js'

export function patchTools({ tab, tool, active, picture, apply, context }) {
  const prefs = {
    patch: {
      action: 'patch',
      sample: 'all',
      output: 'new',
      diffusion: 4,
      colorAdapt: 0.86,
      transparent: false,
    },
    contentMove: { action: 'move', sample: 'all', output: 'new', structure: 0.65, colorAdapt: 0.15 },
  }
  const enabled = (k = tool()) => Object.hasOwn(prefs, k)
  const numberInput = (k, label, v, max, min = 0) =>
    `<label>${label} <input type="number" data-patch="${k}" min="${min}" max="${max}" value="${v}"></label>`
  function current(k = tool()) {
    return { ...prefs[k], ...(tab().doc.fixedChannels ? { output: 'current' } : {}) }
  }
  function bar() {
    const patch = tool() === 'patch',
      p = current()
    return `<select data-patch="action" aria-label="修补方式">${options(patch ? { patch: '源', extend: '目标' } : { move: '移动', extend: '扩展' }, p.action)}</select>${line}
      ${patch ? numberInput('diffusion', '扩散', p.diffusion, 7, 1) : numberInput('structure', '结构', Math.round(100 * p.structure), 100)}
      ${numberInput('colorAdapt', '颜色', Math.round(p.colorAdapt * 100), 100)}
      ${patch ? `<label><input type="checkbox" data-patch="transparent" ${p.transparent ? 'checked' : ''}>透明</label>` : ''}
      ${line}<select data-patch="sample" aria-label="取样">${options(sourceModes, p.sample)}</select>
      <select data-patch="output" aria-label="输出到" ${tab().doc.fixedChannels ? 'disabled' : ''}>${options(repairOutputs, p.output)}</select>
      ${line}${btn('repair', 'Sparkles', '内容识别填充', '填充…')}
      <span class="hint">${!tab().selection ? '圈选要修补的区域' : p.action === 'patch' ? '从选区拖到取样位置' : '拖动选区到新位置'}</span>`
  }
  function bind() {
    for (const el of $('#context').querySelectorAll('[data-patch]'))
      el.onchange = () => {
        const key = el.dataset.patch
        prefs[tool()][key] =
          el.type === 'checkbox'
            ? el.checked
            : el.type === 'number'
              ? Math.round(Math.min(+el.max, Math.max(+el.min, +el.value))) / (key === 'diffusion' ? 1 : 100)
              : el.value
        context()
      }
  }
  function begin(e, a) {
    const { doc, selection: s } = tab()
    if (e.shiftKey || e.altKey || !selectionWeight(s, a.x, a.y)) {
      a.selectMode = e.shiftKey ? (e.altKey ? 'intersect' : 'add') : e.altKey ? 'subtract' : 'replace'
      return
    }
    a.repair = current(a.kind)
    a.source = retouchCanvas(doc, active(), a.repair)
    if (!a.source.canvas) throw Error('请切换到所有图层取样')
    a.patch = surface(s.width, s.height)
    if (s.mask) {
      a.cut = surface(s.width, s.height)
      const g = a.cut.getContext('2d'),
        p = g.createImageData(s.width, s.height)
      for (let i = 0; i < s.mask.length; i++) p.data[i * 4 + 3] = s.mask[i]
      g.putImageData(p, 0, 0)
    }
    try {
      a.outline = boundaryLoops(s, 140000)
    } catch {
      a.outline = [
        [
          [s.x, s.y],
          [s.x + s.width, s.y],
          [s.x + s.width, s.y + s.height],
          [s.x, s.y + s.height],
        ],
      ]
    }
  }
  function move(e, a, x, y) {
    const { doc, selection: s, zoom } = tab()
    const g = picture.getContext('2d')
    g.clearRect(0, 0, doc.width, doc.height)
    g.drawImage((a.merged ??= renderDocument(doc)), 0, 0)
    g.save()
    g.beginPath()
    if (a.selectMode) {
      if (a.points.length < 99999) a.points.push([x, y])
      g.moveTo(a.x, a.y)
      for (const p of a.points) g.lineTo(...p)
    } else {
      let dx = x - a.x,
        dy = y - a.y
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0
        else dx = 0
      }
      a.offset = [dx, dy]
      const patch = a.repair.action === 'patch'
      const h = a.patch.getContext('2d')
      h.clearRect(0, 0, s.width, s.height)
      h.drawImage(
        a.source.canvas,
        a.source.left - s.x - (patch ? dx : 0),
        a.source.top - s.y - (patch ? dy : 0),
      )
      if (a.cut) {
        h.globalCompositeOperation = 'destination-in'
        h.drawImage(a.cut, 0, 0)
        h.globalCompositeOperation = 'source-over'
      }
      g.drawImage(a.patch, s.x + (patch ? 0 : dx), s.y + (patch ? 0 : dy))
      for (const loop of a.outline) {
        g.moveTo(loop[0][0] + dx, loop[0][1] + dy)
        for (const p of loop) g.lineTo(p[0] + dx, p[1] + dy)
        g.closePath()
      }
    }
    g.lineWidth = 1.3 / zoom
    g.strokeStyle = '#121214'
    g.stroke()
    g.strokeStyle = '#fff'
    g.setLineDash([4 / zoom, 4 / zoom])
    g.stroke()
    g.restore()
  }
  function finish(a) {
    if (a.selectMode) {
      if (a.points.length >= 3)
        apply({ op: 'select', kind: 'lasso', mode: a.selectMode, points: a.points }, '修补选区')
      else if (a.selectMode === 'replace' && tab().selection)
        apply({ op: 'select', kind: 'none' }, '取消选择')
      return
    }
    if (!a.offset?.some(Boolean)) return
    const op = { op: 'repair', id: tab().id, ...a.repair, offset: a.offset, moveSelection: true }
    apply(op, repairNames[op.action])
  }
  return { enabled, bar, bind, begin, move, finish }
}
