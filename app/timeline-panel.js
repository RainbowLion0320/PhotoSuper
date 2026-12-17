import { videoPanel } from './video-panel.js'
import { btn, escape, options, choose, field, showDialog, warn, toast } from './ui.js'
import { icon } from './icons.js'
import { check } from '../core/surface.js'
import { sequence, frameItems } from '../core/frames.js'
import { animate, renderFrame, frameSheet } from '../core/animation-io.js'
import { exportDialog } from './bulk-export.js'

const labels = {
  create: '创建帧动画',
  fromLayers: '从图层建立帧',
  apply: '切换动画帧',
  duplicate: '复制帧',
  add: '新建帧',
  delete: '删除帧',
  clear: '清空动画',
  reverse: '反转帧',
  reorder: '移动帧',
  timing: '帧延迟与处置',
  loop: '循环次数',
  tween: '过渡',
  unify: '统一图层属性',
  update: '更新帧',
  show: '帧可见性',
}
const loopOptions = { 0: '永远', 1: '一次', 3: '三次', custom: '其他…' }
const choices = { auto: '自动', none: '不处置', dispose: '处置' }
const boxes = (fields) =>
  `<div class="compChecks">${fields.map(([k, name, value]) => `<label><input type="checkbox" name="${k}" ${value ? 'checked' : ''}> ${name}</label>`).join('')}</div>`
const n = (value) => String(value).padStart(2, '0')

export function timelinePanel({ tab, apply, picture, paint, download, active, select }) {
  const root = document.querySelector('#timeline')
  const video = videoPanel({ root, tab, apply, picture, paint, download, active, select })
  let generation = 0,
    playing = null,
    cache = new Map(),
    lastDoc = null
  const cacheLimit = (d) => Math.min(180, Math.floor(20000000 / (d.width * d.height)))
  const edit = (action, params = {}) =>
    apply({ op: 'frame', action, ...params }, labels[action], tab().selected)
  const iconButton = (key, ico, label, disabled = false) =>
    btn('frame:' + key, ico, label, '', 15, disabled ? 'disabled' : '')
  function frame(d, index) {
    if (lastDoc !== d) {
      cache.clear()
      lastDoc = d
    }
    const old = cache.get(index)
    if (old) return old
    const image = renderFrame(d, index)
    const limit = cacheLimit(d)
    if (limit) {
      if (cache.size >= limit) cache.delete(cache.keys().next().value)
      cache.set(index, image)
    }
    return image
  }
  function stop(restore = true) {
    if (!playing) return
    clearTimeout(playing.timer)
    const doc = playing.d
    playing = null
    root.classList.remove('playing')
    root.querySelector('.onScreen')?.classList.remove('onScreen')
    const b = root.querySelector('[data-action="frame:play"]')
    if (b) {
      b.innerHTML = icon('Play', 15)
      b.title = '播放'
    }
    if (restore && doc === tab().doc) {
      paint()
      const s = sequence(doc)
      root.querySelector('.timeIndex').textContent = n(s.activeFrame + 1) + ' / ' + n(s.frames.length)
      root.querySelector('.frameTile.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }
  function play() {
    if (playing) return stop()
    const t = tab(),
      d = t.doc,
      seq = sequence(d),
      items = frameItems(d)
    check(items.length, '请先建立帧动画')
    let i = seq.activeFrame,
      loops = 0
    const ctrl = root.querySelector('[data-action="frame:play"]')
    if (!ctrl) return
    ctrl.innerHTML = icon('Pause', 15)
    ctrl.title = '停止播放'
    root.classList.add('playing')
    playing = { d }
    const tick = () => {
      if (t !== tab() || d !== t.doc || document.hidden || !playing) return stop()
      try {
        if (i >= items.length) {
          if (seq.repeats && ++loops >= seq.repeats) return stop()
          i = 0
        }
        const start = performance.now(),
          image = frame(d, i)
        const ctx = picture.getContext('2d')
        ctx.clearRect(0, 0, picture.width, picture.height)
        ctx.drawImage(image, 0, 0)
        root.querySelector('.onScreen')?.classList.remove('onScreen')
        const node = root.querySelector('[data-findex="' + i + '"]')
        node.classList.add('onScreen')
        node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        root.querySelector('.timeIndex').textContent = n(i + 1) + ' / ' + n(items.length)
        const ms = Math.max(16, items[i].delay * 1000)
        i++
        playing.timer = setTimeout(tick, Math.max(0, ms - performance.now() + start))
      } catch (e) {
        stop()
        warn(e)
      }
    }
    tick()
  }
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (playing && !e.target.closest('[data-action="frame:play"]')) stop()
    },
    true,
  )
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop()
  })
  function refresh() {
    stop(false)
    const t = tab(),
      d = t.doc
    if (lastDoc !== d) {
      cache.clear()
      lastDoc = d
    }
    const gen = ++generation
    video.flush()
    root.hidden = !(t.timelineVisible ?? (d.frameMode || d.videoMode))
    if (root.hidden) {
      root.replaceChildren()
      return
    }
    if (d.videoMode) return video.refresh()
    const seq = sequence(d),
      items = d.frameMode ? frameItems(d) : []
    const old = root.querySelector('.frameStrip')?.scrollLeft || 0
    const index = seq?.activeFrame || 0
    const sum = items.reduce((n, f) => n + f.delay, 0)
    const loops = Object.hasOwn(loopOptions, seq?.repeats)
      ? loopOptions
      : { ...loopOptions, [seq?.repeats]: seq?.repeats + ' 次' }
    const header = `<div class="row timeHead"><strong>时间轴</strong>${items.length ? `<span class="timeMode">帧动画</span><span class="timeIndex">${n(index + 1)} / ${n(items.length)}</span><span class="timeLength">${sum.toFixed(2)} 秒</span>` : ''}
   <span class="grow"></span>${items.length ? btn('frame:export', 'Download', '导出动画', '导出动画', 14) : ''}${btn('menu:时间轴', 'Menu', '时间轴菜单', '', 15)}${iconButton('toggle', 'X', '关闭时间轴')}</div>`
    if (!items.length) {
      root.innerHTML =
        header +
        `<div class="timeStart">${btn('video:create', 'Clapperboard', '创建视频时间轴', '创建视频时间轴')}${btn('frame:create', 'Film', '创建帧动画', '创建帧动画')}${btn('frame:fromLayers', 'Layers', '从图层建立帧', '从图层建立帧')}</div>`
      return
    }
    root.innerHTML =
      header +
      `<div class="frameStrip" aria-label="动画帧">${items
        .map(
          (
            f,
            i,
          ) => `<div class="frameTile ${index === i ? 'current' : ''}" draggable="true" data-findex="${i}">
     <button class="timePreview" data-action="frame:apply:${i}" aria-label="第 ${i + 1} 帧" aria-pressed="${index === i}"><canvas width="108" height="72"></canvas><span>${i + 1}</span></button>
     <button class="timeDelay" title="延迟和处置方法" data-action="frame:timing:${i}">${f.delay} s ${icon('ChevronDown', 10)}</button>
    </div>`,
        )
        .join('')}</div>
    <div class="row timeFoot">
     <select id="repeats" aria-label="动画循环">${options(loops, String(seq.repeats ?? 0))}</select>
     ${iconButton('first', 'SkipBack', '第一帧')}${iconButton('prev', 'ChevronLeft', '上一帧')}${iconButton('play', 'Play', '播放或停止', items.length < 2)}${iconButton('next', 'ChevronRight', '下一帧')}${iconButton('last', 'SkipForward', '最后一帧')}
     <i class="divider"></i>${iconButton('tween', 'Blend', '在相邻帧之间创建过渡', items.length < 2)}${iconButton('duplicate', 'SquarePlus', '复制当前帧')}${iconButton('delete', 'Trash2', '删除当前帧', items.length < 2)}${iconButton('reverse', 'ArrowLeftRight', '反转帧', items.length < 2)}
     <span class="grow"></span>${btn('frame:unify', 'Link2', '对所选图层统一位置、样式和可见性', '<span>统一图层</span>', 13)}
    </div>`
    const strip = root.querySelector('.frameStrip')
    strip.scrollLeft = old
    strip.querySelector('.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const repeat = root.querySelector('#repeats')
    repeat.onchange = () => {
      const value = repeat.value
      repeat.value = String(seq.repeats || 0)
      if (value === 'custom') command('loop')
      else
        try {
          edit('loop', { repeats: +value })
        } catch (e) {
          warn(e)
        }
    }
    let dragging
    strip.ondragstart = (e) => {
      const tile = e.target.closest('.frameTile')
      if (!tile) return
      dragging = +tile.dataset.findex
      e.dataTransfer.setData('application/x-photosuper-frame', String(dragging))
      e.stopPropagation()
    }
    const clearHover = () => strip.querySelector('.frameDrop')?.classList.remove('frameDrop')
    strip.ondragover = (e) => {
      if (dragging == null) return
      e.preventDefault()
      e.stopPropagation()
      clearHover()
      e.target.closest('.frameTile')?.classList.add('frameDrop')
    }
    strip.ondragend = () => {
      dragging = null
      clearHover()
    }
    strip.ondrop = (e) => {
      if (dragging == null) return
      e.preventDefault()
      e.stopPropagation()
      const tile = e.target.closest('.frameTile')
      if (tile && +tile.dataset.findex !== dragging)
        try {
          edit('reorder', { index: dragging, to: +tile.dataset.findex })
        } catch (err) {
          warn(err)
        }
      dragging = null
      clearHover()
    }
    const previews = () => {
      if (gen !== generation || tab().doc !== d || !root.isConnected || root.hidden) return
      const box = strip.getBoundingClientRect()
      const candidates = [...strip.querySelectorAll('canvas:not([data-ready])')]
      const node = candidates.find((c) => {
        const rect = c.getBoundingClientRect()
        return rect.right > box.left && rect.left < box.right
      })
      if (!node) return
      node.dataset.ready = '1'
      try {
        const i = +node.closest('[data-findex]').dataset.findex
        const ctx = node.getContext('2d'),
          ratio = Math.min(node.width / d.width, node.height / d.height)
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(
          frame(d, i),
          (node.width - d.width * ratio) / 2,
          (node.height - d.height * ratio) / 2,
          d.width * ratio,
          d.height * ratio,
        )
      } catch (e) {
        node.title = e.message
      }
      requestAnimationFrame(previews)
    }
    strip.onscroll = () => requestAnimationFrame(previews)
    strip.onwheel = (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && strip.scrollWidth > strip.offsetWidth) {
        strip.scrollLeft += e.deltaY
        e.preventDefault()
      }
    }
    requestAnimationFrame(previews)
  }
  function exportMotion(t) {
    const d = t.doc
    let form,
      busy = false
    showDialog(
      '导出动画',
      choose('文件格式', 'format', { gif: 'GIF · 256 色以内', apng: '动画 PNG · 支持半透明' }, 'gif') +
        choose(
          '图像尺寸',
          'maxSize',
          {
            0: '原始尺寸',
            1600: '长边至多 1600 px',
            1024: '长边至多 1024 px',
            640: '长边至多 640 px',
            320: '长边至多 320 px',
          },
          '0',
        ) +
        field('循环次数', 'loops', sequence(d).repeats ?? 0, 'number', 'min="0" max="65535"') +
        `<small data-progress>循环次数为 0 时持续循环。GIF 将半透明像素按 50% 阈值转换。</small>`,
      '导出',
      async (v) => {
        check(!busy, '正在导出')
        busy = true
        const opened = () => form.isConnected && form.closest('dialog')?.open
        const button = form.querySelector('.primary')
        button.disabled = true
        try {
          const { bytes, frames } = await animate(
            d,
            { format: v.format, repeats: +v.loops, maxSize: +v.maxSize || undefined },
            async (i, count) => {
              if (!opened()) throw Error('取消导出')
              form.querySelector('[data-progress]').textContent = '正在编码 ' + (i + 1) + ' / ' + count
              await new Promise((r) => requestAnimationFrame(r))
            },
          )
          if (!opened()) return false
          const ext = v.format === 'gif' ? 'gif' : 'png'
          if (await download(t.name.replace(/\.[^.]+$/, '') + '-动画.' + ext, bytes, 'image/' + ext))
            toast('已导出 ' + frames + ' 帧动画')
        } catch (e) {
          if (opened()) throw e
          return false
        } finally {
          busy = false
          button.disabled = false
        }
      },
      (f) => {
        form = f
      },
    )
  }
  async function command(value) {
    const [kind, nth] = value.split(':')
    const t = tab(),
      d = t.doc,
      seq = sequence(d),
      items = frameItems(d)
    if (kind === 'toggle') {
      stop()
      t.timelineVisible = root.hidden
      refresh()
      return
    }
    if (d.videoMode && ['export', 'play'].includes(kind)) return video.command(kind)
    if (d.videoMode && kind === 'archive') return exportDialog(t, 'frames', '视频序列', download)
    if (d.videoMode && kind === 'sheet') {
      const sheet = frameSheet(d)
      const blob = await new Promise((r) => sheet.toBlob(r))
      check(blob, '输出分镜表失败')
      return download(t.name.replace(/\.[^.]+$/, '') + '-分镜.png', blob, 'image/png')
    }
    if (kind === 'play') return play()
    stop()
    if (kind === 'create' || kind === 'fromLayers') {
      t.timelineVisible = true
      if (kind === 'fromLayers')
        return showDialog(
          labels[kind],
          boxes([
            ['only', '仅所选顶层图层', false],
            ['reverse', '从上到下', false],
          ]) +
            field('延迟（秒）', 'delay', 0.1, 'number', 'step="0.01" min="0" max="655.35"') +
            (d.frameMode ? '<div class="warn">此操作会替换当前帧序列。可撤销。</div>' : ''),
          '建立',
          (v) =>
            edit(kind, {
              ids: v.only ? t.selected : undefined,
              delay: +v.delay,
              reverse: !!v.reverse,
              replace: true,
            }),
        )
      return edit(kind)
    }
    check(d.frameMode && seq, '请先创建帧动画')
    const index = nth != null ? +nth : seq.activeFrame,
      last = items.length - 1
    if (kind === 'export') return exportMotion(t)
    if (kind === 'archive') return exportDialog(t, 'frames', '动画帧', download)
    if (kind === 'sheet') {
      const sheet = frameSheet(d)
      const blob = await new Promise((r) => sheet.toBlob(r))
      check(blob, '输出分镜表失败')
      return download(t.name.replace(/\.[^.]+$/, '') + '-分镜.png', blob, 'image/png')
    }
    const jump = {
      first: 0,
      last,
      prev: index === 0 ? last : index - 1,
      next: index === last ? 0 : index + 1,
    }
    if (Object.hasOwn(jump, kind)) return edit('apply', { index: jump[kind] })
    if (kind === 'apply') return index !== seq.activeFrame ? edit('apply', { index }) : undefined
    if (kind === 'clear')
      return showDialog('清空帧动画', '全部帧及其时间设置将移除，保留当前画布与图层。', '清空', () =>
        edit('clear'),
      )
    if (kind === 'loop')
      return showDialog(
        '循环次数',
        field('播放次数', 'repeats', seq.repeats ?? 0, 'number', 'min="0" max="65535" autofocus') +
          '<small>0 表示永远循环</small>',
        '确定',
        (v) => edit('loop', { repeats: +v.repeats }),
      )
    if (kind === 'timing') {
      const f = items[index]
      return showDialog(
        '第 ' + (index + 1) + ' 帧',
        field('延迟（秒）', 'delay', f.delay, 'number', 'min="0" max="655.35" step=".01" autofocus') +
          choose('处置方法', 'dispose', choices, f.dispose) +
          boxes([['all', '应用到所有帧', false]]),
        '确定',
        (v) => edit('timing', { index, delay: +v.delay, dispose: v.dispose, all: !!v.all }),
      )
    }
    if (kind === 'tween') {
      const first = index === last
      return showDialog(
        '过渡',
        choose(
          '过渡到',
          'target',
          first
            ? { next: '第一帧', prev: '上一帧' }
            : index
              ? { next: '下一帧', prev: '上一帧' }
              : { next: '下一帧' },
          'next',
        ) +
          field('要添加的帧数', 'count', 3, 'number', 'min="1" max="512" autofocus') +
          boxes([
            ['position', '位置', true],
            ['opacity', '不透明度', true],
            ['effects', '效果', true],
            ['only', '仅所选图层', false],
          ]),
        '添加过渡',
        (v) => {
          check(v.position || v.opacity || v.effects, '至少选一个过渡属性')
          edit('tween', {
            index: v.target === 'prev' ? index - 1 : index,
            wrap: first && v.target === 'next',
            count: +v.count,
            position: !!v.position,
            opacity: !!v.opacity,
            effects: !!v.effects,
            ids: v.only ? t.selected : undefined,
          })
        },
      )
    }
    if (kind === 'unify') {
      const s = active().animationFrameFlags || {}
      const fields = [
        ['unifyLayerPosition', '位置'],
        ['unifyLayerVisibility', '可见性'],
        ['unifyLayerStyle', '图层样式'],
        ['propagateFrameOne', '传播第 1 帧'],
      ]
      return showDialog(
        '统一图层属性',
        '<div>所选 ' +
          t.selected.length +
          ' 个图层将在所有帧中使用当前属性。</div>' +
          boxes(fields.map(([k, label]) => [k, label, s[k]])),
        '确定',
        (v) => {
          edit('unify', { ids: t.selected, ...Object.fromEntries(fields.map(([key]) => [key, !!v[key]])) })
        },
      )
    }
    return edit(kind)
  }
  return {
    refresh,
    command,
    stop,
    video: video.command,
    keyboard(e) {
      if (tab().doc.videoMode) return video.keyboard(e)
      if (playing) {
        stop()
        if (e.code === 'Space' || e.key === 'Escape') return true
      }
      if (root.hidden || !tab().doc.frameMode || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
        return false
      const action = { PageDown: 'next', PageUp: 'prev', Home: 'first', End: 'last' }[e.key]
      if (!action) return false
      command(action).catch(warn)
      return true
    },
  }
}
