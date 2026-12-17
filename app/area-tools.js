import { $, line, options, btn, warn as hostError } from './ui.js'
import { inkModes } from './brush-panel.js'
import { matchPicker } from './wand-options.js'
import { check } from '../core/surface.js'
import { blendNames } from '../core/blend.js'
import { paintInfo } from '../core/shape-edit.js'
import { paintColor, inkGradient } from './color.js'
import { screenStops } from '../core/gradient-preview.js'
import { snapshot, applyOperation, createDocument } from '../core/document.js'
import { gradientLine } from '../core/gradient-tool.js'
import { gradients, normalizeGradient } from '../core/gradient-library.js'
import { maskCanvas } from '../core/selection-mask.js'
import { selectionFromPlane } from '../core/selection-shape.js'
import { gradientPanel, rampCanvas, gradientStyles, gradientMethods } from './gradient-panel.js'
import { fillPanel, patternOptions } from './fill-panel.js'
import { plateIndex, componentIndex } from './channels.js'

const finite = (v, min, max) => Math.max(min, Math.min(max, v))
const sel = (k, label, vs, v) =>
  `<select data-area="${k}" title="${label}" aria-label="${label}">${options(vs, v)}</select>`
const tick = (k, label, v) =>
  `<label><input type="checkbox" data-area="${k}" ${v ? 'checked' : ''}>${label}</label>`
const knob = (k, label, v, max, min = 0) =>
  `<label>${label} <input type="number" data-area="${k}" min="${min}" max="${max}" value="${v}"></label>`
const outputModes = { layer: '渐变图层', raster: '经典渐变' }
const centroid = (line) => [(line[0] + line[2]) / 2, (line[1] + line[3]) / 2]

function quickMask(d, o) {
  const temp = createDocument(d.width, d.height, '#000000')
  const g = temp.layers[0].canvas.getContext('2d')
  temp.patterns = d.patterns
  if (d.selection) g.drawImage(maskCanvas(d.selection), d.selection.x, d.selection.y)
  applyOperation(temp, {
    ...o,
    id: temp.layers[0].id,
    selection: null,
    merged: false,
    blendMode: o.blendMode === 'clear' ? 'normal' : o.blendMode,
    color: o.blendMode === 'clear' ? '#000000' : o.color,
  })
  const data = temp.layers[0].canvas.getContext('2d').getImageData(0, 0, d.width, d.height).data
  const a = new Uint8ClampedArray(d.width * d.height)
  for (let i = 0, j = 0; i < a.length; i++, j += 4)
    a[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2]
  return { op: 'select', kind: 'coverage', coverage: selectionFromPlane(d, a, 255), allowEmpty: true }
}
export function areaTools({
  tab,
  tool,
  page,
  ink,
  paper,
  active,
  apply,
  paint,
  context,
  cmd,
  download,
  checkDrag,
}) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.id = 'gradientLine'
  svg.setAttribute('aria-hidden', 'true')
  paper.append(svg)
  const bucket = {
    tolerance: 32,
    colorMatch: 'photoshop',
    opacity: 1,
    contiguous: true,
    merged: false,
    antialias: true,
    blendMode: 'normal',
    patternId: '@checker',
    type: 'foreground',
    patternScale: 1,
  }
  const eraser = { ...bucket }
  const grad = {
    mode: 'layer',
    opacity: 1,
    blendMode: 'normal',
    gradient: { ...gradients[0], style: 'linear', method: 'perceptual', dither: true },
  }
  let handles = [],
    pendingFrame,
    forceCreate = false
  function target() {
    const t = tab()
    if (t.quickMask) return 'quick'
    if (page() === 'channels' && t.channel) return componentIndex(t) >= 0 ? 'component' : 'channel'
    if (t.filterMaskId === t.id) return 'filterMask'
    if (t.maskId === t.id) return 'mask'
    return 'pixels'
  }
  function prepare(o) {
    const t = tab(),
      to = target()
    if (to === 'quick') return quickMask(t.doc, o)
    const index = to === 'channel' ? plateIndex(t) : to === 'component' ? componentIndex(t) : undefined
    check(index == null || index >= 0, '请先选择可用的颜色分量或通道')
    return { ...o, id: t.id, target: to, index }
  }
  const available = () => target() === 'pixels' && !tab().doc.fixedChannels
  const isLive = () => available() && grad.mode === 'layer'
  const isGradient = () => ['solid', 'noise'].includes(active().vectorFill?.type)
  const editing = () => isLive() && !forceCreate && isGradient()
  const current = () => {
    if (!editing())
      return {
        ...grad,
        gradient: normalizeGradient(
          inkGradient(grad.gradient, available() ? tab().doc : null, ink),
          available() ? tab().doc : { mode: 'Grayscale' },
        ),
      }
    const l = active()
    return {
      gradient: paintInfo(l.vectorFill, tab().doc).gradient,
      opacity: l.opacity ?? 1,
      blendMode: l.blendMode || 'normal',
      line: gradientLine(tab().doc, l),
    }
  }
  function operation(p) {
    const { line, gradient, opacity, blendMode } = p
    const o = { line, gradient, opacity, blendMode }
    if (!isLive()) return prepare({ op: 'gradient', ...o })
    return {
      op: 'gradientLayer',
      ...o,
      ...(editing() ? { id: tab().id } : { above: tab().id, name: gradient.name || '渐变填充' }),
    }
  }
  function execute(p) {
    const op = operation(p)
    const old = forceCreate
    forceCreate = false
    try {
      apply(op, op.op === 'gradientLayer' ? (op.id ? '编辑渐变填充' : '新建渐变图层') : '渐变填充')
    } catch (e) {
      forceCreate = old
      throw e
    }
  }
  const enabled = (k = tool()) => ['fill', 'gradient', 'magicErase'].includes(k)
  function bar() {
    const k = tool()
    if (k === 'gradient') {
      const live = isLive(),
        p = current(),
        g = p.gradient
      return (
        (available() ? sel('mode', '渐变方式', outputModes, grad.mode) : '<b>经典渐变</b>') +
        (live && isGradient()
          ? btn(
              'area:toggle',
              forceCreate ? 'Pencil' : 'Plus',
              forceCreate ? '编辑当前渐变图层' : '下一次拖动新建图层',
              forceCreate ? '编辑' : '新建',
            )
          : '') +
        `<button class="gradientSwatch" data-action="area:ramp" title="编辑渐变与预设"><canvas class="checked" width="168" height="4"></canvas>⌄</button>` +
        sel('style', '类型', gradientStyles, g.style || 'linear') +
        (g.noise ? '' : sel('method', '插值', gradientMethods, g.method || 'classic')) +
        line +
        sel('blendMode', '混合模式', live ? blendNames : inkModes, p.blendMode) +
        knob('opacity', '不透明度', Math.round(p.opacity * 100), 100) +
        line +
        tick('reverse', '反向', g.reverse) +
        tick('dither', '仿色', g.dither) +
        (editing() ? btn('area:hide', 'Eye', '显示或隐藏渐变控件') : '')
      )
    }
    const erase = k === 'magicErase',
      s = erase ? eraser : bucket
    return (
      (erase
        ? ''
        : sel('type', '填充内容', { foreground: '前景色', pattern: '图案' }, s.type) +
          (s.type === 'pattern'
            ? sel('patternId', '图案', patternOptions(tab().doc), s.patternId) +
              knob('patternScale', '缩放', Math.round(s.patternScale * 100), 10000, 1)
            : '') +
          sel('blendMode', '混合模式', inkModes, s.blendMode)) +
      knob('opacity', '不透明度', Math.round(s.opacity * 100), 100) +
      matchPicker(tab().doc, 'area', s.colorMatch) +
      knob('tolerance', '容差', s.tolerance, 255) +
      line +
      tick('antialias', '消除锯齿', s.antialias) +
      tick('contiguous', '连续', s.contiguous) +
      tick('merged', '所有图层', s.merged)
    )
  }
  function bind() {
    const k = tool()
    if (k === 'gradient') swatch()
    for (const el of $('#context').querySelectorAll('[data-area]'))
      el.onchange = () => {
        const key = el.dataset.area
        const v =
          el.type === 'checkbox'
            ? el.checked
            : el.type === 'number'
              ? Math.round(finite(+el.value, +el.min, +el.max)) / (key === 'tolerance' ? 1 : 100)
              : el.value
        try {
          if (k !== 'gradient') (k === 'fill' ? bucket : eraser)[key] = v
          else if (key === 'mode') {
            grad.mode = v
            forceCreate = false
            if (v === 'layer' && !Object.hasOwn(blendNames, grad.blendMode)) grad.blendMode = 'normal'
          } else {
            const p = current(),
              style = !['opacity', 'blendMode'].includes(key)
            if (style) p.gradient = { ...p.gradient, [key]: v }
            else p[key] = v
            if (editing()) return execute(p)
            if (style) grad.gradient[key] = v
            else grad[key] = v
          }
        } catch (e) {
          hostError(e)
        }
        context()
        draw()
      }
  }
  function swatch() {
    const node = $('.gradientSwatch canvas')
    if (node && tool() === 'gradient') {
      const g = current().gradient
      rampCanvas(node, g, g.reverse, available() ? tab().doc : undefined)
    }
  }
  let hidden = false
  function draw(p) {
    svg.innerHTML = ''
    handles = []
    if (tool() !== 'gradient' || hidden || (!p && !editing())) return
    p ??= current()
    if (!p.line) return
    const { gradient: g, line } = p
    const [x, y, x2, y2] = line,
      z = tab().zoom
    const dx = x2 - x,
      dy = y2 - y,
      len = Math.hypot(dx, dy)
    if (len < 0.001) return
    const px = -dy / len,
      py = dx / len
    const u = x * z,
      v = y * z,
      U = x2 * z,
      V = y2 * z
    let markup = `<path class="under" d="M${u} ${v}L${U} ${V}"/><path class="axis" d="M${u} ${v}L${U} ${V}"/>`
    function marker(k, x, y, r, fill, extra = {}) {
      handles.push({ k, x, y, ...extra })
      markup += `<circle class="under" cx="${x * z}" cy="${y * z}" r="${r}"/><circle cx="${x * z}" cy="${y * z}" r="${r}" fill="${fill}"/>`
    }
    if (g.style === 'radial') {
      const theta = (180 * Math.atan2(dy, dx)) / Math.PI
      markup += `<ellipse cx="${u}" cy="${v}" rx="${len * z}" ry="${len * z * (g.aspectRatio ?? 1)}" transform="rotate(${theta},${u},${v})"/>`
      marker('aspect', x + px * len * (g.aspectRatio ?? 1), y + py * len * (g.aspectRatio ?? 1), 4, '#9af4d4')
    }
    marker('start', x, y, 5.2, '#191b1e')
    marker('end', x2, y2, 5.2, '#fffffe')
    if (len * z > 36) marker('translate', ...centroid(line), 4, '#68dbbc')
    if (len * z > 58 && !g.noise) {
      const colors = screenStops(available() ? tab().doc : null, g.stops)
      for (const [key, dir] of [
        ['stops', 1],
        ['opacityStops', -1],
      ]) {
        const stops = g[key] || []
        if (key === 'opacityStops' && stops.every((s) => s.opacity === 1)) continue
        for (const [index, s] of stops.entries()) {
          const t = g.reverse ? 1 - s.offset : s.offset,
            shift = (dir * 14) / z
          marker(
            'stop',
            x + t * dx + px * shift,
            y + t * dy + py * shift,
            4.2,
            (key === 'stops' && colors[index]) ||
              'rgb(' +
                Array(3)
                  .fill(s.opacity * 255)
                  .join(',') +
                ')',
            { key, index },
          )
        }
      }
    }
    svg.innerHTML = markup
  }
  const hit = (x, y) => handles.find((p) => Math.hypot(p.x - x, p.y - y) * tab().zoom < 9)
  function start(e, a) {
    const p = current()
    a.ramp = p
    a.handle = hit(a.x, a.y)
    if (!a.handle && !e.altKey && (e.metaKey || e.ctrlKey) && p.line) a.handle = { k: 'translate' }
    if (e.altKey && isLive()) a.newGradient = true
    hidden = false
  }
  function move(e, a, x, y) {
    const p = { ...a.ramp },
      handle = a.newGradient ? null : a.handle
    const L = p.line
    const dx = x - a.x,
      dy = y - a.y
    if (!dx && !dy && !handle) return
    if (handle?.k === 'translate') p.line = [L[0] + dx, L[1] + dy, L[2] + dx, L[3] + dy]
    else if (handle?.k === 'stop' || handle?.k === 'aspect') {
      const vx = L[2] - L[0],
        vy = L[3] - L[1],
        square = vx * vx + vy * vy
      if (!square) return
      const g = { ...p.gradient }
      if (handle.k === 'aspect')
        g.aspectRatio = finite(Math.abs(vx * (y - L[1]) - vy * (x - L[0])) / square, 0.01, 100)
      else {
        const t = clamp(((x - L[0]) * vx + (y - L[1]) * vy) / square)
        const stops = [...g[handle.key]]
        stops[handle.index] = { ...stops[handle.index], offset: g.reverse ? 1 - t : t }
        g[handle.key] = stops.sort((a, b) => a.offset - b.offset)
      }
      p.gradient = g
    } else {
      const first = handle?.k === 'start'
      const origin = first ? L.slice(2) : handle ? L.slice(0, 2) : [a.x, a.y]
      const [u, v] = origin
      const length = Math.hypot(x - u, y - v)
      if (length < 1) {
        a.paintRamp = null
        paint()
        draw()
        return
      }
      if (e.shiftKey) {
        const angle = (Math.round((Math.atan2(y - v, x - u) * 4) / Math.PI) * Math.PI) / 4
        x = u + length * Math.cos(angle)
        y = v + length * Math.sin(angle)
      }
      p.line = first ? [x, y, u, v] : [u, v, x, y]
    }
    a.paintRamp = p
    draw(p)
    cancelAnimationFrame(pendingFrame)
    pendingFrame = requestAnimationFrame(() => {
      if (!checkDrag(a) || !a.paintRamp || tab().quickMask) return
      try {
        const d = snapshot(tab().doc),
          op = operation(p)
        if (a.newGradient) {
          delete op.id
          op.above = tab().id
        }
        applyOperation(d, op)
        paint(d)
      } catch {
        paint()
      }
    })
  }
  const clamp = (n) => finite(n, 0, 1)
  function finish(a) {
    cancelAnimationFrame(pendingFrame)
    if (a.paintRamp) {
      if (a.newGradient) forceCreate = true
      return execute(a.paintRamp)
    }
  }
  function click(e, k, x, y) {
    const erase = k === 'magicErase',
      p = erase ? eraser : bucket
    const { tolerance, contiguous, merged, antialias, opacity, colorMatch } = p
    const pattern = p.type === 'pattern' && !erase
    const o = prepare({
      op: 'bucket',
      x,
      y,
      color: available() && !erase && !pattern ? paintColor(tab().doc) : ink.fg,
      opacity,
      blendMode: erase ? 'clear' : p.blendMode,
      tolerance,
      colorMatch,
      contiguous,
      merged,
      antialias,
      ...(pattern ? { patternId: p.patternId, patternScale: p.patternScale, background: ink.bg } : {}),
    })
    apply(o, erase ? '魔术橡皮擦' : '油漆桶')
  }
  function command(k, initial) {
    const t = tab()
    if (k === 'toggle') {
      forceCreate = !forceCreate
      hidden = false
      context()
      draw()
      return
    }
    if (k === 'hide') {
      hidden = !hidden
      draw()
      return
    }
    if (k === 'fill' || k === 'stroke')
      return fillPanel({
        doc: t.doc,
        pixels: available(),
        ink,
        apply,
        paint,
        prepare,
        stroke: k === 'stroke',
        repair: target() === 'pixels' ? () => cmd('repair') : null,
      })
    if (k === 'ramp') {
      const p = current()
      const edit = editing()
      return gradientPanel({
        current: p.gradient,
        doc: available() ? t.doc : undefined,
        ink,
        download,
        initial,
        preview: (g) => {
          if (!g) return paint()
          if (!edit) return
          const next = snapshot(t.doc)
          const option = { ...p, gradient: g }
          applyOperation(next, operation(option))
          paint(next)
          draw(option)
        },
        save: (g) => {
          if (edit) execute({ ...p, gradient: g })
          grad.gradient = g
        },
        cancel: () => {
          context()
          draw()
          paint()
        },
      })
    }
    const clear = k === 'clear'
    const background = k.startsWith('back')
    apply(
      prepare({
        op: 'fill',
        color: clear
          ? '#000000'
          : available()
            ? paintColor(t.doc, background ? 'bg' : 'fg')
            : background
              ? ink.bg
              : ink.fg,
        preserveAlpha: k.endsWith('Locked'),
        blendMode: 'normal',
      }),
      clear ? '清除蒙版' : background ? '填充背景色' : '填充前景色',
    )
  }
  function double(e, x, y) {
    const m = hit(x, y)
    command('ramp', m?.k === 'stop' ? m : undefined)
  }
  function keyboard(e) {
    if (
      (e.key === 'F5' && e.shiftKey) ||
      (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && ['Backspace', 'Delete'].includes(e.key))
    ) {
      command('fill')
      return true
    }
    if ((e.metaKey || e.ctrlKey || e.altKey) && ['Backspace', 'Delete'].includes(e.key)) {
      command((e.altKey ? 'fore' : 'back') + (e.shiftKey ? 'Locked' : ''))
      return true
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'KeyG') {
      cmd('tool-' + (e.shiftKey ? (tool() === 'fill' ? 'gradient' : 'fill') : 'gradient'))
      return true
    }
    return false
  }
  function changeTool() {
    forceCreate = false
    hidden = false
  }
  return {
    enabled,
    bar,
    bind,
    click,
    start,
    move,
    finish,
    command,
    draw,
    keyboard,
    double,
    changeTool,
    swatch,
    target,
    hit,
  }
}
