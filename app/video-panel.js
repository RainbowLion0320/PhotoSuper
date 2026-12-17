import { btn, escape, showDialog, field, warn, toast } from './ui.js'
import { icon } from './icons.js'
import { check } from '../core/surface.js'
import { flatten, locate } from '../core/document.js'
import { renderMoment, describeTimeline, videoRange } from '../core/timeline.js'
import { seconds, keyTracks } from '../core/timeline-keys.js'
import { exportVideo, playSound } from './movie.js'
import {
  properties,
  titles,
  timelineSettings,
  clipDialog,
  onionDialog,
  soundDialog,
  keyDialog,
} from './video-dialogs.js'

const button = (action, ico, label, caption = '', attrs = '') =>
  btn('video:' + action, ico, label, caption, 14, attrs)
const pct = (v, max) => Math.max(0, Math.min(100, (v * 100) / max)) + '%'
const tc = (time, fps) => {
  const rate = Math.round(fps),
    frame = Math.round(time * fps)
  return [Math.floor(frame / rate / 60), Math.floor(frame / rate) % 60, frame % rate]
    .map((v) => String(v).padStart(2, '0'))
    .join(':')
}
const startOf = (l, kind) => (kind === 'globalLighting' ? 0 : seconds(l.timeline?.start))
const trackOf = (d, l, kind) =>
  (kind === 'globalLighting' ? d.timeline.globalTracks : l.timeline?.tracks)?.find(
    (t) => t.type === keyTracks[kind],
  )
const position = (t, kind, l, k) => startOf(l, kind) + seconds(t.keys[k].time)
const currentKey = (d, l, kind) => {
  const track = trackOf(d, l, kind)
  return (
    track?.keys.findIndex(
      (_, i) => Math.abs(position(track, kind, l, i) - seconds(d.timeline.time)) < 1e-6,
    ) ?? -1
  )
}
function rowsFor(d, l, max) {
  const keys = [
    ...(l.children ? [] : l.placedLayer ? ['transform'] : ['position']),
    'opacity',
    'style',
    'globalLighting',
  ]
  return keys
    .map((kind) => {
      const track = trackOf(d, l, kind)
      const now = currentKey(d, l, kind),
        label = properties[kind]
      const active = track && track.enabled !== false
      const on = active ? ' class="armed"' : ''
      const last = track?.keys.length
      const points =
        track?.keys
          .map((k, i) => {
            const value = position(track, kind, l, i)
            if (value < 0 || value > max) return ''
            const name =
              label + '　' + value.toFixed(3) + ' 秒 · ' + (k.interpolation === 'hold' ? '保持' : '线性')
            return `<button class="timePoint ${i === now ? 'atHead' : ''} ${k.interpolation === 'hold' ? 'held' : ''}" data-point="${kind}" data-key="${i}" title="${name}" aria-label="${name}" style="left:${pct(value, max)}"></button>`
          })
          .join('') || ''
      return `<div class="motionLine propertyLine ${active ? 'activeTrack' : ''}">
   <div class="trackTitle">
   ${button('arm:' + kind, 'Timer', active ? '暂停' + label + '轨道' : '开启' + label + '关键帧', '', on)}
   ${button('edit:' + kind, null, '编辑' + label + '关键帧', label, 'class="propertyLabel"')}
   ${button('back:' + kind, 'ChevronLeft', '上一个' + label + '关键帧', '', last ? '' : 'disabled')}
   ${button('key:' + kind, 'Diamond', now >= 0 ? '删除' + label + '关键帧' : '添加' + label + '关键帧', '', now >= 0 ? 'class="armed"' : '')}
   ${button('forward:' + kind, 'ChevronRight', '下一个' + label + '关键帧', '', last ? '' : 'disabled')}
   </div>
   <div class="lane samples">${points}</div></div>`
    })
    .join('')
}
function strip(start, end, max, name, cls, title) {
  const left = Math.max(0, start),
    right = Math.min(max, end)
  if (left >= right) return ''
  return `<span class="clipBar ${cls}" title="${escape(title)}" style="left:${pct(left, max)};width:${pct(right - left, max)}">${escape(name)}</span>`
}
function rail(d, l, max, selected) {
  const c = l.timeline,
    start = seconds(c?.start)
  const a = start + seconds(c?.inTime),
    b = c ? start + seconds(c.outTime) : max
  const title = l.name + '　' + a.toFixed(3) + ' – ' + b.toFixed(3) + ' 秒'
  return (
    `<div class="motionLine layerLine ${selected ? 'isSelected' : ''}">
 <div class="trackTitle">
 ${button('select:' + l.id, selected ? 'ChevronDown' : 'ChevronRight', l.name, escape(l.name), 'class="selectClip"')}
 ${button('clip:' + l.id, 'Scissors', '修剪 ' + l.name)}</div>
 <div class="lane" data-layer="${l.id}">${strip(a, b, max, l.name, l.outsideClip ? 'inactive' : '', title)}</div></div>` +
    (selected ? rowsFor(d, l, max) : '')
  )
}
function rulers(max, zoom, fps) {
  const divisions = Math.min(100, Math.round(8 * zoom))
  const step = Math.max(1, Math.round((max * fps) / divisions)) / fps
  const values = []
  for (let i = 0; i * step < max - step * 0.3; i++) {
    const tm = i * step
    values.push(`<span style="left:${pct(tm, max)}">${tc(tm, fps)}</span>`)
  }
  return values.join('')
}
export function videoPanel({ root, tab, apply, picture, paint, download, active, select }) {
  const overlay = document.querySelector('#onionOverlay')
  let playing,
    gesture,
    cacheDoc,
    renderGeneration = 0
  const cache = new Map()
  const edit = (action, params = {}) => {
    const operations = Array.isArray(params) ? params : [{ action, ...params }]
    apply(
      operations.map((o) => ({ op: 'timeline', ...o })),
      titles[action],
      tab().selected,
    )
  }
  function flush() {
    stop(false)
    if (tab().doc !== cacheDoc) {
      cache.clear()
      cacheDoc = tab().doc
    }
    renderGeneration++
    overlay.hidden = true
    if (!tab().doc.videoMode) {
      overlay.width = overlay.height = 1
    }
  }
  function sample(d, time) {
    const key = Math.round(time * 1e7)
    if (cache.get(key)) return cache.get(key)
    const image = renderMoment(d, time)
    const n = Math.min(150, Math.floor(22000000 / (d.width * d.height)))
    if (n > 0) {
      if (cache.size >= n) cache.delete(cache.keys().next().value)
      cache.set(key, image)
    }
    return image
  }
  function head(now, t) {
    const cursor = root.querySelector('.motionCursor'),
      out = root.querySelector('.timeIndex')
    if (!cursor || !out) return
    cursor.style.left = pct(now, seconds(t.duration))
    out.textContent = tc(now, t.frameRate)
    const box = root.querySelector('.motionArea'),
      bounds = cursor.getBoundingClientRect(),
      rect = box.getBoundingClientRect()
    if (bounds.left > rect.right - 16 || bounds.left < rect.left + 158)
      box.scrollLeft += bounds.left - rect.left - rect.width * 0.52
  }
  function draw(d, at) {
    overlay.hidden = true
    const src = sample(d, at),
      ctx = picture.getContext('2d')
    ctx.clearRect(0, 0, picture.width, picture.height)
    ctx.drawImage(src, 0, 0)
    head(at, d.timeline)
  }
  function onions(d) {
    const t = d.timeline,
      s = d.onion
    const gen = ++renderGeneration
    if (!s?.enabled || root.hidden || playing) return
    const max = seconds(t.duration),
      now = seconds(t.time)
    const steps = []
    for (let i = Math.max(s.framesBefore, s.framesAfter); i > 0; i--) {
      for (const dir of [-1, 1]) {
        const n = dir === 1 ? s.framesAfter : s.framesBefore
        const at = now + (dir * i * s.frameSpacing) / t.frameRate
        if (i > n || at < 0 || at >= max) continue
        const alpha = s.maxOpacity - ((s.maxOpacity - s.minOpacity) * (i - 1)) / Math.max(1, n - 1)
        steps.push([at, alpha])
      }
    }
    overlay.width = d.width
    overlay.height = d.height
    overlay.style.mixBlendMode = s.blendMode
    const g = overlay.getContext('2d')
    function next() {
      if (gen !== renderGeneration || tab().doc !== d || playing || gesture || !steps.length) return
      const [at, alpha] = steps.shift()
      try {
        g.globalAlpha = alpha
        g.drawImage(sample(d, at), 0, 0)
        overlay.hidden = false
        if (steps.length) requestAnimationFrame(next)
      } catch (e) {
        warn(e)
      }
    }
    requestAnimationFrame(next)
  }
  function stop(restore = true) {
    if (!playing) return
    const { t, d, frame, silence } = playing
    playing = null
    cancelAnimationFrame(frame)
    silence?.()
    root.classList.remove('playing')
    const play = root.querySelector('[data-action="video:play"]')
    if (play) play.innerHTML = icon('Play', 15)
    if (restore && tab() === t && t.doc === d) {
      paint()
      head(seconds(d.timeline.time), d.timeline)
      onions(d)
    }
  }
  function play() {
    if (playing) return stop()
    const t = tab(),
      d = t.doc,
      r = videoRange(d)
    const play = root.querySelector('[data-action="video:play"]')
    if (!play) return
    play.innerHTML = icon('Pause', 15)
    root.classList.add('playing')
    let now = seconds(d.timeline.time)
    if (now < r.from || now >= r.to - 1 / r.fps + 1e-8) now = r.from
    let counter = 0,
      previous = -1,
      start = performance.now()
    playing = { t, d, silence: playSound(t, { ...r, from: now }) }
    function tick() {
      if (!playing || t !== tab() || d !== t.doc || document.hidden) return stop()
      try {
        let index = Math.floor(((performance.now() - start) / 1000 + now - r.from) * r.fps + 1e-6)
        if (index >= r.count) {
          if (d.timeline.repeats && ++counter >= d.timeline.repeats) return stop()
          now = r.from
          start = performance.now()
          index = 0
          previous = -1
          playing.silence?.()
          playing.silence = playSound(t, r)
        }
        if (index !== previous) {
          draw(d, r.at(index))
          previous = index
        }
        playing.frame = requestAnimationFrame(tick)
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
      if (playing && !e.target.closest('[data-action="video:play"]')) stop()
    },
    true,
  )
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop()
  })
  function drag(e) {
    if (e.button !== 0) return
    const node = e.target.closest('.lane')
    if (!node || !tab().doc.videoMode) return
    e.preventDefault()
    const key = e.target.closest('[data-point]'),
      d = tab().doc,
      t = d.timeline,
      l = active()
    const max = seconds(t.duration),
      fps = t.frameRate
    const kind = key?.dataset.point,
      idx = +(key?.dataset.key || 0)
    const at = key ? position(trackOf(d, l, kind), kind, l, idx) : null
    const start = e.clientX,
      layer = node.dataset.layer
    let changed = false,
      pending = null,
      target
    const resolve = (x) => {
      const b = node.getBoundingClientRect()
      const raw = Math.max(0, Math.min(1, (x - b.left) / b.width)) * max
      return Math.min(max, Math.max(0, Math.round(raw * fps) / fps))
    }
    const move = (ev) => {
      if (Math.abs(ev.clientX - start) > 3) changed = true
      target = key && !changed ? at : resolve(ev.clientX)
      if (key && changed) key.style.left = pct(target, max)
      if (!pending)
        pending = requestAnimationFrame(() => {
          pending = null
          if (!gesture || d !== tab().doc) return
          try {
            draw(d, target)
          } catch (e) {
            finish(null)
            warn(e)
          }
        })
    }
    const finish = (ev) => {
      node.onpointermove = node.onpointerup = node.onpointercancel = node.onlostpointercapture = null
      gesture = null
      cancelAnimationFrame(pending)
      if (tab().doc !== d) return
      try {
        paint()
        if (!ev) {
          refresh()
          return
        }
        if (layer && !key && +layer !== tab().id) select(+layer)
        const time = key && !changed ? at : resolve(ev.clientX)
        if (key && changed) {
          const id = kind === 'globalLighting' ? undefined : l.id
          edit('editKey', [
            { action: 'editKey', id, kind, time: at, to: time },
            { action: 'seek', time },
          ])
        } else if (key && (ev.altKey || ev.shiftKey)) {
          const current = trackOf(d, l, kind).keys[idx]
          refresh()
          keyDialog(tab(), l, kind, current, edit)
        } else if (Math.abs(seconds(t.time) - time) > 1e-7) edit('seek', { time })
        else refresh()
      } catch (error) {
        refresh()
        warn(error)
      }
    }
    node.setPointerCapture(e.pointerId)
    gesture = { finish }
    node.onpointermove = move
    node.onpointerup = finish
    node.onlostpointercapture = node.onpointercancel = () => finish(null)
    move(e)
  }
  root.addEventListener('pointerdown', drag)

  function refresh() {
    stop(false)
    const t = tab(),
      d = t.doc
    if (!d.videoMode || root.hidden) return
    if (!d.timeline || d.timelineBlocked) {
      root.innerHTML =
        '<div class="row timeHead">时间轴信息受保护。保留原始记录。<span class="grow"></span>' +
        btn('frame:toggle', 'X', '关闭时间轴') +
        '</div>'
      return
    }
    if (cacheDoc !== d) {
      cache.clear()
      cacheDoc = d
    }
    const s = describeTimeline(d),
      zoom = t.rulerZoom ?? 1,
      now = s.time,
      max = s.duration
    const previous = root.querySelector('.motionArea'),
      oldX = previous?.scrollLeft,
      oldY = previous?.scrollTop,
      oldLayer = previous?.dataset.selected
    const layers = flatten(d.layers).reverse()
    const rails = layers.map((l) => rail(d, l, max, l.id === t.id)).join('')
    const audio =
      s.audio
        ?.flatMap((g, gi) =>
          g.clips.map((c, i) => {
            const ready = t.audioBuffers?.has(c.id)
            const name = (g.muted || c.muted ? '静音 · ' : ready ? '' : '待连接 · ') + (c.name || '音频')
            return `<div class="motionLine soundTrack">
          <div class="trackTitle">${button('audio:' + gi + ':' + i, 'AudioLines', name, escape(name), 'class="selectClip"')}</div>
          <div class="lane">${strip(c.start + c.inTime, c.start + c.outTime, max, name, 'sound', name)}</div></div>`
          }),
        )
        .join('') || ''
    const range = strip(s.workInTime, s.workOutTime, max, '', 'workRange', '工作区域')
    root.innerHTML = `<div class="row timeHead">
     <strong>时间轴</strong>${button('settings', 'Settings2', '时间轴设置', '<span class="timeMode">' + s.fps + ' fps</span>')}
     ${button('first', 'SkipBack', '工作区域起点')}${button('prev', 'ChevronLeft', '上一帧')}${button('play', 'Play', '播放或停止')}${button('next', 'ChevronRight', '下一帧')}${button('last', 'SkipForward', '工作区域末帧')}
     ${button('seek', null, '定位播放头', '<span class="timeIndex">' + tc(now, s.fps) + '</span>')}
     <span class="grow"></span>${button('onion', 'Layers', '启用或关闭洋葱皮', '', 'aria-pressed="' + !!s.onion?.enabled + '"')}
     ${button('export', 'Download', '渲染视频', '<span>渲染视频</span>')}
     ${btn('menu:视频时间轴', 'Menu', '时间轴菜单', '', 15)}${btn('frame:toggle', 'X', '关闭时间轴', '', 15)}
    </div>
    <div class="motionArea" data-selected="${t.id}"><div class="motionStack" style="width:calc(${100 * zoom}% - ${160 * (zoom - 1)}px)">
     <div class="motionLine motionRuler"><div class="trackTitle">图层与属性</div><div class="lane"><div class="ticks">${rulers(max, zoom, s.fps)}</div>${range}</div></div>
     ${rails}${audio}
     <div class="motionLine addSound"><div class="trackTitle">${button('addAudio', 'Plus', '添加音频', '添加音频')}</div><div class="lane"></div></div>
     <div class="motionNeedle"><span class="motionCursor" style="left:${pct(now, max)}"></span></div>
    </div></div>
    <div class="row timeFoot">
     ${button('addAudio', 'AudioLines', '添加音频')}${button('clip', 'Scissors', '修剪当前图层')}${button('onionSettings', 'Blend', '洋葱皮设置')}
     <i class="divider"></i><span class="timeLength">${roundTime(s.workInTime)} – ${roundTime(s.workOutTime)} 秒</span>
     <span class="grow"></span>
     ${button('zoomOut', 'ZoomOut', '缩小时间轴', '', '' + (zoom <= 1 ? 'disabled' : ''))}
     <input type="range" aria-label="时间轴缩放" min="0" max="6" step="1" value="${Math.log2(zoom)}">
     ${button('zoomIn', 'ZoomIn', '放大时间轴', '', zoom >= 64 ? 'disabled' : '')}
    </div>`
    const box = root.querySelector('.motionArea')
    box.scrollLeft = oldX || 0
    box.scrollTop = oldY || 0
    const selected = box.querySelector('.layerLine.isSelected')
    if (selected && String(t.id) !== oldLayer) box.scrollTop = selected.offsetTop - 24
    root.querySelector('input[type=range]').onchange = (e) => {
      t.rulerZoom = 2 ** +e.target.value
      refresh()
    }
    for (const point of box.querySelectorAll('[data-point]')) {
      point.onkeydown = (e) => {
        if (!['Enter', ' '].includes(e.key)) return
        e.stopPropagation()
        e.preventDefault()
        const l = active(),
          kind = point.dataset.point
        keyDialog(t, l, kind, trackOf(d, l, kind).keys[+point.dataset.key], edit)
      }
    }
    head(now, d.timeline)
    onions(d)
  }
  const roundTime = (n) => Math.round(n * 1000) / 1000
  async function command(key) {
    const [action, k, arg] = key.split(':')
    const t = tab(),
      d = t.doc,
      l = active()
    if (action === 'play') return play()
    stop()
    if (action === 'create') {
      check(!d.frameMode && !d.videoMode, '当前已有动画，请使用时间轴设置')
      return timelineSettings(t, action, edit)
    }
    check(d.timeline && d.videoMode && !d.timelineBlocked, '请先创建视频时间轴')
    const now = seconds(d.timeline.time),
      rate = d.timeline.frameRate
    if (action === 'settings') return timelineSettings(t, action, edit)
    if (action === 'onionSettings') return onionDialog(t, edit)
    if (action === 'onion') return edit('onion', { enabled: !d.onion?.enabled })
    if (action === 'addAudio' || action === 'audio')
      return soundDialog(t, k != null ? +k : null, +arg, edit, refresh)
    if (action === 'export') return exportVideo(t, videoRange(d), download)
    if (action === 'clear')
      return showDialog(titles.clear, '保留图层和当前位置。时间设置、关键帧和音轨引用将移除。', '清空', () =>
        edit('clear'),
      )
    if (action === 'clip') return clipDialog(t, k ? locate(d, +k).l : l, edit)
    if (action === 'select') {
      select(+k)
      return
    }
    if (action === 'zoomIn' || action === 'zoomOut') {
      t.rulerZoom = Math.max(1, Math.min(64, (t.rulerZoom ?? 1) * (action === 'zoomOut' ? 0.5 : 2)))
      refresh()
      return
    }
    if (action === 'seek')
      return showDialog(
        titles.seek,
        field('时间（秒）', 'time', Math.round(now * 1e7) / 1e7, 'number', 'min="0" step="any" autofocus'),
        '定位',
        (v) => edit('seek', { time: +v.time }),
      )
    if (['first', 'last', 'prev', 'next'].includes(action)) {
      const r = videoRange(d)
      const i = Math.round((now - r.from) * rate)
      const n = {
        first: 0,
        last: r.count - 1,
        prev: i <= 0 ? r.count - 1 : i - 1,
        next: i >= r.count - 1 ? 0 : i + 1,
      }
      return edit('seek', { time: r.at(Math.max(0, Math.min(r.count - 1, n[action]))) })
    }
    const kind = k || (l.placedLayer ? 'transform' : l.children ? 'opacity' : 'position')
    const id = kind === 'globalLighting' ? undefined : l.id
    const params = { kind, id },
      track = trackOf(d, l, kind),
      i = currentKey(d, l, kind)
    if (action === 'key') return edit(i < 0 ? 'key' : 'removeKey', params)
    if (action === 'edit') return keyDialog(t, l, kind, track?.keys[i], edit)
    if (action === 'arm') {
      if (!track) return edit('key', params)
      return edit('track', { ...params, enabled: track.enabled === false })
    }
    if (action === 'back' || action === 'forward') {
      check(track?.keys.length, '尚无关键帧')
      const values = track.keys.map((_, j) => position(track, kind, l, j))
      const next =
        action === 'back'
          ? (values.findLast((v) => v < now - 1e-6) ?? values.at(-1))
          : (values.find((v) => v > now + 1e-6) ?? values[0])
      return edit('seek', { time: next })
    }
    toast('请选择时间轴操作')
  }
  return {
    refresh,
    flush,
    command,
    keyboard(e) {
      if (playing) {
        stop()
        if (e.code === 'Space' || e.key === 'Escape') return true
      }
      if (root.hidden || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false
      if (gesture && e.key === 'Escape') {
        gesture.finish(null)
        return true
      }
      const action = { PageDown: 'next', PageUp: 'prev', Home: 'first', End: 'last' }[e.key]
      if (!action) return false
      command(action).catch(warn)
      return true
    },
  }
}
