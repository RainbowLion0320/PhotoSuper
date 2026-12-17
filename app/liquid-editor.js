import { floating } from './adjust.js'
import { icon } from './icons.js'
import { choose, escape } from './ui.js'
import { linkedCanvas } from './linked-canvas.js'
import { faceOptions, faceMarkup } from './liquid-faces.js'
import { liquidSurface } from './liquid-surface.js'
import { check, surface } from '../core/surface.js'
import { smartFilterInput } from '../core/smart.js'
import { applyLiveFilters, distortionBox } from '../core/smart-filter.js'
import { applyOperation, locate, snapshot, renderDocument } from '../core/document.js'
import { userMask } from '../core/user-mask.js'
import { blendNames } from '../core/blend.js'
import { freezeMask, sourceMesh, liquidBounds } from '../core/distort.js'
import { gridSize, writeMesh, scaledMesh } from '../core/liquify-mesh.js'
import { liquidState, liquidKeys, liquidTools, liquidStep, paintLiquify } from '../core/liquify-brush.js'

const tools = { ...liquidTools, face: '人脸工具' }
const keys = { ...liquidKeys, face: 'A' }
const glyph = {
  face: 'Smile',
  forward: 'ArrowUpLeft',
  reconstruct: 'RotateCcw',
  smooth: 'Waves',
  twirl: 'Orbit',
  pucker: 'Shrink',
  bloat: 'Expand',
  pushLeft: 'MoveLeft',
  freeze: 'Snowflake',
  thaw: 'Eraser',
}
const button = (k, label, ic) =>
  `<button data-act="${k}" title="${label}">${ic ? icon(ic, 15) : ''}${label}</button>`
const flag = (name, label, value = false) =>
  `<label><input name="${name}" type="checkbox" ${value ? 'checked' : ''}>${label}</label>`
const range = (k, title, value, min = 0, max = 100) =>
  `<label class="repairRange">${title}<input name="${k}" type="range" min="${min}" max="${max}" value="${value}"><input data-n="${k}" aria-label="${title}数值" type="number" min="${min}" max="${max}" value="${value}"></label>`
const hints = {
  face: '选择一张脸，拖动控制点或调节右侧参数',
  forward: '按住并沿目标方向拖动',
  reconstruct: '恢复笔刷下的原始图像',
  smooth: '减弱局部形变的突变',
  twirl: '按住持续旋转 · Alt 反向',
  pucker: '按住收拢 · Alt 膨胀',
  bloat: '按住膨胀 · Alt 收拢',
  pushLeft: '向上拖动时左推 · Alt 反向',
  freeze: '红色标记保护范围 · Alt 解冻',
  thaw: '擦去保护范围 · Alt 冻结',
}
function gridLines(ctx, state, view, amount, spacing) {
  const { mesh, sx, sy } = state,
    { values, cols, rows } = mesh
  const pitch = Math.max(1, Math.round(Math.max(+spacing, 6 / view.zoom) / sx))
  ctx.beginPath()
  function point(x, y, first) {
    const k = (y * cols + x) * 2
    const px = (x + 0.5 + values[k] * amount) * sx,
      py = (y + 0.5 + values[k + 1] * amount) * sy
    if (first) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  const skip = Math.max(1, Math.floor(pitch / 4))
  for (let y = 0; y < rows; y += pitch) for (let x = 0; x < cols; x += skip) point(x, y, !x)
  for (let x = 0; x < cols; x += pitch) for (let y = 0; y < rows; y += skip) point(x, y, !y)
  ctx.strokeStyle = '#04080aaa'
  ctx.lineWidth = 1.6 / view.zoom
  ctx.stroke()
  ctx.strokeStyle = '#c4f4ffff'
  ctx.lineWidth = 0.68 / view.zoom
  ctx.stroke()
}
function overlay(state) {
  const { mesh, frozen } = state
  if (!frozen.some(Boolean)) return
  const c = surface(mesh.cols, mesh.rows),
    g = c.getContext('2d'),
    a = g.createImageData(c.width, c.height)
  for (let i = 0, j = 0; i < frozen.length; i++, j += 4) {
    a.data[j] = 254
    a.data[j + 1] = 44
    a.data[j + 2] = 69
    a.data[j + 3] = frozen[i] * 0.62
  }
  g.putImageData(a, 0, 0)
  return c
}
function liquidBackground(l, d, canvas, index) {
  let image = l
  if (l.placedLayer) {
    image = smartFilterInput(d, l, canvas)
    const below = l.placedLayer.filter?.list.slice(index == null ? 0 : index + 1)
    if (below?.length)
      image = applyLiveFilters(d, image, { enabled: true, list: below, maskEnabled: false }, l)
  } else if (l.type !== 'pixel') {
    const temp = snapshot(d)
    const id = applyOperation(temp, { op: 'convertSmart', id: l.id })
    image = smartFilterInput(temp, locate(temp, id).l)
  }
  const frame = distortionBox(d, image)
  const { x, y, w, h } = frame
  const source = surface(w, h),
    ctx = source.getContext('2d')
  ctx.drawImage(image.canvas, image.left - x, image.top - y)
  const bounds = liquidBounds(image, frame)
  return { frame, source, bounds }
}
function liquidOperation(tab, l, index, canvas, data, opts) {
  const doc = tab.doc,
    smart = !!l.placedLayer,
    editing = index != null
  const op = { id: l.id, kind: 'liquify', meshData: data, opacity: opts.opacity, blendMode: opts.mode }
  if (!smart && !opts.convert) return [{ ...op, op: 'pixelFilter', selection: tab.selection }]
  if (smart)
    return [
      {
        ...op,
        op: 'smartFilter',
        canvas,
        ...(editing ? { action: 'update', index, enabled: opts.enabled } : { selection: tab.selection }),
      },
    ]
  const conversion = { op: 'convertSmart', id: l.id }
  const temp = snapshot(doc)
  op.id = applyOperation(temp, conversion)
  return [conversion, { ...op, op: 'smartFilter', selection: tab.selection }]
}

export function liquidEditor({ host, tab, l, canvas, index, assertOpen, remember }) {
  const d = tab.doc
  const old = index == null ? undefined : l.placedLayer.filter.list[index]
  const { source, frame, bounds } = liquidBackground(l, d, canvas, index)
  const { w, h } = frame
  const initial = sourceMesh(frame, old?.filter.liquifyMesh, old ? undefined : bounds)
  let state = liquidState(initial, null, frame),
    view,
    tool = 'forward',
    counter = 0
  const maxSize = Math.min(16384, Math.max(400, Math.max(w, h) * 2))
  const diameter = Math.max(12, Math.round(Math.min(w, h) * 0.26))
  const masks = {
    none: '无',
    ...(d.selection ? { selection: '当前选区' } : {}),
    ...(userMask(l) ? { mask: '图层蒙版' } : {}),
    ...(l.vectorMask ? { vector: '矢量蒙版' } : {}),
    transparency: '不透明像素',
  }
  for (const [i, p] of (d.plates || []).entries()) masks['c' + i] = p.name
  let cursor,
    drag,
    timer,
    compare = false,
    frost,
    composite,
    lastPreview
  const history = [],
    future = []
  const fixed = !!l.placedLayer || l.type !== 'pixel'
  const { box, q } = floating(
    old ? '编辑智能滤镜 · 液化' : '液化',
    `
 <div class="repairBar">
 ${button('undo', '撤销', 'Undo2')}${button('redo', '重做', 'Redo2')}
 <div class="repairSet">${button('reset', '全部重建')}${button('before', '按住看原图', 'Eye')}</div>
 <i></i><span class="liqName">${escape(l.name)}</span><i></i>
 ${fixed ? (old ? flag('enabled', '显示此滤镜', old.enabled !== false) : '<span>智能滤镜 · 可重新编辑</span>') : d.fixedChannels ? '' : flag('convert', '转为智能对象并保留滤镜', true)}
 ${button('fit', '适合窗口')}<button data-act="zoom" title="实际像素"></button>
 </div>
 <div class="repairBody">
 <div class="liqTools" aria-label="液化工具">${Object.entries(tools)
   .map(
     ([k, label]) =>
       `<button data-tool="${k}" title="${label}  (${keys[k]})" aria-label="${label}">${icon(glyph[k], 18)}<kbd>${keys[k]}</kbd></button>`,
   )
   .join('')}</div>
 <div class="liquidView"><canvas aria-label="液化画布" tabindex="0"></canvas><div class="liqReadout"></div></div>
 <div class="repairControls">
 ${faceMarkup}<div class="liquidBrush">
 <h4 data-tip>画笔选项</h4>
 ${range('size', '大小', diameter, 1, maxSize)}
 ${range('density', '密度', 50)}
 ${range('strength', '压力', 85)}
 ${range('rate', '速率', 50)}
 <div class="repairFlags">${flag('stylus', '压感', true)}${flag('reverse', '反向')}</div>
 </div><h4>冻结蒙版</h4>
 ${choose('载入', 'mask', masks, 'none')}
 <div class="repairSet">${button('all', '全部')}${button('none', '清除')}${button('invert', '反相')}</div>
 <h4>变形网格</h4>
 ${range('amount', '变形量', 100, -200, 200)}
 <div class="repairSet">${button('load', '载入网格', 'FolderOpen')}${button('save', '存储网格', 'Download')}</div>
 <input type="file" name="msh" hidden accept=".msh">
 <h4>视图选项</h4>
 <div class="repairFlags">${flag('showMask', '显示蒙版', true)}${flag('grid', '显示网格')}</div>
 <div data-grid hidden>${choose('间距', 'spacing', { 8: '小', 24: '中', 56: '大' }, '24')}</div>
 ${flag('proof', '松开画笔时预览合成图')}
 <h4>滤镜选项</h4>
 ${choose('混合', 'mode', blendNames, old?.blendMode || 'normal')}
 ${range('opacity', '不透明度', Math.round((old?.opacity ?? 1) * 100))}
 </div></div>
 <div class="repairFoot"><span class="repairStatus" role="status"></span><span>方括号调整画笔 · 空格平移 · 滚轮缩放</span></div>`,
    () => {
      assertOpen()
      check(!drag, '请先结束笔触')
      const ops = commands()
      host.apply(ops, old ? '编辑液化' : '液化')
      if (!old) remember(ops.at(-1))
    },
    () => {
      clearInterval(timer)
      view?.close()
      preview.close()
    },
  )
  box.classList.add('repairPanel', 'liquidPanel')
  const field = (k) => q('[name="' + k + '"]'),
    val = (k) => field(k).value,
    checked = (k) => field(k)?.checked
  const btn = (k) => q('[data-act="' + k + '"]')
  const tip = q('.repairStatus'),
    preview = liquidSurface(source, state.mesh)
  const status = (message, error = false) => {
    tip.textContent = message || hints[tool]
    tip.classList.toggle('failed', error)
  }
  const faces = faceOptions({
    box,
    source,
    frame,
    save: () => freeze(),
    record,
    changed,
    status,
    view: () => view,
  })
  const displayed = () => faces.update(state, counter)
  const amount = () => +val('amount') / 100
  function bytes() {
    return writeMesh(scaledMesh(displayed().mesh, amount()))
  }
  function commands() {
    const opacity = +val('opacity') / 100
    return liquidOperation(tab, l, index, canvas, bytes(), {
      convert: fixed || checked('convert'),
      enabled: checked('enabled'),
      mode: val('mode'),
      opacity: old && Math.round(old.opacity * 100) === +val('opacity') ? old.opacity : opacity,
    })
  }
  function proof() {
    if (!checked('proof') || drag || !box.open) return
    try {
      const doc = snapshot(d)
      for (const command of commands()) applyOperation(doc, command)
      composite = renderDocument(doc)
      view.draw()
    } catch (e) {
      status(e.message, true)
    }
  }
  function changed(mask = true) {
    if (mask) frost = undefined
    counter++
    composite = null
    view?.draw()
    btn('undo').disabled = !history.length
    btn('redo').disabled = !future.length
    clearTimeout(lastPreview)
    if (!drag && checked('proof')) lastPreview = setTimeout(proof, 90)
  }
  const freeze = () => ({
    mesh: { ...state.mesh, values: state.mesh.values.slice() },
    mask: state.frozen.slice(),
    faces: faces.snapshot(),
  })
  function record(before) {
    history.push(before)
    const budget = Math.max(
      2,
      Math.min(120, Math.floor(50000000 / (state.mesh.values.byteLength + state.frozen.byteLength))),
    )
    if (history.length > budget) history.shift()
    future.length = 0
  }
  function revert(s) {
    state.mesh = s.mesh
    state.frozen = s.mask
    faces.restore(s.faces)
    ;[state.sx, state.sy] = gridSize(state.mesh)
    state.area = 0
    changed()
  }
  function jump(redo) {
    const [from, to] = redo ? [future, history] : [history, future]
    if (!from.length || drag || faces.busy()) return
    to.push(freeze())
    revert(from.pop())
    status()
  }
  function setTool(k) {
    if (faces.busy() || drag) return
    tool = k
    cursor = null
    q('.liquidBrush').hidden = k === 'face'
    faces.show(k === 'face')
    q('[data-tip]').textContent = tools[k] + ' · ' + keys[k]
    for (const b of box.querySelectorAll('[data-tool]'))
      b.setAttribute('aria-pressed', String(b.dataset.tool === tool))
    field('rate').disabled = ['forward', 'pushLeft', 'freeze', 'thaw'].includes(tool)
    q('[data-n=rate]').disabled = field('rate').disabled
    status()
    view?.draw()
  }
  function draw(ctx, i, v) {
    const { zoom } = v,
      showComposite = composite && !compare
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    ctx.clip()
    ctx.fillStyle = '#292c30'
    ctx.fillRect(0, 0, w, h)
    if (compare) ctx.drawImage(source, 0, 0)
    else if (showComposite) ctx.drawImage(composite, -frame.x, -frame.y)
    else preview.draw(ctx, v, displayed(), amount(), counter)
    q('.liqReadout').textContent =
      (compare ? '原图' : showComposite ? '文档合成' : preview.gpu() ? '实时预览' : '缩略预览') +
      '  ·  ' +
      w +
      ' × ' +
      h +
      ' px'
    if (!compare && checked('showMask')) {
      if (frost === undefined) frost = overlay(state) || null
      if (frost) ctx.drawImage(frost, 0, 0, state.sx * state.mesh.cols, state.sy * state.mesh.rows)
    }
    if (!compare && checked('grid')) gridLines(ctx, displayed(), v, amount(), val('spacing'))
    ctx.restore()
    if (tool === 'face') {
      if (!compare) faces.draw(ctx, v)
      return
    }
    if (cursor && !compare) {
      const [x, y] = cursor,
        r = +val('size') / 2
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.moveTo(x - 3 / zoom, y)
      ctx.lineTo(x + 3 / zoom, y)
      ctx.moveTo(x, y - 3 / zoom)
      ctx.lineTo(x, y + 3 / zoom)
      ctx.lineWidth = 2.4 / zoom
      ctx.strokeStyle = '#161a1eaa'
      ctx.stroke()
      ctx.lineWidth = 1 / zoom
      ctx.strokeStyle = tool === 'freeze' ? '#ff7885' : '#fff'
      ctx.stroke()
    }
  }
  function sample(e, x, y) {
    const pressure = e.pointerType === 'pen' && checked('stylus') && e.pressure > 0 ? e.pressure : 1
    return [x + frame.x, y + frame.y, pressure]
  }
  function step(next) {
    if (!drag) return
    try {
      liquidStep(state, drag.stroke, next, drag.last)
      drag.last = next
      drag.time = performance.now()
      changed(drag.paint)
    } catch (e) {
      clearInterval(timer)
      const { before } = drag
      drag = null
      revert(before)
      status(e.message, true)
    }
  }
  view = linkedCanvas(
    [q('canvas')],
    { width: w, height: h },
    {
      draw,
      zoom: (z) => (btn('zoom').textContent = Math.round(z * 1000) / 10 + '%'),
      hover(i, e, x, y) {
        if (tool === 'face') return faces.hover(x, y)
        cursor = [x, y]
        return true
      },
      leave() {
        cursor = null
        return true
      },
      start(i, e, x, y) {
        if (x < 0 || y < 0 || x >= w || y >= h || compare) return false
        q('canvas').focus({ preventScroll: true })
        if (tool === 'face') return faces.start(x, y)
        cursor = [x, y]
        const stroke = {
          tool,
          size: +val('size'),
          strength: +val('strength') / 100,
          density: +val('density') / 100,
          rate: +val('rate') / 100,
          reverse: checked('reverse') !== e.altKey,
        }
        const paint = tool === 'freeze' || tool === 'thaw'
        if (paint) field('showMask').checked = true
        drag = { stroke, before: freeze(), paint }
        state.area = 0
        step(sample(e, x, y))
        if (!paint && !['forward', 'pushLeft'].includes(tool) && drag) {
          timer = setInterval(() => {
            if (drag && performance.now() - drag.time >= 37) step(drag.last)
          }, 42)
        }
        return true
      },
      move(i, e, x, y) {
        if (tool === 'face') return faces.move(x, y)
        cursor = [x, y]
        step(sample(e, x, y))
      },
      finish(i, e, x, y, cancelled) {
        if (tool === 'face') return faces.finish(x, y, cancelled)
        clearInterval(timer)
        if (!drag) return
        const { before, paint } = drag
        if (!cancelled && (drag.last[0] !== x + frame.x || drag.last[1] !== y + frame.y))
          step(sample(e, x, y))
        if (!drag) return
        drag = null
        if (cancelled) return revert(before)
        record(before)
        changed(paint)
      },
    },
  )
  function sync(k, v) {
    field(k).value = v
    q('[data-n="' + k + '"]').value = val(k)
  }
  function applyMask(key) {
    const mask =
      key === 'none'
        ? null
        : freezeMask(d, l, key.startsWith('c') ? { freezeChannel: Number(key.slice(1)) } : { freeze: key })
    const frozen = liquidState(state.mesh, mask, frame).frozen
    record(freeze())
    state.frozen = frozen
    field('showMask').checked = true
    changed()
  }
  box.oninput = (e) => {
    const el = e.target
    if (el.type === 'file') return
    try {
      if (el.name === 'mask') applyMask(el.value)
      if (el.name === 'grid') q('[data-grid]').hidden = !el.checked
      if (el.type === 'range') sync(el.name, el.value)
      if (el.dataset.n && el.value !== '' && el.validity.valid) field(el.dataset.n).value = el.value
      status()
      changed(false)
    } catch (e) {
      status(e.message, true)
    }
  }
  box.onchange = async (e) => {
    const el = e.target,
      k = el.dataset.n
    if (k) {
      sync(k, el.value === '' ? val(k) : el.value)
      changed(false)
    }
    if (el.name !== 'msh') return
    const file = el.files?.[0]
    if (!file) return
    el.value = ''
    try {
      check(file.size <= 64 * 1024 * 1024, '液化网格文件过大')
      const data = new Uint8Array(await file.arrayBuffer())
      if (!box.open) return
      check(!drag, '载入网格前请结束笔触')
      const mesh = sourceMesh(frame, data, bounds)
      const preserve = mesh.cols === state.mesh.cols && mesh.rows === state.mesh.rows
      const current = freeze()
      const next = liquidState(mesh, null, frame)
      if (preserve) next.frozen = state.frozen
      record(current)
      state = next
      faces.clear()
      sync('amount', 100)
      status('已载入 ' + file.name)
      changed()
    } catch (e) {
      status(e.message, true)
    }
  }
  const compareButton = btn('before')
  compareButton.onpointerdown = (e) => {
    compare = true
    compareButton.setPointerCapture(e.pointerId)
    view.draw()
  }
  compareButton.onpointerup =
    compareButton.onpointercancel =
    compareButton.onlostpointercapture =
      () => {
        compare = false
        view.draw()
      }
  box.onclick = async (e) => {
    const t = e.target.closest('button')
    if (!t || drag) return
    const { act, tool } = t.dataset
    if (tool) return setTool(tool)
    if (!act) return
    status()
    try {
      if (act === 'undo' || act === 'redo') return jump(act === 'redo')
      if (act === 'load') field('msh').click()
      if (act === 'save') {
        const ok = await host.download('Liquify.msh', bytes(), 'application/octet-stream')
        if (ok) status('网格已存储')
      }
      if (act === 'fit') view.focus()
      if (act === 'zoom') view.scale(1)
      if (['all', 'none', 'invert', 'reset'].includes(act)) {
        record(freeze())
        paintLiquify(state, [{ action: act }])
        if (act === 'reset') faces.clear()
        if (act !== 'reset') {
          field('showMask').checked = true
          field('mask').value = 'none'
        }
        changed()
      }
    } catch (e) {
      status(e.message, true)
    }
  }
  box.addEventListener('keydown', (e) => {
    if (e.isComposing || e.target.matches('input[type=number],select')) return
    if (e.code === 'Space') {
      if (!e.target.matches('canvas')) q('canvas').focus({ preventScroll: true })
      return
    }
    if (e.key === 'Enter' && !e.target.matches('button')) {
      e.preventDefault()
      q('[data-commit]').click()
      return
    }
    if (e.metaKey || e.ctrlKey) {
      if (e.code === 'KeyZ') {
        e.preventDefault()
        jump(e.shiftKey)
      }
      return
    }
    const key = Object.keys(keys).find((k) => e.code === 'Key' + keys[k])
    if (key) {
      e.preventDefault()
      setTool(key)
    }
    if (['BracketLeft', 'BracketRight'].includes(e.code)) {
      e.preventDefault()
      const n = +val('size')
      sync('size', Math.round(n + (e.code === 'BracketLeft' ? -1 : 1) * Math.max(1, n * 0.13)))
      view.draw()
    }
  })
  box.addEventListener('close', () => clearTimeout(lastPreview))
  q('canvas').focus()
  setTool(tool)
  changed()
}
