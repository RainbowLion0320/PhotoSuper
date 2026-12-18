import { drawRamp as rampCanvas, workingStop, screenStops } from '../core/gradient-preview.js'
import { stopFields } from './shape-inks.js'
import { sampleStop } from '../core/stop-color.js'
import { photoshopStopLimit } from '../core/adjustment-risk.js'
import { inkGradient } from './color.js'
export { rampCanvas }
import { check } from '../core/surface.js'
import {
  gradients,
  normalizeGradient,
  readGradientLibrary,
  writeGRD,
  writeGGR,
} from '../core/gradient-library.js'
import { floating } from './adjust.js'
import { escape, choose, options } from './ui.js'
import { icon } from './icons.js'
export const gradientStyles = {
  linear: '线性',
  radial: '径向',
  angle: '角度',
  reflected: '对称',
  diamond: '菱形',
}
export const gradientMethods = { perceptual: '感知', linear: '线性', classic: '经典', smooth: '平滑' }
const key = 'photosuper.gradients.1'
let saved = []
try {
  const data = localStorage.getItem(key)
  if (data) saved = readGradientLibrary(new TextEncoder().encode(data)).presets
} catch {}
const keep = () => {
  try {
    localStorage.setItem(key, JSON.stringify(saved))
    return true
  } catch {
    return false
  }
}
const button = (key, ico, label) =>
  `<button data-rampact="${key}" title="${label}" aria-label="${label}">${icon(ico, 15)}</button>`
const clamp = (n) => Math.min(1, Math.max(n, 0))
const byOffset = (a, b) => a.offset - b.offset
const flag = (key, label) => `<label><input name="${key}" type="checkbox">${label}</label>`
const unit = (key, label, min = 0, max = 100) =>
  `<label>${label}<input type="number" min="${min}" max="${max}" name="${key}" step="0.1">%</label>`

export function gradientPanel({ current, ink, download, preview, save, cancel, initial, mapping, doc }) {
  let g = normalizeGradient(current, doc)
  let target = 'stops',
    active = 0,
    selected = -1,
    previous,
    drag,
    lut,
    frame
  const { box, q } = floating(
    mapping?.title || '渐变编辑器',
    `
  <div class="gradGrid">
    <section class="gradLibrary"><div class="rampTop"><b>渐变预设</b>${button('import', 'FolderOpen', '导入 GRD、GGR 或 JSON')}${button('remove', 'Trash2', '删除自定义预设')}</div>
    <input type="file" accept=".grd,.ggr,.json" hidden id="rampFile">
    <input type="search" id="findRamp" aria-label="查找渐变" placeholder="查找渐变">
    <div id="presetRamps"></div>
    </section>
    <section class="gradEdit">
      <div class="gradRow"><input type="text" id="rampName" aria-label="渐变名称" maxlength="255"><button data-rampact="add" class="outlined">存为预设</button></div>
      <div class="gradRow"><select name="type" aria-label="渐变类型">${options({ solid: '实底', noise: '杂色' }, 'solid')}</select>
      <select name="method" aria-label="插值">${options(gradientMethods, g.method)}</select>
      <label class="rampSpread">平滑度<input type="range" name="smoothness" min="0" max="100" value="0"><output></output></label></div>
      <div class="rampTrack" tabindex="0" aria-label="渐变色标">
        <canvas class="checked" width="768" height="4"></canvas>
        <div class="pins"></div>
      </div>
      <div class="rampSolid">
        <div class="gradRow"><b class="pinTitle"></b><div class="gradRow">${button('previous', 'ArrowUp', '前一个标记')}${button('next', 'ArrowDown', '后一个标记')}${button('copy', 'Copy', '复制标记')}${button('delete', 'Trash2', '删除标记')}</div></div>
        <div class="gradRow">
          <div class="gradInk"><input type="color" name="color" aria-label="色标颜色"><select name="source" aria-label="色标来源">${options({ user: '自定', foreground: '前景色', background: '背景色' }, 'user')}</select></div>
          <div class="gradOpacity">${unit('opacity', '不透明度')}</div>
          ${unit('location', '位置')}${unit('midpoint', '中点', 1, 99)}
        </div>
        <div class="gradChannels" hidden></div>
        <small>上方添加透明度标记，下方添加颜色。拖动菱形可调中点。按 Delete 删除。</small>
      </div>
      <div class="rampNoise">
        <div class="gradRow">${choose('颜色模型', 'colorModel', { rgb: 'RGB', hsb: 'HSB', lab: 'Lab', hsl: 'HSL' }, 'rgb')}${unit('roughness', '粗糙度')}<button data-rampact="seed" class="outlined">随机化</button></div>
        <div class="rangeModels"></div>
        <div class="gradRow">${flag('addTransparency', '添加透明度')}${flag('restrictColors', '限制颜色')}<label>种子 <input type="number" name="randomSeed" min="-2147483648" max="2147483647"></label></div>
      </div>
      <div class="gradRow rampExport">${flag('live', '预览')}<div><select name="format" aria-label="保存格式">${options({ grd: 'Photoshop GRD', ggr: 'GIMP GGR', json: 'JSON' }, 'grd')}</select><button class="outlined" data-rampact="export">导出…</button></div></div>
      <div class="rampNotice" role="status"></div>
    </section>
  </div>${mapping?.body || ''}`,
    () => save(value()),
    () => {
      cancelAnimationFrame(frame)
      cancel()
    },
  )
  box.classList.add('gradientPanel')
  let changed
  const field = (k) => q('[name="' + k + '"]')
  const cmd = (k) => q('[data-rampact="' + k + '"]')
  const track = q('.rampTrack')
  const pins = q('.pins')
  const notice = (t) => (q('.rampNotice').textContent = t)
  const safe = (fn) => async (e) => {
    try {
      await fn(e)
    } catch (err) {
      notice(err.message)
    }
  }
  const list = () => g[target]
  const index = () => Math.max(0, Math.min(active, list().length - 1))
  const stop = () => list()[index()]
  const channels = stopFields(doc, q('.gradChannels'), field('color'), update)
  if(channels) box.classList.add('channelRamp')
  const dynamic = (p) => inkGradient(p, doc, ink)
  const value = () => {
    const full = { ...g, name: q('#rampName').value.trim() || '自定渐变' }
    check(!q('.gradChannels :invalid'), '请检查色标通道范围，保留至多两位小数')
    return normalizeGradient(dynamic(full), doc)
  }
  const library = () => [...gradients, ...saved]
  function displayLibrary() {
    const query = q('#findRamp').value.trim().toLowerCase()
    const presets = library()
    const pane = q('#presetRamps')
    pane.innerHTML = presets
      .map(({ name }, i) =>
        !query || name.toLowerCase().includes(query)
          ? `<button data-ramp="${i}" aria-pressed="${i === selected}" title="${escape(name)}"><canvas width="180" height="3" class="checked"></canvas><span>${escape(name)}</span></button>`
          : '',
      )
      .join('')
    for (const b of pane.querySelectorAll('button')) {
      const i = +b.dataset.ramp
      b.onclick = () => load(i)
      const c = b.querySelector('canvas')
      if (observer) observer.observe(c)
      else rampCanvas(c, dynamic(presets[i]), false, doc, !!mapping)
    }
    cmd('remove').disabled = selected < gradients.length
  }
  const observer =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(
          (rows) => {
            for (const row of rows) {
              const node = row.target
              if (!row.isIntersecting || !node.isConnected) continue
              const p = library()[+node.parentElement.dataset.ramp]
              if (p) rampCanvas(node, dynamic(p), false, doc, !!mapping)
              observer.unobserve(node)
            }
          },
          { root: q('#presetRamps') },
        )
      : null
  box.addEventListener('close', () => observer?.disconnect(), { once: true })
  function load(i) {
    const p = library()[i]
    selected = i
    const keep = {
      style: g.style,
      method: g.method,
      angle: g.angle,
      align: g.align,
      scale: g.scale,
      dither: g.dither,
      reverse: g.reverse,
      offsetX: g.offsetX,
      offsetY: g.offsetY,
      aspectRatio: g.aspectRatio,
    }
    g = normalizeGradient({ ...dynamic(p), ...keep }, doc)
    target = 'stops'
    active = 0
    reset()
    for (const b of q('#presetRamps').querySelectorAll('button'))
      b.setAttribute('aria-pressed', String(+b.dataset.ramp === i))
    cmd('remove').disabled = selected < gradients.length
  }
  function pick(key, i) {
    target = key
    active = Math.min(Math.max(0, i), g[key].length - 1)
    update()
  }
  function update(live = true) {
    q('.warn').hidden = true
    const nm = !!g.noise
    const fill = dynamic(g)
    lut = rampCanvas(q('.rampTrack canvas'), fill, false, doc, !!mapping)
    changed?.(fill, active, target)
    if (live) {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (!box.open) return
        try {
          preview(field('live').checked ? value() : null)
        } catch (e) {
          notice(e.message)
        }
      })
    }
    pins.innerHTML = ''
    if (nm) {
      channels?.(null)
      return
    }
    const s = stop()
    const alpha = target === 'opacityStops'
    const colors = screenStops(doc, fill.stops)
    for (const key of ['opacityStops', 'stops']) {
      const list = fill[key],
        cls = key === 'stops' ? 'bottom' : 'top'
      for (const [i, p] of list.entries()) {
        const selected = target === key && i === active
        const node = document.createElement('button')
        node.className = 'pin ' + cls + (selected ? ' chosen' : '')
        node.dataset.index = i
        node.dataset.track = key
        node.style.left = 100 * p.offset + '%'
        const tint = key === 'stops' ? colors[i] : undefined
        node.style.setProperty(
          '--tint',
          tint ||
            'rgb(' +
              Array(3)
                .fill(Math.round(p.opacity * 255))
                .join(',') +
              ')',
        )
        node.title = (tint || Math.round(p.opacity * 100) + '%') + ' · ' + Math.round(100 * p.offset) + '%'
        pins.append(node)
        const next = list[i + 1]
        if (next && next.offset - p.offset > 0.012 && key === target) {
          const mid = document.createElement('button')
          mid.className = 'rampMid ' + cls
          mid.dataset.index = i + 1
          mid.dataset.track = key
          mid.style.left = (p.offset + (next.offset - p.offset) * next.midpoint) * 100 + '%'
          mid.title = '中点 ' + Math.round(next.midpoint * 100) + '%'
          pins.append(mid)
        }
      }
    }
    q('.pinTitle').textContent = (alpha ? '透明度' : '色标') + '  ' + (index() + 1) + ' / ' + list().length
    field('location').value = (s.offset * 100).toFixed(1).replace(/\.0$/, '')
    field('midpoint').value = (s.midpoint * 100).toFixed(1).replace(/\.0$/, '')
    field('midpoint').disabled = index() === 0
    field('midpoint').title = index() ? '与前一个标记之间的中点' : '第一个标记左侧没有区间'
    q('.gradOpacity').hidden = !alpha
    q('.gradInk').hidden = alpha
    if (alpha) {
      channels?.(null)
      field('opacity').value = Number((s.opacity * 100).toFixed(1))
    } else {
      field('source').value = s.type || 'user'
      field('color').value = colors[index()]
      channels?.(s, fill[target][index()])
    }
    cmd('delete').disabled = list().length <= 2
    cmd('copy').disabled = list().length >= 256
    cmd('previous').disabled = index() === 0
    cmd('next').disabled = index() === list().length - 1
  }
  function reset() {
    q('#rampName').value = g.name || '自定渐变'
    field('method').value = g.method || 'classic'
    field('smoothness').value = Math.round((g.smoothness || 0) * 100)
    q('.rampSpread output').textContent = field('smoothness').value + '%'
    field('type').value = g.noise ? 'noise' : 'solid'
    q('.rampSolid').hidden = !!g.noise
    q('.rampNoise').hidden = !g.noise
    q('.rampSpread').hidden = !!g.noise
    field('method').disabled = !!g.noise
    if (g.noise) {
      const n = g.noise
      field('roughness').value = Math.round(n.roughness * 100)
      field('randomSeed').value = n.randomSeed
      field('colorModel').value = n.colorModel
      for (const k of ['addTransparency', 'restrictColors']) field(k).checked = !!n[k]
      noiseInputs()
    }
    update()
  }
  function noiseInputs() {
    const n = g.noise
    q('.rangeModels').innerHTML = Array.from(n.colorModel.toUpperCase() + (n.addTransparency ? 'α' : ''))
      .map(
        (k, i) =>
          `<label>${k}<input type="range" min="0" max="100" data-limit="min" data-i="${i}" value="${n.min[i] * 100}"><input type="range" min="0" max="100" data-limit="max" data-i="${i}" value="${n.max[i] * 100}"></label>`,
      )
      .join('')
  }
  function sort(s) {
    list().sort(byOffset)
    active = list().indexOf(s)
    update()
  }
  function add(key, offset, from) {
    if (g[key].length >= 256) return notice('每组最多 256 个标记')
    const i = Math.round(offset * 4096) * 4
    const extra = key === 'stops' ? sampleStop(doc, lut, i) : { opacity: lut[i + 3] }
    const s = { midpoint: 0.5, ...(from || extra), offset }
    target = key
    list().push(s)
    sort(s)
    if (g[key].length === photoshopStopLimit + 1)
      notice('这组标记已超过 Photoshop 的 100 个上限。交付时请另存分层兼容副本。')
    return s
  }
  const pos = (e) => clamp((e.clientX - track.getBoundingClientRect().x) / track.clientWidth)
  track.onpointerdown = (e) => {
    if (g.noise || e.button !== 0) return
    const hit = e.target.closest('[data-track]')
    const offset = pos(e)
    let marker
    if (hit) {
      pick(hit.dataset.track, +hit.dataset.index)
      marker = e.altKey && !hit.classList.contains('rampMid') ? add(target, offset, stop()) : stop()
    } else
      marker = add(
        e.clientY < track.getBoundingClientRect().y + track.clientHeight / 2 ? 'opacityStops' : 'stops',
        offset,
      )
    if (!marker) return
    drag = { marker, mid: hit?.classList.contains('rampMid') }
    track.setPointerCapture(e.pointerId)
    track.focus()
    e.preventDefault()
  }
  track.onpointermove = (e) => {
    if (!drag || !track.hasPointerCapture(e.pointerId)) return
    const { marker, mid } = drag
    const off = pos(e)
    if (mid) {
      const left = list()[index() - 1]
      if (left)
        marker.midpoint = Math.max(
          0.01,
          Math.min(0.99, (off - left.offset) / (marker.offset - left.offset || 1)),
        )
      update()
    } else {
      marker.offset = off
      sort(marker)
    }
  }
  track.onlostpointercapture = () => (drag = null)
  track.ondblclick = () => {
    if (!g.noise && target === 'stops') field('color').click()
  }
  track.onkeydown = (e) => {
    if (g.noise) return
    if (['Delete', 'Backspace'].includes(e.key)) cmd('delete').click()
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const s = stop()
      s.offset = clamp(s.offset + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.1 : 0.01))
      sort(s)
    } else return
    e.preventDefault()
  }
  cmd('delete').onclick = () => {
    if (list().length > 2) {
      list().splice(index(), 1)
      pick(target, active)
    }
  }
  cmd('previous').onclick = () => pick(target, active - 1)
  cmd('next').onclick = () => pick(target, active + 1)
  cmd('copy').onclick = () => add(target, clamp(stop().offset + (stop().offset > 0.9 ? -0.05 : 0.05)), stop())
  const read = (e) => {
    const el = e.target,
      k = el.name
    if (el.type === 'number' && (!el.value || +el.value < +el.min || +el.value > +el.max)) return
    if (k === 'type') {
      if (previous && !!previous.noise === (el.value === 'noise')) {
        const swap = g
        g = previous
        previous = swap
      } else {
        previous = g
        g = normalizeGradient({
          ...g,
          stops: undefined,
          opacityStops: undefined,
          noise: undefined,
          ...(el.value === 'noise' ? { noise: {} } : dynamic(gradients[0])),
        })
      }
      active = 0
      target = 'stops'
      return reset()
    }
    if (k === 'method') g.method = el.value
    if (k === 'smoothness') {
      g.smoothness = +el.value / 100
      q('.rampSpread output').textContent = el.value + '%'
    }
    if (g.noise) {
      const n = g.noise
      if (el.dataset.limit) {
        const i = +el.dataset.i,
          v = +el.value / 100
        if (el.dataset.limit === 'min') n.min[i] = Math.min(v, n.max[i])
        else n.max[i] = Math.max(v, n.min[i])
        el.value = 100 * n[el.dataset.limit][i]
      }
      if (k === 'addTransparency' || k === 'restrictColors') {
        n[k] = el.checked
        noiseInputs()
      }
      if (k === 'roughness') n.roughness = +el.value / 100
      if (k === 'colorModel') {
        n.colorModel = el.value
        noiseInputs()
      }
      if (k === 'randomSeed') n.randomSeed = +el.value
    } else {
      const s = stop()
      if (k === 'color') {
        delete s.nativeColor
        s.color = workingStop(doc, el.value)
        s.type = 'user'
      }
      if (k === 'source') {
        // Freeze the resolved document color when detaching a linked pin.
        const resolved = dynamic(g).stops[index()]
        delete s.nativeColor
        Object.assign(s, resolved, { type: el.value })
      }
      if (k === 'location') {
        s.offset = +el.value / 100
        return sort(s)
      }
      if (k === 'opacity') s.opacity = +el.value / 100
      if (k === 'midpoint') s.midpoint = +el.value / 100
    }
    update()
  }
  q('.gradEdit').oninput = safe((e) => {
    if (e.target.type !== 'number') read(e)
  })
  q('.gradEdit').onchange = safe((e) => {
    if (e.target.type === 'number') read(e)
  })
  cmd('seed').onclick = () => {
    g.noise.randomSeed = Math.floor(Math.random() * 2147483647)
    field('randomSeed').value = g.noise.randomSeed
    update()
  }
  q('#findRamp').oninput = displayLibrary
  cmd('add').onclick = safe(() => {
    check(saved.length < 4084, '自定渐变库已满')
    saved.push(value())
    selected = gradients.length + saved.length - 1
    q('#findRamp').value = ''
    displayLibrary()
    q('[data-ramp="' + selected + '"]').scrollIntoView({ block: 'nearest' })
    notice(keep() ? '已存入本机预设' : '已存到当前会话，请导出保存')
  })
  cmd('remove').onclick = () => {
    if (selected < gradients.length) return
    const [old] = saved.splice(selected - gradients.length, 1)
    selected = -1
    keep()
    displayLibrary()
    notice('已移除「' + old.name + '」，点「存为预设」可重新保存当前渐变。')
  }
  cmd('import').onclick = () => q('#rampFile').click()
  q('#rampFile').onchange = safe(async (e) => {
    const file = e.target.files[0]
    if (!file) return
    e.target.value = ''
    check(file.size <= 32 * 1024 * 1024, '渐变库过大')
    const { presets, warnings } = readGradientLibrary(
      new Uint8Array(await file.arrayBuffer()),
      ink.fg,
      ink.bg,
    )
    const i = library().length
    check(presets.length + i <= 4096, '自定义渐变库已满')
    saved.push(...presets)
    if (!keep()) warnings.push('当前会话有效')
    q('#findRamp').value = ''
    displayLibrary()
    load(i)
    q('[data-ramp="' + i + '"]').scrollIntoView({ block: 'nearest' })
    notice(['已导入 ' + presets.length + ' 个渐变', ...warnings].join(' · '))
  })
  cmd('export').onclick = safe(async () => {
    const p = value(),
      ext = field('format').value
    const bytes =
      ext === 'grd'
        ? writeGRD([p])
        : ext === 'ggr'
          ? writeGGR(p, doc)
          : new TextEncoder().encode(JSON.stringify([p], null, 2))
    if (
      await download(
        p.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 100) + '.' + ext,
        bytes,
        'application/octet-stream',
      )
    ) {
      notice(ext === 'ggr' ? '已按 256 段固定 RGB 渐变导出' : '已导出 ' + ext.toUpperCase())
    }
  })
  if (mapping)
    changed = mapping.attach({
      box,
      q,
      field,
      value,
      notice,
      patch(options) {
        Object.assign(g, options)
        update()
      },
      replace(next, index = 0, track = 'stops') {
        g = normalizeGradient(next, doc)
        previous = undefined
        target = g.noise ? 'stops' : track
        active = g.noise ? 0 : Math.min(index, list().length - 1)
        selected = -1
        displayLibrary()
        reset()
      },
      insert(where, swatch) {
        if (g.noise) return notice('杂色渐变不使用色标')
        const found = g.stops.findIndex((s) => Math.abs(s.offset - where) < 1 / 4096)
        if (found === -1) add('stops', where, swatch)
        else {
          if (swatch) {
            delete g.stops[found].nativeColor
            Object.assign(g.stops[found], swatch, { type: 'user' })
          }
          pick('stops', found)
        }
      },
    })
  field('live').checked = true
  if (initial && !g.noise) {
    target = initial.key
    active = Math.max(0, Math.min(initial.index, list().length - 1))
  }
  displayLibrary()
  reset()
}
