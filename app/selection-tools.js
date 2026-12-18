import { componentNames } from '../core/channels.js'
import { rememberRequest } from '../core/references.js'
import { prepareSubject } from '../core/subject.js'
import { objectFinder } from './object-finder.js'
import { matchPicker, samplePicker } from './wand-options.js'
import { selectionTask, recognitionEngines } from './subject-provider.js'
import { userMask } from '../core/user-mask.js'
import { freeTransform } from './free-transform.js'
import { rectangleQuad } from '../core/projective.js'
import { check } from '../core/surface.js'
import { selectionWeight, describeSelection } from '../core/selection-mask.js'
import { boundaryLoops, simplifyLine } from '../core/selection-shape.js'
import { selectionOverlay } from '../core/selection-preview.js'
import { refineDialog } from './selection-panel.js'
import { displayKey, btn, $, options, showDialog, field, choose, line, toast, warn, escape } from './ui.js'
import { icon } from './icons.js'

export const selectionTools = ['select', 'lasso', 'wand']
const variants = {
  select: { rectangle: '矩形选框', ellipse: '椭圆选框', row: '单行选框', column: '单列选框' },
  lasso: { lasso: '套索', polygon: '多边形套索', magnetic: '磁性套索' },
  wand: { wand: '魔棒', quick: '快速选择', object: '对象选择' },
}
const titles = {
  ...variants.select,
  ...variants.lasso,
  ...variants.wand,
  all: '全选',
  none: '取消选择',
  reselect: '重新选择',
  invert: '反向选择',
  subject: '选择主体',
  people: '选择人物',
  sky: '选择天空',
  grow: '扩大选取',
  similar: '选取相似',
  match: '相似颜色预览',
  smooth: '平滑',
  feather: '羽化',
  expand: '扩展',
  contract: '收缩',
  border: '边界',
  mask: '载入图层蒙版',
  transparency: '载入图层透明度',
  filterMask: '载入滤镜蒙版',
  path: '路径转选区',
  vector: '矢量蒙版转选区',
  channel: '载入通道',
  component: '载入分量',
  luminance: '载入亮度',
  transform: '变换选区',
  brush: '快速蒙版',
}
const kinds = { select: 'rectangle', lasso: 'lasso', wand: 'wand' }
const glyphs = {
  rectangle: 'SquareDashed',
  ellipse: 'CircleDashed',
  row: 'ScanLine',
  column: 'ScanLine',
  lasso: 'Lasso',
  polygon: 'LassoSelect',
  magnetic: 'Magnet',
  wand: 'Wand',
  quick: 'Paintbrush',
  object: 'SquareDashedMousePointer',
}
const modeNames = {
  replace: '新选区',
  add: '添加到选区 ⇧',
  subtract: '从选区减去 ⌥',
  intersect: '与选区交叉 ⇧⌥',
}
const modeGlyph = { replace: 'Square', add: 'SquarePlus', subtract: 'SquareMinus', intersect: 'Blend' }
const pathFor = (points) => (points.length ? 'M' + points.map((p) => p.slice(0, 2).join(' ')).join('L') : '')
const keys = Object.keys
function pathMarkup(d) {
  return d ? '<path class="rim" d="' + d + '"/><path class="ants" d="' + d + '"/>' : ''
}
const outlineCache = new WeakMap()
function outline(s) {
  if (!s) return ''
  if (outlineCache.has(s)) return outlineCache.get(s)
  let result
  try {
    const loops = boundaryLoops(s, 140000)
    result = pathMarkup(loops.map((points) => pathFor(points) + 'Z').join(''))
  } catch {
    result = ''
  }
  outlineCache.set(s, result)
  return result
}
export function selectionToolsUI(host) {
  const { tab, tool, context, apply, active, viewport, point, cmd, brushSize, ink } = host
  let pending = null
  const finder = objectFinder(host)
  const config = {
    mode: 'replace',
    antialias: true,
    feather: 0,
    merged: true,
    engine: 'auto',
    target: 'object',
    hints: true,
    tolerance: 32,
    colorMatch: 'photoshop',
    sampleSize: 1,
    contiguous: true,
    size: 32,
    radius: 10,
    contrast: 12,
    opacity: 0.5,
    color: '#ff2647',
  }
  const svg = $('#ants'),
    draft = $('#selectDraft'),
    tint = $('#selectionTint')
  let gesture = null,
    poly = null,
    lastTint = null
  function kind() {
    return kinds[tool()]
  }
  function isSelecting() {
    return selectionTools.includes(tool())
  }
  function mode(e, quick = false) {
    if (e.shiftKey && e.altKey) return 'intersect'
    if (e.altKey) return 'subtract'
    if (e.shiftKey && tab().selection) return 'add'
    if (quick && tab().selection && config.mode === 'replace') return 'add'
    return config.mode
  }
  function updateFinder() {
    const enabled = config.hints && isSelecting() && kind() === 'object'
    finder.update(tab(), enabled ? active() : null, enabled, config)
  }
  function draw() {
    updateFinder()
    const t = tab(),
      s = t.selection,
      doc = t.doc
    const view = '0 0 ' + doc.width + ' ' + doc.height
    for (const el of [svg, draft]) el.setAttribute('viewBox', view)
    const markup = t.quickMask || !s ? '' : outline(s)
    if (svg._markup !== markup) {
      svg.innerHTML = markup
      svg._markup = markup
    }
    const faded = !!s && !markup && !t.quickMask
    if (t.quickMask || faded) {
      if (
        !lastTint ||
        lastTint.s !== s ||
        lastTint.t !== t ||
        lastTint.color !== config.color ||
        lastTint.opacity !== config.opacity ||
        lastTint.quick !== !!t.quickMask
      ) {
        const canvas = selectionOverlay(doc, s, {
          color: config.color,
          opacity: config.opacity,
          invert: faded,
        })
        tint.width = doc.width
        tint.height = doc.height
        tint.getContext('2d').drawImage(canvas, 0, 0)
        lastTint = { t, s, color: config.color, opacity: config.opacity, quick: !!t.quickMask }
      }
      tint.hidden = false
    } else {
      if (!tint.hidden) {
        tint.hidden = true
        tint.width = tint.height = 1
      }
      lastTint = null
    }
    $('#quickMode').classList.toggle('pressed', !!t.quickMask)
    if (s) {
      const status = $('#selStatus')
      status.hidden = false
      status.textContent = s.width + ' × ' + s.height
      status.title =
        (faded ? '轮廓较复杂或低于 50% 覆盖，正在使用着色预览。' : '选区范围　') +
        s.x +
        ', ' +
        s.y +
        ' · ' + status.textContent + ' px · 点击进入选择并遮住'
    } else $('#selStatus').hidden = true
  }
  function toolbar() {
    const group = tool(),
      k = kind()
    const num = (name, label, min, max, step = 1) =>
      `<label>${label} <input type="number" data-sel="${name}" value="${config[name]}" min="${min}" max="${max}" step="${step}"></label>`
    const flag = (name, label) =>
      `<label><input type="checkbox" data-sel="${name}" ${config[name] ? 'checked' : ''}>${label}</label>`
    return (
      `<select data-sel="kind" aria-label="选择工具">${options(variants[group], k)}</select><div class="selModes">${keys(
        modeNames,
      )
        .map((m) =>
          btn(
            'selMode:' + m,
            modeGlyph[m],
            modeNames[m],
            '',
            15,
            'aria-pressed="' + (m === config.mode) + '"',
          ),
        )
        .join('')}</div>` +
      (k === 'wand'
        ? samplePicker(config.sampleSize) +
          matchPicker(tab().doc, 'sel', config.colorMatch) +
          num('tolerance', '容差', 0, 255) +
          flag('contiguous', '连续')
        : k === 'quick'
          ? num('size', '大小', 1, 4096)
          : k === 'magnetic'
            ? num('radius', '宽度', 1, 128) + num('contrast', '对比度', 0, 100)
            : num('feather', '羽化', 0, 1000, 0.1)) +
      (!['row', 'column', 'rectangle', 'quick', 'object'].includes(k) ? flag('antialias', '消除锯齿') : '') +
      (k === 'object'
        ? btn('sel:finder', null, '点击候选框选择对象', '查找对象') +
          '<select data-sel="target" aria-label="框选目标">' +
          options({ object: '对象', people: '人物' }, config.target) +
          '</select>' +
          '<select data-sel="engine" aria-label="识别方式">' +
          options(
            config.target === 'people'
              ? Object.fromEntries(['auto', 'offline', 'quick'].map((k) => [k, recognitionEngines[k]]))
              : { ...recognitionEngines, photocraft: '智能框选 · PhotoCraft' },
            config.engine,
          ) +
          '</select>'
        : '') +
      (group === 'wand' || k === 'magnetic' ? flag('merged', '对所有图层取样') : '') +
      line +
      btn('sel:subject', null, '选择主体', '选择主体') +
      btn('sel:refine', null, '选择并遮住 ⌥⌘R', '选择并遮住…') +
      (tab().selection
        ? btn('mask', 'SquareSplitVertical', '从选区建立图层蒙版', '建立蒙版')
        : btn('selectAll', null, '全选', '全选'))
    )
  }
  function bind() {
    updateFinder()
    if (isSelecting()) $('#currentTool').innerHTML = icon(glyphs[kind()], 18) + titles[kind()] + '工具'
    for (const [group, k] of Object.entries(kinds)) {
      const b = $('#tools [data-action=tool-' + group + ']')
      b.title =
        titles[k] +
        '工具　' +
        displayKey('selTool:' + k, { select: 'M', lasso: 'L', wand: 'W' }[group]) +
        ' · 右键切换'
      b.setAttribute('aria-label', b.title)
      b.innerHTML = icon(glyphs[k], 19)
      b.classList.add('variantTool')
      b.oncontextmenu = (e) => {
        e.preventDefault()
        host.popup('tool:' + group, null, e.clientX, e.clientY)
      }
    }
    document.querySelectorAll('#context [data-sel]').forEach((el) => {
      const key = el.dataset.sel
      el.onchange = () => {
        if (key === 'kind') {
          setKind(el.value)
          return
        }
        if (key === 'sampleSize') config.sampleSize = Number(el.value)
        else if (key === 'engine' || key === 'target' || key === 'colorMatch') {
          config[key] = el.value
          if (key === 'target') {
            if (config.target === 'people' && ['local', 'vision', 'photocraft'].includes(config.engine))
              config.engine = 'auto'
            setKind(kind())
          }
        } else if (el.type === 'checkbox') {
          config[key] = el.checked
          if (key === 'merged') updateFinder()
        } else {
          let v = Number(el.value)
          if (el.step === '1') v = Math.round(v)
          config[key] = Math.max(+el.min, Math.min(+el.max, v))
          el.value = String(config[key])
        }
      }
    })
  }
  function setKind(value) {
    const group = selectionTools.find((g) => Object.hasOwn(variants[g], value))
    check(group, '未知选择工具')
    kinds[group] = value
    cmd('tool-' + group)
  }
  function cancel() {
    const used = !!(poly || gesture)
    poly = gesture = null
    draft.innerHTML = ''
    return used
  }
  function commit(op, label = titles[op.kind]) {
    const t = tab()
    if (op.kind === 'none' && !t.selection) return
    apply({ op: 'select', ...op }, label || '选区')
    if (t.selection?.mask && describeSelection(t.selection).maximum < 128)
      toast('选区覆盖均低于 50%，已着色显示。')
  }
  async function subject(op, remove = false) {
    const t = tab(),
      d = t.doc,
      l = active()
    if (pending) throw Error('请等待当前识别完成')
    const job = (pending = selectionTask())
    const status = setTimeout(() => {
      if (job === pending)
        toast(op.kind === 'people' ? '正在识别人物…  按 Esc 取消' : '正在识别主体…  按 Esc 取消')
    }, 230)
    try {
      const request = {
        op: 'select',
        engine:
          (op.kind !== 'object' && config.engine === 'photocraft') ||
          (op.kind === 'people' && (config.engine === 'local' || (config.engine === 'vision' && op.width)))
            ? 'auto'
            : config.engine,
        ...op,
      }
      const prepared = rememberRequest(await prepareSubject(d, request, l, job), request)
      if (job.obsolete) return
      check(tab() === t && d === t.doc && l === active(), '目标已变化，未修改当前文档')
      if (remove) apply([prepared, { op: 'maskFromSelection', id: l.id }], '移除背景')
      else commit(prepared, op.invert ? '选择背景' : titles[op.kind])
      if (prepared.sourceEngine === 'vision') toast('已使用本机 Vision，可在“选择并遮住”中修整边缘。')
      else if (['quick', 'offline'].includes(prepared.sourceEngine))
        toast('已在本机完成识别，可在“选择并遮住”中修整边缘。')
      else if (prepared.fallback) toast('未能识别前景，已改用颜色分割。')
    } catch (error) {
      if (!job.obsolete) throw error
    } finally {
      clearTimeout(status)
      if (job === pending) pending = null
    }
  }
  function sampled(k, extra = {}) {
    return { kind: k, id: tab().id, merged: config.merged, antialias: config.antialias, ...extra }
  }
  function completePoly() {
    const p = poly
    cancel()
    if (!p || p.points.length < 3) return
    commit(
      sampled(p.kind, {
        points: p.points,
        mode: p.mode,
        feather: config.feather,
        radius: config.radius,
        contrast: config.contrast,
      }),
    )
  }
  function polyLine(p) {
    if (!poly) return
    const d = pathFor([...poly.points, p])
    draft.innerHTML = pathMarkup(d)
  }
  function start(e, k, x, y) {
    const t = tab(),
      doc = t.doc
    const mask = t.quickMask && host.pens.enabled(k)
    if (!mask && !selectionTools.includes(k)) return false
    const type = mask ? 'brush' : kind(),
      m = mode(e, type === 'quick')
    const point = [x, y]
    if (type === 'polygon') {
      if (!poly) poly = { kind: type, points: [], mode: m }
      const first = poly.points[0]
      if (poly.points.length >= 3 && (e.detail > 1 || Math.hypot(x - first[0], y - first[1]) * t.zoom < 7)) {
        completePoly()
        return true
      }
      if (!poly.points.length || poly.points.at(-1).join(',') !== point.join(',')) poly.points.push(point)
      polyLine(point)
      return true
    }
    if (['wand', 'row', 'column'].includes(type)) {
      commit(
        sampled(type, {
          x,
          y,
          mode: m,
          tolerance: config.tolerance,
          contiguous: config.contiguous,
          ...(type === 'wand' ? { colorMatch: config.colorMatch, sampleSize: config.sampleSize } : {}),
          feather: config.feather,
        }),
      )
      return true
    }
    const move =
      !mask &&
      ['rectangle', 'ellipse', 'lasso'].includes(type) &&
      m === 'replace' &&
      t.selection &&
      selectionWeight(t.selection, x, y) >= 128 &&
      !e.altKey &&
      !e.shiftKey
    viewport.setPointerCapture(e.pointerId)
    const action = mask
      ? k === 'erase'
        ? 'add'
        : ink.fg.toLowerCase() === '#ffffff'
          ? 'add'
          : 'subtract'
      : m
    gesture = {
      pid: e.pointerId,
      type: move ? 'translate' : type,
      x,
      y,
      pt: point,
      points: [mask ? host.pens.stylus(e, x, y) : point],
      brush: mask ? host.pens.settings(k) : undefined,
      started: e.timeStamp,
      mode: action,
      lock: e.shiftKey && !t.selection,
      wasShift: e.shiftKey,
      size: mask ? brushSize() : config.size,
    }
    return true
  }
  function move(e) {
    if (!gesture && !poly) return false
    let [x, y] = point(e)
    const t = tab(),
      a = gesture
    x = Math.max(0, Math.min(t.doc.width, x))
    y = Math.max(0, Math.min(t.doc.height, y))
    if (poly) {
      polyLine([x, y])
      return true
    }
    if (a.pid !== e.pointerId) return true
    a.pt = [x, y]
    if (a.type === 'translate') {
      draft.innerHTML =
        '<g transform="translate(' + (x - a.x) + ' ' + (y - a.y) + ')">' + outline(t.selection) + '</g>'
    } else if (['lasso', 'magnetic', 'quick', 'brush'].includes(a.type)) {
      if (a.points.at(-1)[0] !== x || a.points.at(-1)[1] !== y)
        a.points.push(a.brush ? host.pens.stylus(e, x, y, e.timeStamp - a.started) : [x, y])
      const brush = ['quick', 'brush'].includes(a.type)
      const d = pathFor(a.points)
      draft.innerHTML = brush
        ? `<path d="${d}" style="stroke:${a.mode === 'subtract' ? '#ff5050' : '#6ff4c6'};stroke-width:${a.size};opacity:.55;stroke-linecap:round;stroke-linejoin:round;vector-effect:none"/>`
        : pathMarkup(d + 'Z')
    } else {
      const dx = x - a.x,
        dy = y - a.y
      if (a.lock || (e.shiftKey && !a.wasShift)) {
        const side = Math.max(Math.abs(dx), Math.abs(dy))
        x = a.x + Math.sign(dx || 1) * side
        y = a.y + Math.sign(dy || 1) * side
      }
      const box = {
        x: Math.min(x, a.x),
        y: Math.min(y, a.y),
        width: Math.abs(x - a.x),
        height: Math.abs(y - a.y),
      }
      a.box = box
      const { x: left, y: top, width: w, height: h } = box
      draft.innerHTML = pathMarkup(
        a.type === 'ellipse'
          ? `M${left} ${top + h / 2}a${w / 2} ${h / 2} 0 1 0 ${w} 0a${w / 2} ${h / 2} 0 1 0 ${-w} 0`
          : `M${left} ${top}h${w}v${h}h${-w}Z`,
      )
    }
    return true
  }
  function end(e) {
    if (!gesture || gesture.pid !== e.pointerId) return false
    const a = gesture
    if (e.type !== 'pointercancel') move(e)
    cancel()
    if (viewport.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId)
    if (e.type === 'pointercancel') return true
    const { type, mode, points, box, size } = a,
      opts = { mode, feather: config.feather }
    if (type === 'translate') {
      const dx = a.pt[0] - a.x,
        dy = a.pt[1] - a.y
      if (dx || dy) commit({ kind: 'transform', matrix: [1, 0, 0, 1, dx, dy] })
    } else if (type === 'brush' || type === 'quick') {
      commit(sampled(type, { mode, size, points, brush: a.brush, allowEmpty: type === 'brush' }))
    } else if (type === 'lasso' || type === 'magnetic') {
      if (points.length >= 3)
        commit(
          sampled(type, {
            ...opts,
            points: type === 'magnetic' ? simplifyLine(points, 2.5) : points,
            radius: config.radius,
            contrast: config.contrast,
          }),
        )
      else if (mode === 'replace') commit({ kind: 'none' })
    } else if (type === 'object' && (!box || (box.width * tab().zoom <= 3 && box.height * tab().zoom <= 3))) {
      subject(sampled(config.target, { x: a.x, y: a.y, ...opts })).catch(warn)
    } else if (box && box.width && box.height) {
      const op = sampled(type, { ...box, ...opts })
      if (type === 'object') subject({ ...op, kind: config.target }).catch(warn)
      else commit(op)
    } else if (mode === 'replace') commit({ kind: 'none' })
    return true
  }

  function toggleQuick() {
    const t = tab()
    if (!t.quickMask) {
      const returning = tool(),
        previous = t.selection
      if (!t.selection) commit({ kind: 'all' }, '进入快速蒙版')
      t.quickMask = { returning, previous }
      cmd('tool-brush')
      toast('快速蒙版 · 画笔隐藏，橡皮擦显示，Q 返回选区')
    } else {
      const { returning, previous } = t.quickMask
      t.quickMask = null
      if (!t.selection) toast('蒙版全部被遮住，当前没有活动选区。')
      if (
        !previous &&
        t.selection &&
        !t.selection.mask &&
        t.selection.width === t.doc.width &&
        t.selection.height === t.doc.height
      )
        commit({ kind: 'none' })
      cmd('tool-' + returning)
    }
    draw()
  }
  function loadDialog() {
    const doc = tab().doc,
      l = active()
    const choices = {}
    if (l.canvas || l.vectorMask || l.children) choices.transparency = '当前图层透明度'
    if (userMask(l)) choices.mask = '当前图层蒙版'
    if (l.vectorMask) choices.vector = '当前矢量蒙版'
    if (l.filterPixels) choices.filterMask = '智能滤镜蒙版'
    for (const [i, v] of (doc.plates || []).entries()) choices['channel:' + i] = '通道 · ' + v.name
    choices.luminance = '合成亮度'
    for (const [i, v] of (componentNames[doc.mode] || []).entries()) choices['component:' + i] = '分量 · ' + v
    if (doc.workPath) choices['path:-1'] = '工作路径'
    for (const [i, v] of (doc.savedPaths || []).entries()) choices['path:' + i] = '路径 · ' + v.name
    check(keys(choices).length, '没有可以载入的通道或路径')
    showDialog(
      '载入选区',
      choose('来源', 'src', choices, keys(choices)[0]) +
        choose('操作', 'mode', modeNames, 'replace') +
        '<label><input type="checkbox" name="invert">反相</label>',
      '载入',
      (v) => {
        const [key, i] = v.src.split(':')
        commit({ kind: key, index: i != null ? +i : undefined, id: l.id, mode: v.mode, invert: !!v.invert })
      },
    )
  }
  function command(k) {
    const t = tab(),
      s = t.selection,
      d = t.doc
    if (k === 'finder') {
      config.hints = !config.hints
      updateFinder()
      return
    }
    if (k === 'quickMask') return toggleQuick()
    if (k === 'quickOptions')
      return showDialog(
        '快速蒙版选项',
        field('叠加颜色', 'color', config.color, 'color') +
          field('不透明度 %', 'opacity', config.opacity * 100, 'number', 'min="1" max="100"'),
        '确定',
        (v) => {
          config.color = v.color
          config.opacity = +v.opacity / 100
          draw()
        },
      )
    if (k === 'load') return loadDialog()
    if (k === 'save') {
      check(s, '请先建立选区')
      return showDialog(
        '存储选区',
        field(
          '通道名称',
          'name',
          'Alpha ' + ((d.plates?.length || 0) + 1),
          'text',
          'maxlength="255" autofocus',
        ),
        '存储',
        (v) => apply({ op: 'saveSelection', name: v.name }, '存储选区'),
      )
    }
    if (k === 'pathOut') {
      check(s, '请先建立选区')
      return showDialog(
        '从选区建立工作路径',
        field('容差（像素）', 'tolerance', 1, 'number', 'min="0" max="32" step="0.1" autofocus'),
        '建立',
        (v) => {
          apply({ op: 'selectionToPath', tolerance: +v.tolerance }, '从选区建立工作路径')
          t.pathFocus = -1
          host.paths()
        },
      )
    }
    if (k === 'transform') {
      check(s, '请先建立选区')
      return freeTransform({
        tab: t,
        layer: {},
        paper: host.paper,
        viewport,
        initial: rectangleQuad(s.x, s.y, s.width, s.height),
        command: (quad) => ({ op: 'select', kind: 'transform', quad }),
        apply: (op) => commit(op),
        paint: (copy) => {
          if (!copy) {
            draft.innerHTML = ''
            draw()
            return
          }
          svg.innerHTML = ''
          svg._markup = ''
          draft.innerHTML = outline(copy.selection)
        },
      })
    }
    if (k === 'match') check(s, '请先建立选区，再预览相似颜色')
    if (k === 'colorRange' || k === 'refine' || k === 'match') return refineDialog(host, k, config)
    if (k === 'grow' || k === 'similar')
      return commit(sampled(k, { tolerance: config.tolerance, colorMatch: config.colorMatch }))
    if (k === 'copy' || k === 'copyMerged' || k === 'cut') {
      check(s, '请先建立选区')
      return apply(
        [
          { op: 'layerViaSelection', id: t.id, merged: k === 'copyMerged', cut: k === 'cut' },
          { op: 'select', kind: 'none' },
        ],
        k === 'cut' ? '通过剪切的图层' : '通过拷贝的图层',
      )
    }
    if (['expand', 'smooth', 'border', 'contract', 'feather'].includes(k)) {
      check(s, '请先建立选区')
      const soft = k === 'feather'
      return showDialog(
        titles[k] + '选区',
        field(
          k === 'border' ? '宽度（像素）' : '半径（像素）',
          'radius',
          soft ? 4 : 2,
          'number',
          'min="' + (soft ? 0.1 : 1) + '" max="1000" step="' + (soft ? 0.1 : 1) + '" autofocus',
        ) + '<label><input type="checkbox" name="edges">效果作用于画布边缘</label>',
        '确定',
        (v) => commit({ kind: k, radius: +v.radius, edges: !!v.edges }),
      )
    }
    if (k === 'none' && t.quickMask) {
      t.quickMask = null
      context()
    }
    if (k === 'background') return subject(sampled('subject', { invert: true }))
    if (k === 'subject' || k === 'people') return subject(sampled(k))
    if (k === 'removeBackground') {
      check(!userMask(active()), '图层已有蒙版，可以使用“选择并遮住”输出到新图层。')
      return subject(sampled('subject'), true)
    }
    return commit(sampled(k, { tolerance: config.tolerance }))
  }
  function keyboard(e) {
    const key = e.key.toLowerCase(),
      meta = e.metaKey || e.ctrlKey
    if (key === 'escape' && pending) {
      pending.cancel()
      pending = null
      toast('已取消识别，保留原选区。')
      return true
    }
    if (poly) {
      if (key === 'enter') completePoly()
      else if (key === 'escape') cancel()
      else if (['backspace', 'delete'].includes(key)) {
        poly.points.pop()
        if (poly.points.length) polyLine(poly.points.at(-1))
        else cancel()
      } else return false
      return true
    }
    if (gesture && key === 'escape') return cancel()
    if (meta) {
      if (e.shiftKey && key === 'j') {
        command('cut')
        return true
      }
      if (e.shiftKey && !e.altKey && key === 'i') {
        command('invert')
        return true
      }
      if (e.shiftKey && key === 'd') {
        command('reselect')
        return true
      }
      if (e.altKey && e.code === 'KeyR') {
        command('refine')
        return true
      }
      return false
    }
    if (e.shiftKey && key === 'f6') {
      command('feather')
      return true
    }
    if (key === 'q') {
      toggleQuick()
      return true
    }
    if (e.shiftKey && ['m', 'l', 'w'].includes(key)) {
      const group = { m: 'select', l: 'lasso', w: 'wand' }[key],
        list = keys(variants[group])
      setKind(list[(list.indexOf(kinds[group]) + 1) % list.length])
      return true
    }
    if (isSelecting() && tab().selection && key.startsWith('arrow')) {
      const step = e.shiftKey ? 10 : 1,
        dx = ({ arrowleft: -1, arrowright: 1 }[key] || 0) * step,
        dy = ({ arrowup: -1, arrowdown: 1 }[key] || 0) * step
      commit({ kind: 'transform', matrix: [1, 0, 0, 1, dx, dy] }, '移动选区')
      return true
    }
    if (kind() === 'quick' && (key === '[' || key === ']')) {
      config.size = Math.min(4096, Math.max(1, config.size + (key === '[' ? -4 : 4)))
      context()
      return true
    }
    return false
  }
  function shortcut(e) {
    if (!(e.ctrlKey || e.metaKey)) return false
    const th = e.target.closest('.thumb,.fxMask')
    if (!th) return false
    const row = th.closest('.layer')
    const fx = th.closest('.fxMask')
    if (fx) {
      commit({ kind: 'filterMask', id: Number(fx.dataset.action.split(':')[1]), mode: mode(e) })
      return true
    }
    const channel = th.closest('[data-action^="channel-view-"]')
    if (channel) {
      const key = channel.dataset.action.slice('channel-view-'.length)
      commit({
        kind: key ? (key[0] === 'a' ? 'channel' : 'component') : 'luminance',
        index: Number(key.slice(1)),
        mode: mode(e),
      })
      return true
    }
    if (!row) return false
    commit({
      kind: th.classList.contains('mask') ? 'mask' : 'transparency',
      id: +row.dataset.id,
      mode: mode(e),
    })
    return true
  }
  $('#quickMode').oncontextmenu = (e) => {
    e.preventDefault()
    command('quickOptions')
  }
  return {
    draw,
    toolbar,
    bind,
    start,
    move,
    end,
    cancel,
    keyboard,
    shortcut,
    command,
    setKind,
    kind,
    handling: () => !!(gesture || poly),
    isSelecting,
    setMode: (m) => {
      config.mode = m
      context()
    },
    quickBar: () =>
      line +
      '<b>快速蒙版</b>' +
      btn('sel:quickOptions', 'SlidersHorizontal', '快速蒙版选项') +
      btn('sel:quickMask', null, '退出快速蒙版 Q', '回到选区'),
    completePoly,
  }
}
