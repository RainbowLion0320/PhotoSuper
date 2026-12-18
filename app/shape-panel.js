import { gradientPanel, rampCanvas } from './gradient-panel.js'
import { snapshot, applyOperation } from '../core/document.js'
import { check } from '../core/surface.js'
import { shapeLabels, booleanLabels } from '../core/paths.js'
import { shapeInfo } from '../core/shape-edit.js'
import { shapeInks } from './shape-inks.js'
import { paintColor } from './color.js'
import { strokePaint } from './stroke-paint.js'
import { blendNames } from '../core/blend.js'
import { convertDashes, dashControls, dashPreview, parseDashes } from './stroke-panel.js'
import { options, escape } from './ui.js'
import { floating, livePreview, live } from './adjust.js'
import { icon } from './icons.js'

const number = (key, label, value, min = 0, max = 16384, step = 'any') =>
  `<label>${label}<input name="${key}" type="number" value="${+Number(value ?? 0).toFixed(3)}" min="${min}" max="${max}" step="${step}"></label>`
const tick = (key, label, checked) =>
  `<label><input type="checkbox" name="${key}" ${checked ? 'checked' : ''}>${label}</label>`
const color = (key, label, value) =>
  `<label>${label}<input type="color" name="${key}" value="${escape(value)}"></label>`
const choose = (key, label, items, value) =>
  `<label>${label}<select name="${key}">${options(items, value)}</select></label>`
const strokeNames = { inside: '内部', center: '居中', outside: '外部' }
const caps = { butt: '平头', round: '圆头', square: '方头' }
const joins = { miter: '尖角', round: '圆角', bevel: '斜角' }
const gradients = { linear: '线性', radial: '径向', angle: '角度', reflected: '对称', diamond: '菱形' }
const methods = { classic: '经典', linear: '线性', perceptual: '感知', smooth: '平滑' }

function controls(v) {
  if (v.kind === 'fill') return ''
  const line = v.kind === 'line'
  const first =
    number('x', line ? '起点 X' : 'X', v.x, -100000, 100000) +
    number('y', line ? '起点 Y' : 'Y', v.y, -100000, 100000)
  const body =
    line && !v.centerline
      ? `
    <hr><div class="row">${tick('arrowStart', '起点箭头', v.arrowStart)}${tick('arrowEnd', '终点箭头', v.arrowEnd)}</div>
    <div class="vectorGrid">
      ${number('lineWeight', '线身粗细', v.lineWeight ?? 3, 0.001, 4096)}
      ${number('arrowConcavity', '凹度 %', v.arrowConcavity ?? 0, -50, 50, 1)}
      ${number('arrowWidth', '箭头宽度', v.arrowWidth ?? (v.lineWeight ?? 3) * 5, 0, 4096)}
      ${number('arrowLength', '箭头长度', v.arrowLength ?? (v.lineWeight ?? 3) * 10, 0, 4096)}
    </div>
    <div class="note">填充控制线身颜色。描边沿线身和箭头轮廓绘制。</div>`
      : line
        ? '<div class="note">这是开放路径，线宽和虚线可在描边中修改。</div>'
        : ''
  const size = line
    ? number('x2', '终点 X', v.x2, -100000, 100000) + number('y2', '终点 Y', v.y2, -100000, 100000)
    : number('width', '宽度', v.width, 0.01) + number('height', '高度', v.height, 0.01)
  const poly = ['star', 'polygon'].includes(v.kind)
    ? number('sides', '边数', v.sides, 3, 1024, 1) +
      (v.kind === 'star' ? number('ratio', '内径 %', (v.ratio ?? 0.5) * 100, 0.1, 100) : '')
    : ''
  const corners =
    v.kind === 'rectangle'
      ? `<div class="row"><span>圆角半径</span>${tick('together', '联动四角', !v.radius || new Set(v.radius).size === 1)}</div>
  <div class="vectorGrid">${['左上', '右上', '左下', '右下']
    .map((name, i) => {
      const n = [0, 1, 3, 2][i]
      return number('radius' + n, name, v.radius?.[n] || 0)
    })
    .join('')}</div>`
      : ''
  return `<section data-area="frame"><div class="vectorGrid">${first}${size}${poly}</div>${corners}${body}
    ${tick('alignPixels', '对齐像素', v.alignPixels)}
    <div class="note">对齐只影响绘制效果。按 A 可在画布上调整原始锚点。</div></section>`
}
function maskSettings(v) {
  const components = v.paths || []
  const entry = components.map((p, i) => [
    i,
    '路径 ' + (i + 1) + (p.open ? ' · 开放' : '') + ' · ' + p.knots.length + ' 点',
  ])
  return `<section data-area="mask">
    <div class="vectorGrid">${number('density', '浓度 %', v.density * 100, 0, 100)}${number('feather', '羽化 px', v.feather, 0, 1000)}</div>
    <div class="row">${tick('linked', '链接图层', v.linked)}${tick('invert', '反相', v.invert)}${tick('disabled', '停用', v.disabled)}</div>
    ${entry.length ? `<hr>${choose('component', '子路径', Object.fromEntries(entry), '0')}${choose('operation', '路径运算', booleanLabels, components[0].operation || 'combine')}` : ''}
    <div class="note">更改矢量蒙版的路径运算时，其他子路径和像素蒙版会保留。</div></section>`
}

export function shapePanel({
  doc,
  layer,
  paint,
  apply,
  ink,
  download,
  tab = 'fill',
  kind = 'fill',
  initial = {},
}) {
  const isNew = !layer,
    maskOnly = layer && !layer.vectorFill
  check(!layer || layer.vectorFill || layer.vectorMask, '请选择形状、填充或包含矢量蒙版的图层')
  check(!layer?.locked, '图层已锁定')
  const v = layer
    ? shapeInfo(doc, layer)
    : {
        kind,
        x: doc.width * 0.1,
        y: doc.height * 0.1,
        width: doc.width * 0.5,
        height: doc.height * 0.4,
        x2: doc.width * 0.75,
        y2: doc.height * 0.5,
        fillEnabled: true,
        strokeEnabled: false,
        strokeWidth: 1,
        lineWeight: 3,
        strokeColor: ink.bg,
        color: ink.fg,
        sides: 5,
        ...initial,
      }
  const g = v.gradient || {},
    hasMask = !!layer?.vectorMask
  const changes = layer
    ? { op: maskOnly ? 'vectorMask' : 'editShape', id: layer.id }
    : { op: 'shape', kind, color: paintColor(doc, 'fg', false), ...initial }
  if (isNew && kind !== 'fill') {
    for (const k of ['x', 'y', 'width', 'height', 'x2', 'y2']) changes[k] = v[k]
    if (v.kind === 'line') {
      changes.lineWeight = v.lineWeight
    }
  }
  const method = v.gradient ? 'gradient' : v.patternId ? 'pattern' : 'color'
  let fullGradient = v.gradient
  let alphaStops = g.opacityStops ? g.opacityStops.map((s) => ({ ...s })) : null
  const independent = () =>
    !!alphaStops &&
    (alphaStops.length !== colors.length ||
      alphaStops.some(
        (s, i) => Math.abs(s.offset - colors[i].offset) > 0.00001 || s.midpoint !== colors[i].midpoint,
      ))
  let colors = g.stops?.map((s) => ({
    ...s,
    opacity: g.opacityStops?.find((a) => Math.abs(a.offset - s.offset) < 1e-4)?.opacity ?? 1,
  })) || [
    { color: v.color || ink.fg, opacity: 1, offset: 0, midpoint: 0.5 },
    { color: ink.bg, opacity: 1, offset: 1, midpoint: 0.5 },
  ]
  let separate = independent()
  const patterns = Object.fromEntries((doc.patterns || []).map((p) => [p.id, p.name || p.id]))
  for (const id of [v.patternId, v.strokePatternId])
    if (id && !Object.hasOwn(patterns, id)) patterns[id] = '原稿图案'
  const paintKinds = {
    color: '纯色',
    gradient: '渐变',
    ...(Object.keys(patterns).length ? { pattern: '图案' } : {}),
  }
  const tabs = {
    ...(!maskOnly ? { fill: '填充', ...(v.kind === 'fill' ? {} : { stroke: '描边', frame: '形状' }) } : {}),
    ...(hasMask ? { mask: '矢量蒙版' } : {}),
  }
  const previewColor = v.color || ink.fg
  const inks = shapeInks(doc, layer, isNew ? { color: changes.color } : undefined)
  let modified = false,
    gradientDirty = false
  const tabsHtml = `<div class="channelTabs">${Object.entries(tabs)
    .map(([k, label]) => `<button data-section="${k}">${label}</button>`)
    .join('')}</div>`
  const fill = `<section data-area="fill">
    ${v.kind !== 'fill' ? tick('fillEnabled', '启用填充', v.fillEnabled) : ''}
    ${choose('method', '填充类型', paintKinds, method)}
    <div data-paint="color">${color('color', '填充颜色', previewColor)}${inks.html('color', previewColor)}</div>
    <div data-paint="gradient">
      <div class="ramp" title="单击增加色标"></div>
      <div class="row"><button data-full-ramp>渐变编辑器…</button><span class="independentAlpha"></span></div>
      <div class="row"><span>色标</span><small>位置 %　 不透明度 %</small><button data-add title="添加色标">${icon('Plus')}</button></div><div class="stops"></div>
      <div class="vectorGrid">
       ${choose('gStyle', '类型', gradients, g.style || 'linear')}${choose('gMethod', '插值', methods, g.method || 'classic')}
       ${number('gAngle', '角度 °', g.angle ?? 90, -3600, 3600)}${number('gScale', '缩放 %', (g.scale ?? 1) * 100, 1, 10000)}
       ${number('gOffsetX', '偏移 X %', (g.offsetX || 0) * 100, -10000, 10000)}${number('gOffsetY', '偏移 Y %', (g.offsetY || 0) * 100, -10000, 10000)}
      </div>
      <div class="row">${tick('gReverse', '反向', g.reverse)}${tick('gDither', '仿色', g.dither)}${tick('gAlign', '与图层对齐', g.align !== false)}</div>

    </div>
    <div data-paint="pattern">
      ${choose('patternId', '内嵌图案', patterns, v.patternId)}
      <div class="vectorGrid">
        ${number('patternAngle', '角度 °', v.patternAngle || 0, -3600, 3600)}
        ${number('patternScale', '缩放 %', (v.patternScale ?? 1) * 100, 1, 10000)}
        ${number('patternX', '偏移 X', v.patternX ?? 0, -300000, 300000)}
        ${number('patternY', '偏移 Y', v.patternY ?? 0, -300000, 300000)}
      </div>
      ${tick('patternLinked', '与图层链接', v.patternLinked !== false)}
    </div>
  </section>`
  const outline = v.strokeGradient || {}
  const strokeMethod = v.strokeGradient ? 'gradient' : v.strokePatternId ? 'pattern' : 'color'
  const stroke = `<section data-area="stroke">
    ${tick('strokeEnabled', '启用描边', v.strokeEnabled)}
    <div class="vectorGrid">
    ${choose('strokeMethod', '描边类型', paintKinds, strokeMethod)}
    ${number('strokeWidth', '宽度 px', v.strokeWidth || 1, 0, 4096)}
    ${choose('position', '对齐', strokeNames, v.position || 'inside')}
    ${number('strokeOpacity', '不透明 %', (v.strokeOpacity ?? 1) * 100, 0, 100)}
    ${choose('cap', '端点', caps, v.cap || 'butt')}
    ${choose('join', '拐角', joins, v.join || 'miter')}
    </div>
    <div data-stroke-paint="color">
    ${color('strokeColor', '描边颜色', v.strokeColor || ink.bg)}
    ${inks.html('strokeColor', v.strokeColor || ink.bg)}
    </div>
    <div data-stroke-paint="gradient">
      <button type="button" data-stroke-ramp><canvas width="320" height="4"></canvas>渐变编辑器…</button>
      <div class="vectorGrid">
        ${choose('strokeGStyle', '渐变类型', gradients, outline.style || 'linear')}
        ${number('strokeGAngle', '角度 °', outline.angle ?? 90, -3600, 3600)}
        ${number('strokeGScale', '缩放 %', (outline.scale ?? 1) * 100, 1, 10000)}
        ${tick('strokeGAlign', '与图层对齐', outline.align !== false)}
      </div>
      <div class="row">${tick('strokeGReverse', '反向', outline.reverse)}${tick('strokeGDither', '仿色', outline.dither)}</div>
    </div>
    <div data-stroke-paint="pattern">
      ${choose('strokePatternId', '内嵌图案', patterns, v.strokePatternId)}
      <div class="vectorGrid">
        ${number('strokePatternScale', '缩放 %', (v.strokePatternScale ?? 1) * 100, 1, 10000)}
        ${number('strokePatternAngle', '角度 °', v.strokePatternAngle ?? 0, -3600, 3600)}
        ${number('strokePatternX', '偏移 X', v.strokePatternX ?? 0, -300000, 300000)}
        ${number('strokePatternY', '偏移 Y', v.strokePatternY ?? 0, -300000, 300000)}
      </div>
      ${tick('strokePatternLinked', '与图层链接', v.strokePatternLinked !== false)}
    </div>
    ${choose('strokeMode', '描边模式', blendNames, v.strokeMode || 'normal')}
    <div class="note">Photoshop 保留这个选项，描边仍独立绘制。要与下方图层混合，请调整图层混合模式。</div>
    ${dashControls}
    ${choose('dashUnit', '虚线单位', { pixels: '固定像素', width: '线宽倍数' }, v.dashUnit || 'pixels')}
    <label>虚线序列<input type="text" name="dashes" placeholder="实线，或输入 8 4" value="${escape(v.dashes?.join(' '))}"></label>
    ${number('dashOffset', '虚线偏移 px', v.dashOffset ?? 0, -4096, 4096)}
    <div class="note">线段长度与间隔用空格分开。选“线宽倍数”后，两者会随描边宽度变化。偏移始终按像素计算。</div>
   </section>`
  const op = () => {
    const invalid = Array.from(box.querySelectorAll('[data-shape-ink] input')).find(
      (el) => !el.validity.valid && changes[el.closest('[data-shape-ink]').dataset.shapeInk] !== undefined,
    )
    if (invalid)
      throw Error(
        invalid.getAttribute('aria-label') +
          ' 需输入 ' +
          invalid.min +
          ' 到 ' +
          invalid.max +
          ' 之间的数，保留至多两位小数',
      )
    return changes
  }
  const label = maskOnly ? '矢量蒙版' : (shapeLabels[v.kind] || '形状') + (layer ? '属性' : '图层')
  const { box, q } = floating(
    label,
    tabsHtml +
      (maskOnly ? '' : fill + (v.kind === 'fill' ? '' : stroke + controls(v))) +
      (hasMask ? maskSettings(v) : '') +
      live,
    () => {
      if (isNew || modified) apply(op(), label)
    },
    () => paint(),
  )
  box.classList.add('shapePanel')
  inks.connect(box)
  const named = (k) => q('[name="' + k + '"]')
  const get = (k) => named(k).value
  const all = (s) => Array.from(box.querySelectorAll(s))
  const schedule = livePreview(doc, q, paint, op)
  const updateDashes = dashPreview(box, v.centerline || v.paths?.every((p) => p.open))
  const changed = () => {
    modified = true
    schedule()
  }
  const paintStroke = strokePaint({
    box,
    v,
    doc,
    changes,
    ink,
    inks,
    download,
    paint,
    schedule,
    changed: () => {
      updateDashes()
      changed()
    },
  })
  function switchTab(k) {
    for (const e of all('[data-section]')) e.setAttribute('aria-pressed', String(e.dataset.section === k))
    for (const e of all('[data-area]')) e.hidden = e.dataset.area !== k
  }
  all('[data-section]').forEach((el) => (el.onclick = () => switchTab(el.dataset.section)))
  switchTab(tabs[tab] ? tab : Object.keys(tabs)[0])
  function paintVisibility() {
    for (const e of all('[data-paint]')) e.hidden = get('method') !== e.dataset.paint
  }
  function gradient() {
    const order = colors.map((s) => ({ ...s })).sort((a, b) => a.offset - b.offset)
    q('.ramp').style.background =
      'linear-gradient(to right,' +
      order
        .map(
          (s) =>
            s.color +
            Math.round(Math.max(0, Math.min(1, s.opacity)) * 255)
              .toString(16)
              .padStart(2, '0') +
            ' ' +
            s.offset * 100 +
            '%',
        )
        .join(',') +
      ')'
    const values = {
      style: get('gStyle'),
      method: get('gMethod'),
      angle: +get('gAngle'),
      scale: +get('gScale') / 100,
      offsetX: +get('gOffsetX') / 100,
      offsetY: +get('gOffsetY') / 100,
      reverse: named('gReverse').checked,
      align: named('gAlign').checked,
      dither: named('gDither').checked,
    }
    if (fullGradient) {
      for (const k of ['name', 'smoothness', 'aspectRatio'])
        if (fullGradient[k] != null) values[k] = fullGradient[k]
    }
    if (fullGradient?.noise && !gradientDirty) values.noise = fullGradient.noise
    else if (!v.gradient || gradientDirty || fullGradient !== g) {
      values.stops = order
      if (separate && alphaStops) values.opacityStops = alphaStops
    }
    const actual = { ...fullGradient, ...values }
    if (actual.stops) delete actual.noise
    const thumb = document.createElement('canvas')
    thumb.width = 320
    thumb.height = 1
    try {
      rampCanvas(thumb, actual, actual.reverse, doc)
      q('.ramp').style.background =
        'url(' +
        thumb.toDataURL() +
        ') center / 100% 100%,repeating-conic-gradient(#777 0% 25%,#bbb 0% 50%) 0/12px 12px'
    } catch {}
    q('.independentAlpha').textContent = values.noise ? '杂色渐变' : separate ? '独立透明度标记' : ''
    q('.stops').hidden = !!values.noise
    q('[data-add]').disabled = !!values.noise
    return values
  }
  function setPaint() {
    for (const k of [
      'color',
      'patternId',
      'patternScale',
      'patternAngle',
      'patternX',
      'patternY',
      'patternLinked',
      'gradient',
    ])
      delete changes[k]
    const key = get('method')
    if (key === 'color') changes.color = inks.get('color', get('color'))
    else if (key === 'pattern')
      Object.assign(changes, {
        patternId: get('patternId'),
        patternScale: +get('patternScale') / 100,
        patternAngle: +get('patternAngle'),
        patternX: +get('patternX'),
        patternY: +get('patternY'),
        patternLinked: named('patternLinked').checked,
      })
    else changes.gradient = gradient()
    paintVisibility()
    changed()
  }
  function stops() {
    q('.stops').innerHTML = colors
      .map(
        (s, i) =>
          `<div data-stop="${i}"><input type="color" aria-label="色标 ${i + 1}" data-slot="color" value="${s.color}"><input aria-label="位置 ${i + 1}" type="number" data-slot="offset" value="${+(s.offset * 100).toFixed(3)}" min="0" max="100" step="any"><input type="number" aria-label="透明度 ${i + 1}" data-slot="opacity" value="${+(s.opacity * 100).toFixed(3)}" min="0" max="100" step="any"><button title="移除色标" ${colors.length < 3 ? 'disabled' : ''}>${icon('Minus', 14)}</button></div>`,
      )
      .join('')
    for (const el of all('[data-stop]')) {
      const i = +el.dataset.stop
      el.querySelector('button').onclick = () => {
        colors.splice(i, 1)
        stops()
        gradientDirty = true
        setPaint()
      }
    }
    gradient()
  }
  if (!maskOnly) {
    paintVisibility()
    stops()
    const add = (offset) => {
      if (colors.length >= 256) return
      colors.push({ offset, opacity: 1, color: ink.fg, midpoint: 0.5 })
      colors.sort((a, b) => a.offset - b.offset)
      gradientDirty = true
      stops()
      setPaint()
    }
    q('[data-full-ramp]').onclick = () => {
      const now = { ...fullGradient, ...gradient() }
      if (now.stops) delete now.noise
      gradientPanel({
        current: now,
        doc,
        ink,
        download,
        preview(next) {
          if (!next) {
            schedule()
            return
          }
          const t = snapshot(doc),
            o = { ...changes, gradient: next }
          delete o.color
          delete o.patternId
          delete o.patternScale
          delete o.patternAngle
          delete o.patternX
          delete o.patternY
          delete o.patternLinked
          applyOperation(t, o)
          paint(t)
        },
        save(next) {
          fullGradient = next
          gradientDirty = false
          named('gMethod').value = next.method || 'classic'
          alphaStops = next.opacityStops?.map((s) => ({ ...s })) || null
          if (next.stops)
            colors = next.stops.map((s) => ({
              ...s,
              opacity: alphaStops?.find((a) => Math.abs(a.offset - s.offset) < 1e-4)?.opacity ?? 1,
            }))
          separate = independent()
          stops()
          setPaint()
        },
        cancel: schedule,
      })
    }
    q('[data-add]').onclick = () => add(0.5)
    q('.ramp').onclick = (e) =>
      fullGradient?.noise && !gradientDirty
        ? q('[data-full-ramp]').click()
        : add(+(e.offsetX / e.target.clientWidth).toFixed(3))
  }
  box.oninput = (e) => {
    const el = e.target,
      k = el.closest('[data-shape-ink]')?.dataset.shapeInk || el.name
    if (k === 'live') return
    const section = el.closest('[data-area]')?.dataset.area
    if (!section) return
    if (el.dataset.slot) {
      colors[+el.parentElement.dataset.stop][el.dataset.slot] =
        el.type === 'color' ? el.value : +el.value / 100
      const stop = colors[+el.parentElement.dataset.stop]
      if (el.dataset.slot === 'color') {
        delete stop.type
        delete stop.nativeColor
      }
      if (separate && el.dataset.slot === 'opacity') {
        const marker = alphaStops.find((a) => Math.abs(a.offset - stop.offset) < 1e-4)
        if (marker) marker.opacity = stop.opacity
        else alphaStops.push({ offset: stop.offset, opacity: stop.opacity, midpoint: 0.5 })
      }
      gradientDirty = true
      return setPaint()
    }
    if (k === 'component') {
      named('operation').value = v.paths[+el.value].operation || 'combine'
      return
    }
    if (k === 'operation') changes.component = +get('component')
    if (k === 'together') return
    if (section === 'fill' && k !== 'fillEnabled') return setPaint()
    if (section === 'stroke' && k !== 'strokeEnabled') {
      changes.strokeEnabled = named('strokeEnabled').checked = k !== 'strokeWidth' || +el.value > 0
      if (!v.strokeEnabled && k !== 'strokeWidth') changes.strokeWidth = +get('strokeWidth')
      if (paintStroke(k)) {
        updateDashes()
        return changed()
      }
    }
    if (k.startsWith('radius')) {
      if (named('together').checked) for (let i = 0; i < 4; i++) named('radius' + i).value = el.value
      changes.radius = [0, 1, 2, 3].map((i) => +get('radius' + i))
    } else if (k === 'dashes' || k === 'dashUnit') {
      const values = parseDashes(get('dashes'))
      changes.dashUnit = get('dashUnit')
      if (k === 'dashUnit' && values.every(Number.isFinite)) {
        named('dashes').value = convertDashes(values, +get('strokeWidth'), changes.dashUnit).join(' ')
      }
      changes.dashes = parseDashes(get('dashes'))
    } else if (['density', 'strokeOpacity', 'ratio'].includes(k)) changes[k] = +el.value / 100
    else changes[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? +el.value : el.value
    if (section === 'stroke') updateDashes()
    changed()
  }
  if (isNew) schedule()
}
