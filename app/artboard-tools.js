import { $, btn, choose, escape, field, line, options, showDialog, toast, warn } from './ui.js'
import { exportDialog } from './bulk-export.js'
import { boardSheet } from '../core/artboard-export.js'
import { boardOf, boardRegion, describeBoard, describeBoards } from '../core/artboards.js'
import { boardLayers } from '../core/artboard-guides.js'
import { topRows } from '../core/layer-stack.js'
import { check } from '../core/surface.js'
import { layerBounds, pixelsIn } from '../core/geometry-plan.js'
import { icon } from './icons.js'

const presets = {
  phone: [390, 844, '手机'],
  phoneLarge: [430, 932, '大屏手机'],
  tablet: [1024, 1366, '平板'],
  web: [1440, 1024, '桌面网站'],
  wide: [1920, 1080, '高清横屏'],
  vertical: [1080, 1920, '竖屏视频'],
  square: [1080, 1080, '正方形'],
  a4: [2480, 3508, 'A4 · 300 ppi'],
}
const sizes = {
  custom: '自定',
  ...Object.fromEntries(Object.entries(presets).map(([k, [w, h, n]]) => [k, n + ' · ' + w + ' × ' + h])),
}
const contentOptions = {
  keep: '保持原尺寸',
  adaptive: '自适应版式',
  contain: '等比完整显示',
  cover: '等比铺满',
  stretch: '拉伸到边界',
}
const colors = { white: '白色', black: '黑色', transparent: '透明', custom: '自定颜色' }
const flags = {
  autoExpandEnabled: '自动扩展画布',
  autoNestEnabled: '移动图层时自动进出画板',
  autoPositionEnabled: '自动放置新画板',
  shrinkwrapOnSaveEnabled: '在 Photoshop 中保存时收紧画布',
}
const names = {
  create: '新建画板',
  update: '画板属性',
  fromLayers: '从图层建立画板',
  convert: '将组转换为画板',
  duplicate: '复制画板',
  variants: '生成多尺寸画板',
  release: '将画板转为组',
  layout: '排列画板',
  fit: '画布贴合画板',
  settings: '画板首选项',
}
const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const directions = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] }
const flag = (label, name, on) =>
  `<label class="pageFlag"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}>${label}</label>`
const num = (label, name, value, min = -100000, max = 100000) =>
  field(label, name, value, 'number', 'min="' + min + '" max="' + max + '"')
const bgFields = (value) => {
  const custom = typeof value === 'string' && value.startsWith('#')
  return (
    choose('背景', 'background', colors, custom ? 'custom' : value || 'white') +
    field('颜色', 'color', custom ? value : '#fafafa', 'color')
  )
}
function chosen(v) {
  return v.background === 'custom' ? v.color : v.background
}
function setup(f) {
  const v = f.elements
  const color = () => (v.color.closest('label').hidden = v.background.value !== 'custom')
  v.background.onchange = color
  color()
  if (v.contentFit && v.move) {
    v.contentFit.onchange = () => {
      v.move.disabled = v.contentFit.value !== 'keep'
      if (v.move.disabled) v.move.checked = true
    }
  }
  if (!v.preset) return
  v.preset.onchange = () => {
    const s = presets[v.preset.value]
    if (s) {
      v.width.value = s[0]
      v.height.value = s[1]
    }
  }
  v.width.oninput = v.height.oninput = () => (v.preset.value = 'custom')
  f.querySelector('[data-swap]').onclick = () => {
    const w = v.width.value
    v.width.value = v.height.value
    v.height.value = w
    v.preset.value = 'custom'
  }
}
function locateBoard(d, x, y) {
  return boardLayers(d)
    .reverse()
    .find((l) => {
      const r = l.artboard.rect
      return !l.hidden && r.left <= x && r.top <= y && r.right > x && r.bottom > y
    })
}
function addition(d, b, gap) {
  const a = boardLayers(d)
  if (!a.length || d.artboards.autoPositionEnabled === false) return { x: 0, y: 0 }
  return {
    x: Math.ceil(Math.max(...a.map((l) => l.artboard.rect.right))) + gap,
    y: b?.y ?? Math.floor(a.at(-1).artboard.rect.top),
  }
}
function selectionBox(d, rows) {
  if (rows.some((r) => pixelsIn(r.l, d))) {
    return boardRegion({
      artboard: {
        rect: layerBounds(
          d,
          rows.map((r) => r.l),
        ),
      },
    })
  }
  return { x: 0, y: 0, width: d.width, height: d.height }
}
export function artboardTools({
  tab,
  tool,
  viewport,
  paper,
  guides,
  apply,
  select,
  point,
  download,
  cmd,
  context,
}) {
  let drag,
    gap = 64
  const overlay = $('#boardOverlay'),
    back = $('#boardBack')
  const current = (t = tab(), d = t.doc) => boardOf(d, t.id)
  const save = (action, fields = {}) => apply({ op: 'artboard', action, ...fields }, names[action])
  function target(o) {
    const t = tab(),
      d = t.doc
    const b = current()
    if (d.artboards?.autoNestEnabled === false) return b ? t.id : undefined
    const at = o.x == null || o.y == null ? null : locateBoard(d, o.x, o.y)
    if (at && at !== b) return at.id
    return b ? t.id : undefined
  }
  function bar() {
    const t = tab(),
      l = current(),
      box = l && boardRegion(l)
    const switcher = boardLayers(t.doc)
      .map((a) => `<option value="${a.id}" ${a === l ? 'selected' : ''}>${escape(a.name)}</option>`)
      .join('')
    const input = (k, label) =>
      `<label>${label} <input data-board-dim="${k}" type="number" min="1" max="16384" value="${box[k]}"></label>`
    return (
      btn('board:create', 'SquarePlus', '新建画板', '新建') +
      (switcher
        ? `<select id="boardNav" aria-label="当前画板">${l ? '' : '<option value="">选择画板</option>'}${switcher}</select>`
        : '') +
      (l
        ? input('width', '宽') +
          btn('board:swap', 'ArrowLeftRight', '切换横竖方向') +
          input('height', '高') +
          line +
          btn('board:update', 'Settings2', '画板属性', '属性') +
          btn('board:duplicate', 'Copy', '复制画板') +
          btn('board:variants', 'RectangleHorizontal', '自动适配多种版式', '多尺寸') +
          btn('board:guide', 'Grid2x2', '画板参考线版面') +
          btn('board:layout', 'Layers', '排列画板', '排列') +
          line +
          btn('board:archive', 'Download', '画板导出到文件', '导出')
        : btn('board:fromLayers', 'Layers', '从所选图层建立画板', '从图层建立') +
          '<span class="hint">在空白处拖动创建画板</span>') +
      line +
      btn('menu:画板', 'Ellipsis', '更多画板选项')
    )
  }
  function bind() {
    const nav = $('#boardNav')
    if (nav)
      nav.onchange = () => {
        if (nav.value) select(+nav.value)
      }
    for (const n of document.querySelectorAll('[data-board-dim]'))
      n.onchange = () => {
        try {
          save('update', { id: current().id, [n.dataset.boardDim]: +n.value, preset: '' })
        } catch (e) {
          warn(e)
          context()
        }
      }
  }
  function command(k) {
    const t = tab(),
      d = t.doc,
      l = current(),
      all = boardLayers(d),
      desc = describeBoards(d)
    const need = () => check(l, '请先选择画板或其中的图层')
    if (k === 'archive') return exportDialog(t, 'artboards', '画板', download)
    if (k === 'sheet') return contactSheet(t)
    if (k === 'fit') return save(k)
    if (k === 'settings') {
      check(desc, '请先创建画板')
      return showDialog(
        names[k],
        bgFields(desc.background) +
          Object.entries(flags)
            .map(([key, name]) => flag(name, key, desc[key]))
            .join(''),
        '确定',
        (v) =>
          save(k, {
            background: chosen(v),
            ...Object.fromEntries(Object.keys(flags).map((n) => [n, !!v[n]])),
          }),
        setup,
      )
    }
    if (k === 'layout') {
      check(all.length, '请先创建画板')
      const ids = t.selected.filter((id) => all.some((a) => a.id === id))
      return showDialog(
        names[k],
        num('每行数量', 'columns', Math.ceil(Math.sqrt(all.length)), 1, 4096) +
          num('间距 px', 'gap', gap, 0, 8192) +
          num('起点 X', 'x', 0) +
          num('起点 Y', 'y', 0) +
          flag('画布贴合所有画板', 'fit', true) +
          (ids.length > 1 ? flag('仅排列所选的 ' + ids.length + ' 个画板', 'selected', false) : ''),
        '排列',
        (v) => {
          save(k, {
            columns: +v.columns,
            gap: +v.gap,
            x: +v.x,
            y: +v.y,
            fit: !!v.fit,
            ...(v.selected ? { ids } : {}),
          })
          gap = +v.gap
        },
      )
    }
    if (!['create', 'convert', 'fromLayers'].includes(k)) need()
    if (k === 'variants') {
      return showDialog(
        names[k],
        '<div class="boardSizes">' +
          Object.keys(presets)
            .map((key) => flag(sizes[key], 'size_' + key, ['phone', 'square'].includes(key)))
            .join('') +
          '</div>' +
          choose('内容适配', 'contentFit', contentOptions, 'adaptive') +
          focusFields +
          '<p class="muted">自适应版式会等比铺满背景，将其他内容按最近的边或中心定位。请检查文字、标志和主体的取景。</p>' +
          num('每行数量', 'columns', 2, 1, 24) +
          num('间距 px', 'gap', gap, 0, 8192) +
          flag('为智能对象建立独立副本', 'independent', false),
        '生成画板',
        (v) => {
          const list = Object.entries(presets)
            .filter(([key]) => v['size_' + key])
            .map(([key, [width, height, label]]) => ({
              name: l.name.slice(0, 220) + ' · ' + label,
              preset: sizes[key],
              width,
              height,
            }))
          save('variants', {
            id: l.id,
            sizes: list,
            contentFit: v.contentFit,
            focus: [+v.focusX / 100, +v.focusY / 100],
            independent: !!v.independent,
            columns: +v.columns,
            gap: +v.gap,
          })
          gap = +v.gap
        },
        (f) => setupFocus(f, l),
      )
    }
    if (k === 'guide' || k === 'clear') return guides.command(k === 'guide' ? 'layout' : 'clear', l.id)
    if (k === 'release') return save(k, { id: l.id })
    if (k === 'swap') {
      const b = boardRegion(l)
      return save('update', { id: l.id, width: b.height, height: b.width, preset: '' })
    }
    let region = {
      width: l ? boardRegion(l).width : d.width,
      height: l ? boardRegion(l).height : d.height,
      ...addition(d, l && boardRegion(l), gap),
    }
    let name = '画板 ' + (all.length + 1),
      color = desc?.background || 'white',
      args = {}
    if (k === 'update' || k === 'duplicate') {
      args.id = l.id
      const b = describeBoard(l)
      region = k === 'update' ? b : { ...b, ...addition(d, b, gap) }
      name = l.name + (k === 'duplicate' ? ' 副本' : '')
      color = b.background || color
    } else if (k === 'convert' || k === 'fromLayers') {
      const rows = topRows(d, t.selected)
      check(
        rows.every((r) => !r.parent && !r.l.artboard),
        '请选择画板外的顶层图层',
      )
      if (k === 'convert') {
        check(rows.length === 1 && rows[0].l.children, '请选择单个普通图层组')
        name = rows[0].l.name
        args.id = rows[0].l.id
      } else args.ids = rows.map((r) => r.l.id)
      region = selectionBox(d, rows)
    }
    const preset = Object.keys(presets).find((key) => region.preset === sizes[key]) || 'custom'
    showDialog(
      names[k],
      field('名称', 'name', name, 'text', 'autofocus maxlength="255"') +
        choose('预设', 'preset', sizes, preset) +
        `<div class="boardPair">${num('宽', 'width', region.width, 1, 16384)}<button type="button" title="切换横竖" data-swap>${icon('ArrowLeftRight', 16)}</button>${num('高', 'height', region.height, 1, 16384)}</div>` +
        `<div class="boardPair">${num('X', 'x', region.x)}<i></i>${num('Y', 'y', region.y)}</div>` +
        bgFields(color) +
        (k === 'update' ? flag('随画板移动内容', 'move', true) : '') +
        (k === 'update' || k === 'duplicate'
          ? choose('内容适配', 'contentFit', contentOptions, 'keep') + focusFields
          : '') +
        (k === 'duplicate' ? flag('为智能对象建立独立副本', 'independent', false) : '') +
        flag('画布贴合所有画板', 'fit', false),
      k === 'update' ? '确定' : k === 'duplicate' ? '复制' : '创建',
      (v) => {
        const preset =
          v.preset === 'custom'
            ? region.preset && region.width === +v.width && region.height === +v.height
              ? region.preset
              : ''
            : sizes[v.preset]
        save(k, {
          ...args,
          x: +v.x,
          y: +v.y,
          width: +v.width,
          height: +v.height,
          name: v.name,
          background: chosen(v),
          preset,
          fit: !!v.fit,
          moveContents: k !== 'update' || !!v.move,
          contentFit: v.contentFit,
          focus: v.contentFit ? [+v.focusX / 100, +v.focusY / 100] : undefined,
          independent: !!v.independent,
        })
      },
      (f) => {
        setup(f)
        if (f.elements.contentFit) setupFocus(f, l)
      },
    )
  }
  async function contactSheet(t) {
    const image = boardSheet(t.doc)
    const blob = await new Promise((r) => image.toBlob(r, 'image/png'))
    check(blob, '无法编码联系表')
    if (await download(t.name.replace(/\.[^.]+$/, '') + '-画板联系表.png', blob, 'image/png'))
      toast('已导出画板联系表')
  }

  function draw(d = tab()?.doc) {
    if (!d) return
    const list = boardLayers(d),
      z = tab().zoom
    const editing = tool() === 'artboard'
    const showing = editing || tool() === 'move'
    const visible = list.filter((l) => !l.hidden)
    paper.classList.toggle('multiBoard', !!list.length)
    const relative = (b) =>
      'left:' + b.x * z + 'px;top:' + b.y * z + 'px;width:' + b.width * z + 'px;height:' + b.height * z + 'px'
    const absolute = (b) => relative({ ...b, x: b.x + paper.offsetLeft / z, y: b.y + paper.offsetTop / z })
    const paint = visible.map((l) => `<i class="checked" style="${relative(boardRegion(l))}"></i>`).join('')
    if (paint !== back.dataset.paint) {
      back.dataset.paint = paint
      back.innerHTML = paint
    }
    overlay.hidden = !list.length && !drag
    if (overlay.hidden) {
      overlay.innerHTML = ''
      return
    }
    const active = current(tab(), d)
    const labels = []
    const pieces = visible.map((l) => {
      const b = boardRegion(l),
        focus = showing && l === active
      const x = paper.offsetLeft + b.x * z,
        y = paper.offsetTop + b.y * z
      if (
        x + b.width * z < -40 ||
        y + b.height * z < -40 ||
        x > viewport.clientWidth + 40 ||
        y > viewport.clientHeight + 40
      )
        return ''
      const w = b.width * z,
        h = b.height * z
      if (showing && w > 30)
        labels.push(
          `<button class="boardLabel ${focus ? 'active' : ''}" data-board-label="${l.id}" title="${escape(l.name)} · ${b.width} × ${b.height} px" style="left:${x}px;top:${y - 23}px;max-width:${Math.max(35, w - 5)}px">${escape(l.name)}</button>`,
        )
      let controls = ''
      if (editing && focus && !drag && !l.locked && !l.protected?.position) {
        for (const k of handles) {
          if ((w < 36 || h < 36) && k.length > 1) continue
          const a = k.includes('w') ? 0 : k.includes('e') ? 100 : 50,
            b = k.includes('n') ? 0 : k.includes('s') ? 100 : 50
          controls += `<i data-board-handle="${k}" style="left:${a}%;top:${b}%;cursor:${k}-resize"></i>`
        }
        for (const [key, [u, v]] of Object.entries(directions)) {
          if (key === 'n' && w < 184) continue
          controls += `<button data-board-add="${key}" title="添加相邻画板 · 按住 Option 或 Alt 复制内容" style="left:${((u + 1) * w) / 2 + u * 24}px;top:${((v + 1) * h) / 2 + v * 24}px">${icon('Plus', 14)}</button>`
        }
      }
      return `<div class="boardEdge ${focus ? 'focus' : ''}" style="${absolute(b)}">${controls}</div>`
    })
    if (drag?.area) {
      const b = drag.area
      pieces.push(
        `<div class="boardEdge draft" style="${absolute(b)}"><span>${b.width} × ${b.height} px　${b.x}, ${b.y}</span></div>`,
      )
    }
    overlay.innerHTML = labels.join('') + pieces.join('')
  }
  function adjacent(key, copy) {
    const l = current()
    if (!l) return
    const b = boardRegion(l),
      [u, v] = directions[key]
    const xy = { x: b.x + u * (b.width + gap), y: b.y + v * (b.height + gap) }
    const fields = copy
      ? { id: l.id }
      : {
          width: b.width,
          height: b.height,
          background: describeBoard(l).background,
          preset: l.artboard.presetName,
        }
    save(copy ? 'duplicate' : 'create', { ...fields, ...xy })
  }
  function start(e) {
    if (drag || e.button !== 0) return
    e.preventDefault()
    const el = e.target.closest('[data-board-add],[data-board-handle],[data-board-label]')?.dataset || {}
    if (el.boardAdd) return adjacent(el.boardAdd, e.altKey)
    const [x, y] = point(e),
      d = tab().doc
    const l = el.boardLabel
      ? d.layers.find((l) => l.id === +el.boardLabel)
      : el.boardHandle
        ? current()
        : e.metaKey || e.ctrlKey
          ? null
          : locateBoard(d, x, y)
    const mode = el.boardHandle ? 'resize' : l ? (e.altKey ? 'duplicate' : 'move') : 'create'
    if (l) select(l.id, e.shiftKey && !el.boardHandle ? 'toggle' : false)
    if (l && (l.locked || l.protected?.position)) return
    drag = { pid: e.pointerId, d, mode, id: l?.id, handle: el.boardHandle, region: l && boardRegion(l), x, y }
    viewport.setPointerCapture(e.pointerId)
  }
  function move(e) {
    if (!drag || drag.pid !== e.pointerId) return false
    const a = drag,
      r = a.region
    let [x, y] = point(e)
    if (!a.area && Math.hypot(x - a.x, y - a.y) * tab().zoom < 2) return true
    if (a.mode === 'move' || a.mode === 'duplicate') {
      let dx = x - a.x,
        dy = y - a.y
      if (e.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0
        else dx = 0
      }
      if (!(e.metaKey || e.ctrlKey)) {
        const z = tab().zoom
        const others = boardLayers(a.d)
          .filter((l) => l.id !== a.id)
          .map(boardRegion)
        function snap(n, k, size) {
          let best = n,
            delta = 5 / z
          for (const b of others) {
            for (const q of [b[k], b[k] + b[size] - r[size], b[k] + b[size] + gap, b[k] - r[size] - gap])
              if (Math.abs(n - q) < delta) {
                delta = Math.abs(n - q)
                best = q
              }
          }
          return best
        }
        dx = snap(dx + r.x, 'x', 'width') - r.x
        dy = snap(dy + r.y, 'y', 'height') - r.y
      }
      a.area = { ...r, x: r.x + dx, y: r.y + dy }
    } else {
      if (!(e.ctrlKey || e.metaKey)) [x, y] = guides.snap([x, y]).map(Math.round)
      if (a.mode === 'resize') {
        const k = a.handle
        const x1 = k.includes('w') ? Math.min(x, r.x + r.width - 1) : r.x
        const y1 = k.includes('n') ? Math.min(y, r.y + r.height - 1) : r.y
        const x2 = k.includes('e') ? Math.max(x, r.x + 1) : r.x + r.width
        const y2 = k.includes('s') ? Math.max(y, r.y + 1) : r.y + r.height
        let width = x2 - x1,
          height = y2 - y1
        if (e.shiftKey && k.length === 2) {
          const s = Math.max(width / r.width, height / r.height)
          width = Math.max(1, Math.round(r.width * s))
          height = Math.max(1, Math.round(r.height * s))
        }
        a.area = {
          x: k.includes('w') ? x2 - width : x1,
          y: k.includes('n') ? y2 - height : y1,
          width,
          height,
        }
      } else {
        let w = Math.max(1, Math.abs(x - a.x)),
          h = Math.max(1, Math.abs(y - a.y))
        if (e.shiftKey) w = h = Math.max(w, h)
        a.area = { x: a.x - (x < a.x ? w : 0), y: a.y - (y < a.y ? h : 0), width: w, height: h }
      }
    }
    draw()
    return true
  }
  function cancel() {
    if (!drag) return
    if (viewport.hasPointerCapture(drag.pid)) viewport.releasePointerCapture(drag.pid)
    drag = null
    draw()
  }
  function finish(e) {
    if (!drag || drag.pid !== e.pointerId) return false
    const a = drag
    if (e.type !== 'pointercancel') move(e)
    cancel()
    if (!a.area || e.type === 'pointercancel' || a.d !== tab().doc) return true
    const mode = a.mode
    if (mode === 'create') save('create', a.area)
    else if (mode === 'duplicate') save('duplicate', { id: a.id, ...a.area })
    else
      save('update', {
        id: a.id,
        ...a.area,
        moveContents: mode !== 'resize',
        ...(mode === 'resize' ? { preset: '' } : {}),
      })
    return true
  }
  function key(e) {
    if (e.key === 'Escape' && drag) {
      cancel()
      return true
    }
    if (tool() !== 'artboard' || e.ctrlKey || e.metaKey || e.altKey || drag) return false
    const l = current()
    if (e.key === 'Enter') {
      command(l ? 'update' : 'create')
      return true
    }
    if (l && e.key.startsWith('Arrow')) {
      const r = boardRegion(l),
        step = e.shiftKey ? 10 : 1
      save('update', {
        id: l.id,
        x: r.x + step * ({ ArrowLeft: -1, ArrowRight: 1 }[e.key] || 0),
        y: r.y + step * ({ ArrowUp: -1, ArrowDown: 1 }[e.key] || 0),
      })
      return true
    }
    if (l && ['Delete', 'Backspace'].includes(e.key)) {
      apply({ op: 'delete', id: l.id }, '删除画板')
      return true
    }
    return false
  }
  return { bar, bind, command, target, draw, start, move, finish, cancel, key }
}

const focusFields =
  '<div class="boardFocus" hidden><canvas data-focus aria-label="点击放置取景焦点" class="checked"></canvas><div><b>取景焦点</b>' +
  num('X %', 'focusX', 50, 0, 100) +
  num('Y %', 'focusY', 50, 0, 100) +
  '<button type="button" data-reset>居中</button></div></div>'
function setupFocus(f, l) {
  const box = f.querySelector('.boardFocus'),
    v = f.elements
  const canvas = box.querySelector('canvas'),
    ctx = canvas.getContext('2d')
  const b = boardRegion(l),
    s = Math.min(225 / b.width, 134 / b.height)
  const w = Math.max(1, Math.round(b.width * s)),
    h = Math.max(1, Math.round(b.height * s))
  canvas.width = 2 * w
  canvas.height = 2 * h
  canvas.style.width = w + 'px'
  canvas.style.height = h + 'px'
  ctx.scale(2, 2)
  function draw() {
    box.hidden = !['adaptive', 'cover', 'contain'].includes(v.contentFit.value)
    if (box.hidden) return
    ctx.clearRect(0, 0, w, h)
    ctx.drawImage($('#picture'), b.x, b.y, b.width, b.height, 0, 0, w, h)
    const x = +v.focusX.value / 100,
      y = +v.focusY.value / 100
    const targets = v.width
      ? [[+v.width.value, +v.height.value]]
      : Object.entries(presets)
          .filter(([k]) => v['size_' + k].checked)
          .map(([, r]) => r)
    if (v.contentFit.value !== 'contain')
      for (const [i, [a, c]] of targets.entries()) {
        const z = Math.max(a / b.width, c / b.height)
        if (!z) continue
        const u = (a / z) * s,
          r = (c / z) * s
        ctx.strokeStyle = ['#75f1cd', '#f8d58a', '#c0aaff'][i % 3]
        ctx.strokeRect((w - u) * x, (h - r) * y, u, r)
      }
    ctx.beginPath()
    ctx.arc(w * x, h * y, 5, 0, 2 * Math.PI)
    ctx.strokeStyle = '#121318'
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 1.5
    ctx.stroke()
    ctx.fillStyle = '#69f2bd'
    ctx.fillRect(w * x - 1.5, h * y - 1.5, 3, 3)
  }
  function place(x, y) {
    const clamp = (n) => Math.max(0, Math.min(100, Math.round(n * 100)))
    v.focusX.value = clamp(x)
    v.focusY.value = clamp(y)
    draw()
  }
  canvas.onpointerdown = (e) => {
    e.preventDefault()
    canvas.setPointerCapture(e.pointerId)
    place(e.offsetX / w, e.offsetY / h)
  }
  canvas.onpointermove = (e) => {
    if (canvas.hasPointerCapture(e.pointerId)) place(e.offsetX / w, e.offsetY / h)
  }
  box.querySelector('button').onclick = () => place(0.5, 0.5)
  f.addEventListener('input', draw)
  f.addEventListener('change', draw)
  f.querySelector('[data-swap]')?.addEventListener('click', draw)
  draw()
}
