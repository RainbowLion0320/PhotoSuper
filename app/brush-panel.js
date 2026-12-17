import { check } from '../core/surface.js'
import { renderDocument } from '../core/compositor.js'
import { brushSettings, brushRanges } from '../core/brush-settings.js'
import { blendNames } from '../core/blend.js'
import { inkStroke } from '../core/ink.js'
import {
  defaultPresets,
  captureTip,
  checkLibrary,
  checkPreset,
  readBrushPack,
  writeBrushPack,
} from '../core/brush-presets.js'
import { escape, choose, toast } from './ui.js'
import { floating } from './adjust.js'
import { slider, toggle, readSetting } from './styles-panel.js'

export const inkModes = { ...blendNames, behind: '背后', clear: '清除' }
export const symmetries = {
  off: '关闭对称',
  vertical: '垂直对称',
  horizontal: '水平对称',
  dual: '双轴对称',
  diagonal: '斜轴对称',
  opposite: '中心对称',
  radial: '径向对称',
  mandala: '曼陀罗对称',
}
const shapeNames = { round: '圆形', square: '方形', pencil: '铅笔', bristle: '排刷', sampled: '采样笔尖' }
const directions = { off: '关闭', direction: '方向', initial: '初始方向', tilt: '钢笔倾斜', twist: '旋转' }
const pages = {
  笔尖形状: ['shape', 'size', 'hardness', 'spacing', 'roundness', 'angle', 'flags:flipX flipY antiAlias'],
  形状动态: [
    'flags:pressureSize tiltShape',
    'minSize',
    'sizeJitter',
    'angleControl',
    'angleJitter',
    'roundnessJitter',
    'fade',
  ],
  散布: ['scatter', 'flags:bothAxes', 'count', 'countJitter', 'seed'],
  纹理: ['grain', 'grainScale', 'texture', 'flags:noise wetEdges', 'dualSize', 'dualHardness', 'dualSpacing'],
  颜色动态: ['colorJitter', 'hueJitter', 'saturationJitter', 'brightnessJitter', 'flags:perTip'],
  传递: [
    'blendMode',
    'opacity',
    'flow',
    'smoothing',
    'flags:pressureOpacity pressureFlow airbrush',
    'minOpacity',
    'opacityJitter',
    'flowJitter',
  ],
  绘画对称: ['symmetry', 'segments', 'axisAngle', 'center'],
}
const labels = {
  shape: '笔尖',
  size: '大小',
  hardness: '硬度',
  spacing: '间距',
  roundness: '圆度',
  angle: '角度',
  flipX: '翻转 X',
  flipY: '翻转 Y',
  antiAlias: '消除锯齿',
  pressureSize: '压感大小',
  tiltShape: '倾斜投影',
  minSize: '最小直径',
  angleControl: '角度控制',
  sizeJitter: '大小抖动',
  angleJitter: '角度抖动',
  roundnessJitter: '圆度抖动',
  fade: '渐隐步数',
  scatter: '散布',
  bothAxes: '两轴',
  count: '数量',
  countJitter: '数量抖动',
  seed: '随机种子',
  grain: '纹理深度',
  grainScale: '纹理比例',
  noise: '杂色',
  wetEdges: '湿边',
  dualSize: '双重笔尖',
  dualHardness: '副笔硬度',
  dualSpacing: '副笔间距',
  colorJitter: '前景 / 背景',
  hueJitter: '色相抖动',
  saturationJitter: '饱和度抖动',
  brightnessJitter: '亮度抖动',
  perTip: '应用于每个笔尖',
  opacity: '不透明度',
  flow: '流量',
  smoothing: '平滑',
  minOpacity: '最低不透明度',
  opacityJitter: '不透明度抖动',
  flowJitter: '流量抖动',
  pressureOpacity: '压感不透明度',
  pressureFlow: '压感流量',
  airbrush: '喷枪',
  blendMode: '模式',
  symmetry: '类型',
  segments: '分段',
  axisAngle: '转轴角度',
}
let memory = []
async function localBrushes(value) {
  if (!globalThis.indexedDB) {
    if (value) throw new Error('当前环境没有本地存储')
    return memory
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('PhotoSuper.Brushes', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('library')
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('笔刷库被其他窗口占用'))
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction('library', value ? 'readwrite' : 'readonly')
      const store = tx.objectStore('library')
      const task = value ? store.put(value, 'presets') : store.get('presets')
      tx.oncomplete = () => {
        db.close()
        resolve(value || task.result || [])
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error)
      }
    }
  })
}
const penPath = (w, h, s, n = 64) =>
  Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1)
    return [
      s / 2 + 4 + t * (w - 8 - s),
      h / 2 + Math.sin(t * Math.PI * 2.5) * h * 0.18,
      Math.sin(Math.PI * t) * 0.9 + 0.1,
      25,
      6,
      0,
      480 * t,
    ]
  })
function example(canvas, preset, small = false, points) {
  const { width: w, height: h } = canvas
  const b = brushSettings(preset.brush)
  const symmetric = b.symmetry !== 'off' && !small
  const size = Math.min(preset.size, h * (symmetric ? 0.24 : 0.58))
  const path =
    points ||
    (symmetric
      ? Array.from({ length: 26 }, (_, i) => [
          w * 0.5 + i * 2,
          h * 0.5 - i * 1.5 + 9 * Math.sin(i / 4),
          0.3 + i / 40,
        ])
      : penPath(w, h, size, small ? 24 : 80))
  const sample = {
    size,
    points: path,
    brush: {
      ...b,
      background: '#60b6f9',
      symmetry: small ? 'off' : b.symmetry,
      center: undefined,
      blendMode: 'normal',
      fade: small ? 0 : b.fade,
      spacing: Math.max(0.04, b.spacing),
      count: Math.min(small ? 3 : 8, b.count),
      opacity: small ? 1 : b.opacity,
    },
    color: '#f4f5f9',
  }
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, w, h)
  inkStroke(canvas, sample).paint(ctx)
}
function controls(preset, page, doc) {
  const b = preset.brush
  const inputs = pages[page]
    .map((key) => {
      if (key.startsWith('flags:'))
        return (
          '<div class="inkChecks">' +
          key
            .slice(6)
            .split(' ')
            .map((k) => toggle(labels[k], k, b[k]))
            .join('') +
          '</div>'
        )
      if (key === 'texture')
        return (
          '<div class="row"><button data-picktexture>从选区取纹理</button><button data-resettexture>使用噪点</button><span class="hint">' +
          (b.texture ? b.texture.width + ' × ' + b.texture.height : '内置') +
          '</span></div>'
        )
      if (key === 'center') {
        const [x, y] = b.center || [doc.width / 2, doc.height / 2]
        return `<div class="row inkCenter">中心 X <input type="number" aria-label="中心 X" name="vx" value="${x}">Y <input type="number" aria-label="中心 Y" name="vy" value="${y}"><button data-resetaxis>复位</button></div><p class="note">预览在此居中。可在画布上点选中心。径向重复笔迹，曼陀罗会同时镜像。</p>`
      }
      if (key === 'size') return slider('大小', key, preset.size, 1, 4096, 'px')
      if (key === 'seed' || key === 'fade')
        return `<label class="field"><span>${labels[key]}</span><input type="number" name="${key}" min="0" max="${brushRanges[key][2]}" value="${b[key]}"></label>`
      const choices = {
        shape: b.tip ? shapeNames : Object.fromEntries(Object.entries(shapeNames).slice(0, 4)),
        angleControl: directions,
        symmetry: symmetries,
        blendMode: inkModes,
      }[key]
      if (choices) return choose(labels[key], key, choices, b[key])
      const [, min, max, int] = brushRanges[key]
      if (key === 'angle' || key === 'axisAngle') return slider(labels[key], key, b[key], -360, 360, '°')
      return int
        ? slider(labels[key], key, b[key], min, max)
        : slider(labels[key], key, b[key], Math.round(min * 100), Math.round(max * 100), '%', 1, 100)
    })
    .join('')
  return '<div class="inkFields">' + inputs + '</div>'
}
export async function brushPanel({ current, doc, save, download, capture = false, page = '笔尖形状' }) {
  let original
  try {
    original = checkLibrary(await localBrushes())
  } catch {
    original = memory
  }
  let sets = [...original],
    selected = -1,
    changed = false,
    strokePoints
  let preset = checkPreset(current)
  const count = defaultPresets.length
  const resetName = () => {
    q('#inkName').value = preset.name
  }
  const all = () => [...defaultPresets, ...sets]
  const captureData = () => captureTip(renderDocument(doc), doc.selection)
  if (capture) {
    const tip = captureData()
    preset = checkPreset({
      name: '采样笔尖 ' + (sets.length + 1),
      size: Math.max(tip.width, tip.height),
      brush: { shape: 'sampled', tip },
    })
  }
  const { box, q } = floating(
    capture ? '定义画笔预设' : '画笔设置',
    `<div class="inkLayout">
 <section class="inkLeft"><input type="search" placeholder="搜索画笔…" id="inkFind" aria-label="搜索画笔">
 <div id="inkList"></div>
 <input type="file" id="inkFile" accept=".abr,.json" hidden>
 <div class="row"><button data-load>导入…</button><button data-dump>导出库</button><button data-drop title="删除所选的自定义预设">删除</button></div>
 </section>
 <section class="inkEdit">
 <div class="inkName row"><input type="text" id="inkName" aria-label="预设名称" maxlength="256"><button data-savepreset>存为预设</button><button data-exporttip title="导出 v2 采样笔尖，动态参数另存到 JSON">导出 ABR</button></div>
 <nav>${Object.keys(pages)
   .map((k) => `<button data-inkpage="${k}">${k}</button>`)
   .join('')}</nav>
 <section id="inkValues"></section>
 <div class="row inkLegend"><span>试画区 · 白色笔迹</span><span class="grow"></span><button data-resetdraw>重画示例</button></div>
 <canvas id="inkTrial" width="620" height="142"></canvas>
 <output class="inkStatus"></output>
 </section></div>`,
    () => {
      preset = checkPreset({ ...preset, name: q('#inkName').value })
      if (capture && selected < 0) add()
      if (changed) {
        memory = sets
        localBrushes(sets).catch(() => toast('此环境无法持久保存预设。请在退出前导出画笔库。', true))
      }
      save(preset)
    },
    () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    },
  )
  box.classList.add('inkPanel', 'propertyPanel')
  const canvas = q('#inkTrial'),
    list = q('#inkList'),
    fields = q('#inkValues')
  let frame
  const status = (v) => {
    q('.inkStatus').textContent = v
  }
  const report = (e) => {
    q('.warn').hidden = false
    q('.warn').textContent = e.message
  }
  const attempt = (fn) => async (e) => {
    try {
      q('.warn').hidden = true
      await fn(e)
    } catch (err) {
      report(err)
    }
  }
  const repaint = () => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      try {
        example(canvas, preset, false, strokePoints)
      } catch (e) {
        report(e)
      }
    })
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target: c, isIntersecting } of entries) {
        if (!isIntersecting) continue
        observer.unobserve(c)
        const item = all()[+c.dataset.preview]
        if (item)
          try {
            example(c, item, true)
          } catch {}
      }
    },
    { root: list },
  )
  function library() {
    observer.disconnect()
    const term = q('#inkFind').value.trim().toLowerCase()
    list.innerHTML =
      all()
        .map(({ name }, i) =>
          name.toLowerCase().includes(term)
            ? `<button data-preset="${i}" title="${escape(name)}" aria-pressed="${i === selected}"><span>${escape(name)}</span><canvas data-preview="${i}" width="178" height="32"></canvas></button>`
            : '',
        )
        .join('') || '<p class="note">未找到匹配项</p>'
    for (const c of list.querySelectorAll('canvas')) observer.observe(c)
    q('[data-drop]').disabled = selected < count
  }
  function redraw() {
    fields.innerHTML = controls(preset, page, doc)
    for (const b of box.querySelectorAll('[data-inkpage]'))
      b.setAttribute('aria-pressed', String(b.dataset.inkpage === page))
    repaint()
  }
  function choosePreset(i) {
    selected = i
    preset = checkPreset(all()[i])
    resetName()
    strokePoints = undefined
    redraw()
    q('[data-drop]').disabled = selected < count
    for (const b of list.querySelectorAll('[data-preset]'))
      b.setAttribute('aria-pressed', String(+b.dataset.preset === i))
  }
  function showLast(i) {
    q('#inkFind').value = ''
    library()
    choosePreset(i)
    list.querySelector('[data-preset="' + i + '"]')?.scrollIntoView({ block: 'nearest' })
  }
  function add() {
    const item = checkPreset({ ...preset, name: q('#inkName').value })
    sets = checkLibrary([...sets, item])
    changed = true
    showLast(count + sets.length - 1)
    status('已加入画笔库，按确定后保存。')
  }
  resetName()
  library()
  redraw()
  status('导入 ABR 或 JSON，导出库可保留完整的 PhotoSuper 参数。')
  list.onclick = (e) => {
    const el = e.target.closest('[data-preset]')
    if (el) choosePreset(+el.dataset.preset)
  }
  q('#inkFind').oninput = library
  q('[data-savepreset]').onclick = attempt(add)
  q('[data-dump]').onclick = attempt(() => {
    const data = sets.length ? sets : [checkPreset({ ...preset, name: q('#inkName').value })]
    return download(
      'PhotoSuper-brushes.json',
      new TextEncoder().encode(JSON.stringify(data, null, 2)),
      'application/json',
    )
  })
  q('[data-exporttip]').onclick = attempt(async () => {
    const p = checkPreset({ ...preset, name: q('#inkName').value })
    await download(
      p.name.replace(/[\\/:*?"<>|]/g, '-').slice(0, 70) + '.abr',
      writeBrushPack([p]),
      'application/octet-stream',
    )
    status('已导出采样笔尖。压感、颜色、对称和动态设置使用画笔库 JSON 保存。')
  })
  q('[data-drop]').onclick = () => {
    if (selected < count) return
    sets.splice(selected - count, 1)
    changed = true
    selected = -1
    library()
    status('已从画笔库移除。取消可放弃本次对预设库的所有更改。')
  }
  q('[data-load]').onclick = () => q('#inkFile').click()
  q('#inkFile').onchange = attempt(async (e) => {
    const file = e.target.files[0]
    e.target.value = ''
    if (!file) return
    check(file.size <= 64 * 1024 * 1024, '文件过大')
    const { presets, warnings } = /\.abr$/i.test(file.name)
      ? readBrushPack(new Uint8Array(await file.arrayBuffer()))
      : { presets: checkLibrary(JSON.parse(await file.text())), warnings: [] }
    check(presets.length, '预设库为空')
    const index = count + sets.length
    sets = checkLibrary([...sets, ...presets])
    changed = true
    showLast(index)
    status('已载入 ' + presets.length + ' 支，按确定后保存。' + warnings.join('。'))
  })
  q('nav').onclick = (e) => {
    if (e.target.dataset.inkpage) {
      page = e.target.dataset.inkpage
      redraw()
    }
  }
  fields.oninput = attempt((e) => {
    const el = e.target
    if (el.type === 'number' && (!el.value || !el.validity.valid)) return
    const result = readSetting(el)
    if (!result) return
    const [key, val] = result
    if (key === 'vx' || key === 'vy') preset.brush.center = [+q('[name=vx]').value, +q('[name=vy]').value]
    else if (key === 'size') preset.size = val
    else preset.brush[key] = el.type === 'number' && el.name ? +val : val
    repaint()
  })
  fields.onclick = attempt((e) => {
    const k = e.target.dataset
    if (k.picktexture != null) {
      preset.brush.texture = captureData()
      preset.brush.grain = Math.max(0.7, preset.brush.grain)
    } else if (k.resettexture != null) delete preset.brush.texture
    else if (k.resetaxis != null) delete preset.brush.center
    else return
    redraw()
  })
  const trace = (e) => {
    strokePoints.push([
      (e.offsetX * canvas.width) / canvas.clientWidth,
      (e.offsetY * canvas.height) / canvas.clientHeight,
      e.pointerType === 'pen' ? e.pressure : 1,
      e.tiltX || 0,
      e.tiltY || 0,
      e.twist || 0,
      e.timeStamp % 1e9,
    ])
    repaint()
  }
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    strokePoints = []
    trace(e)
  }
  canvas.onpointermove = (e) => {
    if (canvas.hasPointerCapture(e.pointerId)) trace(e)
  }
  q('[data-resetdraw]').onclick = () => {
    strokePoints = undefined
    repaint()
  }
}
