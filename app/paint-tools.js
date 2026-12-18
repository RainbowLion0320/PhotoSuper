import { retouchTools } from './retouch-tools.js'
import { retouchLabels, retouchKinds } from '../core/retouch-source.js'
import { retouchStroke } from '../core/retouch.js'
import { brushSymmetry } from '../core/brush-dabs.js'
import { defaultPresets, checkPreset } from '../core/brush-presets.js'
import { inkStroke } from '../core/ink.js'
import { deviceBrush } from '../core/brush-device.js'
import { nativePaint } from '../core/paint-device.js'
import { sampleColors } from '../core/measurements.js'
import { paintColor, sampleInk } from './color.js'
import { renderRegion } from '../core/compositor.js'
import { displayCanvas } from '../core/color-view.js'
import { alphaLocked } from '../core/layer-options.js'
import { check, surface } from '../core/surface.js'
import { applyOperation, locate, snapshot } from '../core/document.js'
import { inkValue } from './channels.js'
import { brushPanel, inkModes, symmetries } from './brush-panel.js'
import { $, btn, options, toast, warn } from './ui.js'

const clamp = (v, min, max) => Math.max(min, Math.min(max, v))
const paintLabel = { ...retouchLabels, brush: '画笔', pencil: '铅笔', erase: '橡皮擦' }
const pct = (v) => Math.round(v * 100)
const stamps = ['brush', 'pencil', 'erase', ...retouchKinds]
export function paintTools(host) {
  const { tab, tool, picture, paper, viewport, apply, active, ink, cmd, context, setColor, download, paint } =
    host
  const fix = retouchTools(host)
  const profiles = new Map(),
    last = new WeakMap()
  const enabled = (k = tool()) => stamps.includes(k)
  let pickingAxis = false,
    sequence = 0,
    typed = '',
    typedAt = 0,
    typedFlow,
    typedTool
  const ring = document.createElement('div')
  ring.id = 'brushRing'
  ring.hidden = true
  viewport.append(ring)
  const axes = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  axes.id = 'brushAxes'
  paper.append(axes)
  viewport.addEventListener('pointerleave', () => {
    ring.hidden = true
  })
  function current(k = tool()) {
    if (!enabled(k)) k = 'brush'
    if (!profiles.has(k)) {
      const p =
        k === 'pencil'
          ? defaultPresets[3]
          : k === 'artHistory'
            ? {
                name: '点彩',
                size: 28,
                brush: { spacing: 0.42, scatter: 0.45, angleJitter: 0.75, sizeJitter: 0.4, hardness: 0.6 },
              }
            : k === 'mixer'
              ? { name: '湿画笔', size: 58, brush: { hardness: 0.65, spacing: 0.09 } }
              : ['dodge', 'burn', 'sponge', 'blur', 'sharpen', 'smudge'].includes(k)
                ? { name: '柔边圆', size: 86, brush: { hardness: 0.18, spacing: 0.09 } }
                : k === 'remove'
                  ? { name: '硬边圆', size: 68, brush: { hardness: 0.92, spacing: 0.1 } }
                  : fix.on(k)
                    ? { name: '圆形', size: 46, brush: { hardness: 0.78, spacing: 0.12 } }
                    : defaultPresets[0]
      profiles.set(k, checkPreset(p))
    }
    return profiles.get(k)
  }
  function settings(k = tool()) {
    return { ...current(k).brush, background: ink.bg }
  }
  function panel(capture = false, page) {
    const k = enabled() ? tool() : 'brush'
    const t = tab()
    return brushPanel({
      current: current(k),
      doc: t.doc,
      save: (p) => {
        profiles.set(k, p)
        if (!enabled() || capture) cmd('tool-' + k)
        else context()
      },
      download,
      capture,
      page,
    })
  }
  function command(key) {
    if (['smaller', 'larger', 'harder', 'softer'].includes(key)) {
      adjustBrush(['larger', 'harder'].includes(key) ? 1 : -1, key === 'softer' || key === 'harder')
      return
    }
    if (key === 'source' || key === 'retouchLayer') return fix.command(key)
    if (key.startsWith('history-')) return fix.setHistory(+key.slice(8))
    if (key === 'axis') {
      pickingAxis = !pickingAxis
      if (pickingAxis) toast('在画面中单击以设置对称中心，Esc 取消')
      context()
      return
    }
    if (['pressure', 'pressureOpacity', 'airbrush'].includes(key)) {
      const b = current().brush
      const k = key === 'pressure' ? 'pressureSize' : key
      b[k] = !b[k]
      context()
      return
    }
    if (key === 'symmetry') return panel(false, '绘画对称')
    return panel(key === 'capture')
  }
  const field = (name, label, min = 0, max = 100, v = pct(current().brush[name]), unit = '%') =>
    `<label>${label} <input type="number" id="${name === 'size' ? 'size' : 'pen-' + name}" data-pen="${name}" aria-label="画笔${label}" min="${min}" max="${max}" value="${v}">${unit}</label>`
  function bar() {
    const p = current(),
      b = p.brush
    const toggle = (key, ico, title, state) =>
      btn('brush:' + key, ico, title, '', 15, 'aria-pressed="' + state + '"')
    if (fix.on())
      return (
        btn('brush:panel', 'Brush', p.name + ' · 画笔设置 F5', '设置') +
        field('size', '大小', 1, 4096, Math.round(p.size), 'px') +
        fix.bar() +
        field('opacity', '不透明度') +
        (['redEye', 'history', 'backgroundErase', 'replaceColor'].includes(tool())
          ? ''
          : `<select id="inkMode" aria-label="绘画混合模式">${options(inkModes, b.blendMode)}</select>`)
      )
    const m = tab().maskId || tab().filterMaskId || tab().channel || tab().quickMask
    return (
      btn('brush:panel', 'Brush', p.name + ' · 画笔设置 F5', '设置') +
      field('size', '大小', 1, 4096, Math.round(p.size), 'px') +
      (m ? '' : `<select id="inkMode" aria-label="绘画混合模式">${options(inkModes, b.blendMode)}</select>`) +
      field('opacity', '不透明度') +
      field('flow', '流量') +
      toggle('pressure', 'PenTool', '压感控制大小', b.pressureSize) +
      toggle('airbrush', 'Wind', '喷枪模式', b.airbrush) +
      field('smoothing', '平滑') +
      `<select id="penSym" aria-label="绘画对称">${options(symmetries, b.symmetry)}</select>` +
      (b.symmetry === 'off'
        ? ''
        : toggle('axis', 'Crosshair', '设置对称中心', pickingAxis) +
          btn('brush:symmetry', null, '调整对称参数', '对称…'))
    )
  }
  function bind() {
    const p = current(),
      b = p.brush
    for (const el of document.querySelectorAll('[data-pen]')) {
      el.onchange = () => {
        const n = clamp(+el.value, +el.min, +el.max)
        el.value = String(n)
        if (el.dataset.pen === 'size') p.size = n
        else b[el.dataset.pen] = n / 100
      }
    }
    if ($('#inkMode'))
      $('#inkMode').onchange = (e) => {
        b.blendMode = e.target.value
      }
    if (fix.on()) return fix.bind()
    $('#penSym').onchange = (e) => {
      b.symmetry = e.target.value
      pickingAxis = false
      context()
    }
  }
  function draw() {
    ring.hidden = true
    axes.innerHTML = ''
    fix.hide()
    if (!tab() || !enabled()) {
      pickingAxis = false
      return
    }
    const b = current().brush
    if (b.symmetry === 'off') return
    const d = tab().doc,
      { width: w, height: h } = d
    const [x, y] = b.center || [w / 2, h / 2]
    const r = Math.hypot(w, h) * 2
    const line = (deg, ray = false) => {
      const angle = (deg * Math.PI) / 180,
        u = Math.cos(angle) * r,
        v = Math.sin(angle) * r
      return `M${ray ? x : x - u} ${ray ? y : y - v}L${x + u} ${y + v}`
    }
    let path = ''
    for (const m of brushSymmetry(d, b)) {
      if (m.reflect) path += line((m.turn * 90) / Math.PI)
      else if (b.symmetry === 'radial') path += line(b.axisAngle + (m.turn * 180) / Math.PI, true)
    }
    axes.setAttribute('viewBox', '0 0 ' + w + ' ' + h)
    axes.innerHTML = `<path d="${path}" vector-effect="non-scaling-stroke"/><circle cx="${x}" cy="${y}" r="${5 / tab().zoom}" vector-effect="non-scaling-stroke"/>`
  }
  function cursor(e, hide = false) {
    if (hide || !enabled()) fix.hide()
    else fix.cursor(e, current().size)
    if (!enabled() || hide || e.altKey || e.pointerType === 'touch') {
      ring.hidden = true
      return
    }
    const p = current(),
      b = p.brush,
      z = tab().zoom
    const bounds = viewport.getBoundingClientRect()
    const w = p.size * z
    ring.hidden = false
    Object.assign(ring.style, {
      left: e.clientX - bounds.left + 'px',
      top: e.clientY - bounds.top + 'px',
      width: Math.max(3, w) + 'px',
      height: Math.max(3, w * b.roundness) + 'px',
      borderRadius: b.shape === 'square' || b.shape === 'pencil' ? '0' : '50%',
      transform: 'translate(-50%,-50%) rotate(' + -b.angle + 'deg)',
    })
  }
  function adjustBrush(step, hardness) {
    const p = current()
    if (hardness) p.brush.hardness = clamp(p.brush.hardness + step * 0.25, 0, 1)
    else
      p.size = clamp(
        Math.round(
          p.size + step * (p.size < 10 ? 1 : p.size < 50 ? 4 : p.size < 100 ? 5 : p.size < 200 ? 10 : 25),
        ),
        1,
        4096,
      )
    context()
  }
  function keyboard(e) {
    if (!/^Digit[0-9]$/.test(e.code) && e.key !== 'Shift') typed = ''
    if (e.metaKey || e.ctrlKey) return false
    if (e.key === 'F5') {
      cmd('brush:panel')
      return true
    }
    if (fix.keyboard(e)) return true
    if (!enabled()) return false
    if (e.key === 'Escape' && pickingAxis) {
      pickingAxis = false
      context()
      return true
    }
    const p = current()
    if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
      const step = e.code === 'BracketRight' ? 1 : -1
      adjustBrush(step, e.shiftKey)
      return true
    }
    if (/^Digit[0-9]$/.test(e.code) && !e.altKey) {
      if (
        e.timeStamp - typedAt > 750 ||
        typedFlow !== e.shiftKey ||
        typed.length === 2 ||
        typedTool !== tool()
      )
        typed = ''
      typedTool = tool()
      typedAt = e.timeStamp
      typedFlow = e.shiftKey
      typed += e.code.slice(-1)
      p.brush[e.shiftKey ? 'flow' : 'opacity'] = (+typed.padEnd(2, '0') || 100) / 100
      context()
      return true
    }
    return false
  }
  function stylus(e, x, y, elapsed = 0) {
    const pen = e.pointerType === 'pen'
    return [
      x,
      y,
      pen ? clamp(e.pressure || 0.001, 0, 1) : 1,
      e.tiltX || 0,
      e.tiltY || 0,
      e.twist || 0,
      Math.max(0, elapsed),
    ]
  }
  function before(e, k, x, y) {
    if (!enabled(k)) return false
    if (pickingAxis) {
      current(k).brush.center = [x, y]
      pickingAxis = false
      context()
      return true
    }
    if (fix.before(e, k, x, y)) return true
    if (e.altKey) {
      const t = tab()
      if (nativePaint(t.doc) && !t.quickMask && !t.maskId && !t.filterMaskId && !t.channel) {
        sampleInk(t.doc, sampleColors(t.doc, [{ x, y }])[0])
        return true
      }
      const data = picture.getContext('2d').getImageData(x, y, 1, 1).data
      setColor('#' + Array.from(data.slice(0, 3), (n) => n.toString(16).padStart(2, '0')).join(''))
      return true
    }
    return false
  }
  function operation(a) {
    const t = tab()
    const shared = { points: a.points, size: a.size, brush: a.brush, selection: t.selection }
    if (fix.on(a.kind) && !a.erase) return fix.operation(a, shared)
    const erase = a.kind === 'erase' || a.erase
    if (a.component >= 0)
      return {
        ...shared,
        id: t.id,
        op: 'component',
        action: 'stroke',
        index: a.component,
        value: erase ? inkValue(ink.bg) : inkValue(a.fg),
      }
    if (a.alpha >= 0)
      return { ...shared, op: 'channel', action: 'stroke', index: a.alpha, value: erase ? 0 : inkValue(a.fg) }
    if (a.mask)
      return {
        ...shared,
        id: t.id,
        op: a.mask === 'filter' ? 'filterMask' : 'maskStroke',
        action: 'stroke',
        value: erase ? 0 : inkValue(a.fg),
      }
    return { ...shared, op: 'stroke', id: t.id, color: paintColor(t.doc), erase }
  }
  function begin(e, a) {
    // A stroke consumes its pending numeric shortcut even if the user
    // starts another tool before the two-digit entry timeout.
    typed = ''
    const t = tab(),
      l = active(),
      d = t.doc
    check(d.compatibility.editable, '当前文档为只读')
    if (fix.on(a.kind)) check(!a.mask && a.alpha < 0, '请先返回图层像素，再进行修图')
    if (a.component >= 0)
      check(l.type === 'pixel' && !l.locked && !l.protected?.composite, '请先选择可编辑的像素图层')
    check(a.alpha >= 0 || !l.locked, '此图层已锁定')
    if (!a.mask && a.alpha < 0) {
      check(l.type === 'pixel', '请新建或选择一个像素图层')
      check(!l.protected?.composite, '图像像素已锁定')
      check(!((a.kind === 'erase' || e.button === 5) && alphaLocked(l)), '透明像素已锁定')
    }
    const p = current(a.kind),
      b = settings(a.kind)
    const prev = last.get(t)
    const join = e.shiftKey && prev?.id === l.id && prev.kind === a.kind
    const point = stylus(e, a.x, a.y)
    Object.assign(a, {
      painting: true,
      begin: e.timeStamp,
      lastTime: performance.now(),
      erase: e.button === 5,
      points: join ? [[...prev.point.slice(0, 6), 0], point] : [point],
      fg: ink.fg,
      size: p.size,
      brush: { ...b, seed: (b.seed + sequence++) >>> 0 },
    })
    a.opInk = operation(a)
    const native = a.opInk.op === 'stroke' && nativePaint(d)
    if (!a.mask && a.alpha < 0 && !d.fixedChannels && (d.depth === 8 || native)) {
      const copy = snapshot(d),
        dest = locate(copy, l.id).l
      copy.recompose = true
      let stream, draw
      if (native) {
        a.strokeFrames = new WeakMap()
        stream = deviceBrush(d, l, a.opInk, alphaLocked(l), undefined, a.strokeFrames)
        const { left, top } = stream.box
        Object.assign(dest, {
          canvas: stream.preview(),
          left,
          top,
          prePaint: null,
          sampleMap: null,
          resampled: true,
        })
        draw = () => stream.draw(true)
      } else {
        const left = Math.min(l.left, 0),
          top = Math.min(l.top, 0)
        const canvas = surface(
          Math.max(d.width, l.left + (l.canvas?.width || 0)) - left,
          Math.max(d.height, l.top + (l.canvas?.height || 0)) - top,
        )
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (l.canvas) ctx.drawImage(l.canvas, l.left - left, l.top - top)
        Object.assign(dest, { canvas, left, top })
        stream =
          a.opInk.op === 'retouch' ? retouchStroke(d, l, a.opInk) : inkStroke(d, a.opInk, alphaLocked(l))
        draw = () => stream.draw(ctx, left, top, true)
      }
      for (const point of a.points) stream.add(point)
      a.stream = stream
      a.preview = () => {
        const blocks = Array.from(stream.map.values()).filter((t) => t.dirty)
        draw()
        if ((t.lightView && d.depth === 32) || (host.page() === 'channels' && t.channel)) return paint(copy)
        const display = picture.getContext('2d')
        for (const { x, y, w, h } of blocks) {
          const region = renderRegion(copy, { x, y, width: w, height: h })
          const c = t.proofError ? region : displayCanvas(copy, region, t.proof)
          display.clearRect(x, y, w, h)
          display.drawImage(c, x, y)
        }
      }
    } else
      a.preview = () => {
        const temp = snapshot(d)
        applyOperation(temp, a.opInk)
        paint(temp)
      }
    queue(a)
  }
  function queue(a) {
    if (a.frame || a.error || a.stopped) return
    a.frame = requestAnimationFrame(() => {
      a.frame = null
      if (a.stopped || !host.checkDrag(a)) return
      try {
        if (a.brush.airbrush && performance.now() - a.lastTime > 48) {
          const t = performance.now(),
            p = a.points.at(-1)
          push(a, [...p.slice(0, 6), p[6] + t - a.lastTime])
          a.lastTime = t
        }
        a.preview()
        if (a.brush.airbrush) queue(a)
      } catch (err) {
        a.error = err
        warn(err)
        paint()
      }
    })
  }
  function push(a, p) {
    if (a.points.length >= 100000) throw new Error('单笔点数过多，请分次绘制')
    a.points.push(p)
    a.stream?.add(p)
  }
  function move(e, a) {
    if (a.error) return
    const box = paper.getBoundingClientRect(),
      z = tab().zoom
    const coalesced = e.getCoalescedEvents?.()
    for (const event of coalesced?.length ? coalesced : [e]) {
      const x = (event.clientX - box.left) / z,
        y = (event.clientY - box.top) / z
      const pt = stylus(event, x, y, event.timeStamp - a.begin)
      const prev = a.points.at(-1)
      if (prev[0] === pt[0] && prev[1] === pt[1] && !a.brush.airbrush) continue
      push(a, pt)
    }
    a.lastTime = performance.now()
    queue(a)
  }
  function finish(e, a) {
    a.stopped = true
    cancelAnimationFrame(a.frame)
    if (a.error || e.type === 'pointercancel') return
    const box = paper.getBoundingClientRect(),
      z = tab().zoom,
      p = a.points.at(-1)
    const x = (e.clientX - box.left) / z,
      y = (e.clientY - box.top) / z
    if (Math.abs(p[0] - x) + Math.abs(p[1] - y) > 1)
      push(a, [x, y, ...p.slice(2, 6), Math.max(0, e.timeStamp - a.begin)])
    const t = tab()
    check(t.doc === a.sourceDoc, '文档已变化，已停止绘制')
    // Complete any smoothing tail before reusing the stream's 128 px tile
    // bounds. Only the actual document operation writes the final pixels.
    const useTiles = a.opInk.op === 'stroke' && a.stream && t.doc.recompose === true
    if (useTiles) a.stream.finish()
    apply(
      a.opInk,
      a.alpha >= 0
        ? '绘制通道'
        : a.mask === 'filter'
          ? '绘制滤镜蒙版'
          : a.mask
            ? '绘制蒙版'
            : paintLabel[a.kind],
      undefined, undefined, useTiles || a.strokeFrames ? a : undefined,
    )
    fix.complete(a)
    last.set(t, { id: t.id, kind: a.kind, point: a.points.at(-1) })
  }
  viewport.addEventListener('contextmenu', (e) => {
    if (!tab() || !enabled()) return
    e.preventDefault()
    panel().catch(warn)
  })
  return {
    enabled,
    forget: fix.forget,
    bar,
    bind,
    draw,
    current,
    settings,
    keyboard,
    cursor,
    stylus,
    before,
    begin,
    move,
    finish,
    command,
  }
}
