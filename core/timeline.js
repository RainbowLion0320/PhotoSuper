import { check, number } from './surface.js'
import { resources } from './resources.js'
import {
  frameInterval,
  seconds,
  timeValue,
  changed,
  readKey,
  keyTracks,
  keyAt,
  editKeys,
  shiftKeys,
  transformQuad,
  withOrigins,
  loadTracks,
} from './timeline-keys.js'
import { stateOrigin } from './layer-comps.js'
import { moveRecordedLayer } from './geometry.js'
import { assetById } from './linked-data.js'
import { assetFormat, cachedSource, transformSmart, uniqueId } from './smart.js'
import { variantCanvas } from './smart-comps.js'
import { knownTimelineTracks } from './timeline-record.js'
import { metadataEntries } from './layer-metadata.js'
import { openDocument, renderDocument, snapshot } from './document.js'

export const timelineActions = [
  'create',
  'settings',
  'seek',
  'clip',
  'key',
  'removeKey',
  'editKey',
  'track',
  'clear',
  'onion',
  'audio',
  'addAudio',
  'removeAudio',
]
export const onionModes = ['normal', 'multiply', 'screen', 'difference']
const allLayers = (d) =>
  d.layers.flatMap((l) => (l.children ? [l, ...allLayers({ layers: l.children })] : [l]))
const find = (t, kind) => t?.find((track) => track.type === keyTracks[kind])
const value = (tracks, kind, time) => keyAt(find(tracks, kind), time)
const audioFields = ['start', 'duration', 'inTime', 'outTime']
const clock = (v) => Math.round(v * 10000000) / 10000000
const span = (clip) => Object.fromEntries(audioFields.map((k) => [k, clock(seconds(clip[k]))]))
const trackList = (tracks) =>
  tracks?.map((t) => ({
    type: t.type,
    enabled: t.enabled !== false,
    keys: t.keys.map((k) => {
      const { _origin, _edits, time, style, ...v } = k
      return {
        ...v,
        time: clock(seconds(time)),
        effects:
          style &&
          Object.keys(style)
            .filter((e) => !['scale', 'disabled'].includes(e) && style[e] != null)
            .sort(),
      }
    }),
  }))
export function describeClip(l) {
  const t = l.timeline
  if (!t) return
  return {
    ...span(t),
    audioLevel: t.audioLevel,
    autoScope: t.autoScope,
    outside: !!l.outsideClip,
    tracks: trackList(t.tracks),
  }
}
export function describeTimeline(d) {
  if (!d.videoMode) return
  const t = d.timeline
  if (!t) return { blocked: true }
  return {
    fps: t.frameRate,
    ...Object.fromEntries(
      ['time', 'duration', 'workInTime', 'workOutTime'].map((k) => [k, clock(seconds(t[k]))]),
    ),
    repeats: t.repeats,
    globalTracks: trackList(t.globalTracks),
    onion: d.onion,
    audio: t.audioClipGroups?.map(({ id, muted, audioClips }) => ({
      id,
      muted,
      clips: audioClips.map((c) => ({
        id: c.id,
        muted: c.muted,
        level: c.audioLevel,
        ...span(c),
        name: c.frameReader?.link?.name?.split(/[\\/]/).at(-1),
      })),
    })),
    blocked: d.timelineBlocked || undefined,
  }
}
export function videoRange(d, options = {}) {
  const t = d.timeline
  check(t && d.videoMode && !d.timelineBlocked, '请先创建可编辑的视频时间轴')
  const fps = number(options.fps ?? t.frameRate, 1, 240)
  const end = seconds(t.duration)
  const from = number(options.from ?? seconds(t.workInTime), 0, end)
  const to = number(options.to ?? (seconds(t.workOutTime) || end), from, end + 1e-6)
  const count = Math.ceil((to - from) * fps - 1e-6)
  check(count > 0 && count <= 500000, '工作区域没有可播放的画面或过长')
  return { fps, from, to, count, at: (i) => from + i / fps }
}
function checkInside(l, t) {
  const clip = l.timeline
  if (!clip) return false
  const time = t - seconds(clip.start)
  return time + 1e-7 < seconds(clip.inTime) || time >= seconds(clip.outTime) - 1e-7
}
function layerTracksLoaded(l, t) {
  if (!l.timeline) return
  l.timeline = { ...l.timeline, tracks: loadTracks(l.timeline.tracks) }
  l.outsideClip = checkInside(l, seconds(t?.time))
}
export function loadTimeline(d, resourcesIn, scan, warn) {
  const t = resourcesIn?.timelineInformation
  const all = allLayers(d)
  d.onion = resourcesIn?.onionSkins
  d.videoMode = !!(t?.enabled || t?.hasMotion || all.some((l) => l.timeline))
  let blocked = false
  try {
    if (scan) {
      const rs = resources(d.original, scan)
      const count = rs.filter((r) => r.standard && r.id === 1075).length
      if (count !== Number(!!t)) blocked = true
      if (
        t &&
        !knownTimelineTracks(
          rs.find((r) => r.standard && r.id === 1075)?.payload,
          'globalTrackList',
          t.globalTracks,
        )
      )
        blocked = true
      for (const l of all) {
        const b = scan.records[l.source]?.blocks.find((t) => t.key === 'shmd')
        const entries = metadataEntries(d.original, b).filter((r) => r.key === 'tmln')
        if (entries.length !== Number(!!l.timeline)) blocked = true
        if (l.timeline && !knownTimelineTracks(entries[0]?.data, 'trackList', l.timeline.tracks))
          blocked = true
      }
    }
    if (t) {
      d.timeline = {
        ...t,
        globalTracks: loadTracks(t.globalTracks) || [],
        audioClipGroups: withOrigins(t.audioClipGroups)?.map((g) => ({
          ...g,
          audioClips: withOrigins(g.audioClips),
        })),
      }
      if (t.frameRate <= 0 || !Number.isFinite(t.frameRate) || !seconds(t.duration)) blocked = true
      for (const l of all) layerTracksLoaded(l, t)
    } else if (d.videoMode) blocked = true
  } catch {
    blocked = true
  }
  if (blocked) {
    d.timelineBlocked = true
    warn('原稿的时间轴记录不完整，轨道已保护。')
  }
  if (d.videoMode && t?.audioClipGroups?.some((g) => g.audioClips.length))
    warn('保留音频引用。预览不自动读取外部音频文件。')
}
function setTimeline(d, t) {
  d.timeline = t
  d.timelineChanged = true
  d.videoMode = !!t
}
function setTracks(l, tracks, mark) {
  l.timeline = changed(l.timeline, ['trackList'], { tracks })
  mark(l, 'timelineData')
}
function clipFor(t) {
  return {
    _new: true,
    start: timeValue(t, 0),
    duration: t.duration,
    inTime: timeValue(t, 0),
    outTime: t.duration,
    autoScope: false,
    audioLevel: 1,
    tracks: [],
  }
}
function timeFor(t, o) {
  check(o.time == null || o.frame == null, '请指定时间或帧号其中之一')
  const v = o.time ?? (o.frame != null ? number(o.frame, 0, 100000000, true) / t.frameRate : seconds(t.time))
  return timeValue(t, number(v, 0, seconds(t.duration) + 1e-7))
}
const sources = new WeakMap()
function smartSource(d, p, local, depth) {
  const file = assetById(d, p.id)
  if (!file?.data || !['psd', 'psb'].includes(assetFormat(file))) return cachedSource(file, p)
  if (p.stackMode || p.comp > 0 || p.compInfo?.compID > 0) return variantCanvas(file, p, depth)
  if (!sources.has(file)) {
    const child = openDocument(file.data)
    sources.set(file, child.videoMode && !child.timelineBlocked ? child : null)
  }
  const source = sources.get(file)
  if (!source) return variantCanvas(file, p, depth)
  return renderMoment(
    source,
    Math.min(
      Math.max(0, local),
      Math.max(0, seconds(source.timeline.duration) - seconds(source.timeline.frameStep)),
    ),
    depth + 1,
  )
}
function trackPosition(l, dx, dy, mark) {
  if ((dx || dy) && find(l.timeline?.tracks, 'position'))
    setTracks(l, shiftKeys(l.timeline.tracks, dx, dy), mark)
}
function pose(d, l, now, api) {
  const t = l.timeline
  if (!t) return
  l.outsideClip = checkInside(l, now)
  const local = now - seconds(t.start),
    tracks = t.tracks
  const transform = value(tracks, 'transform', local)
  const pos = value(tracks, 'position', local)
  const mark = api.mark
  if (transform && l.placedLayer) {
    const p = l.placedLayer
    const old = p.nonAffineTransform || p.transform
    const quad = transformQuad(p, transform)
    const moved = quad.some((v, i) => Math.abs(v - old[i]) > 1e-5)
    const canvas = api.movement || moved ? smartSource(d, p, local, api.depth || 0) : null
    if (canvas || moved) {
      const dx = Math.round((quad[0] + quad[4] - old[0] - old[4]) / 2)
      const dy = Math.round((quad[1] + quad[5] - old[1] - old[5]) / 2)
      transformSmart(d, l, { quad, canvas, interpolation: 'bicubic' }, mark)
      trackPosition(l, dx, dy, mark)
    }
  } else if (pos && (pos.x || pos.y)) {
    moveRecordedLayer(d, l, pos.x, pos.y, mark)
    trackPosition(l, pos.x, pos.y, mark)
  }
  const opacity = value(tracks, 'opacity', local)
  if (opacity && l.opacity !== opacity.value) {
    l.opacity = Math.min(1, Math.max(0, opacity.value))
    mark(l, 'opacity')
  }
  const fx = value(tracks, 'style', local)
  if (fx && JSON.stringify(fx.style) !== JSON.stringify(l.effects)) {
    if (l.styleOrigin?.order) l.styleOrigin = { ...l.styleOrigin, order: undefined }
    l.effects = fx.style
    mark(l, 'effects')
  }
}
function seek(d, time, api) {
  const t = d.timeline,
    now = seconds(time)
  let visual = false
  const update = {
    ...api,
    mark: (l, ...fields) => {
      if (fields.some((v) => v !== 'timelineData')) visual = true
      api.mark(l, ...fields)
    },
    movement: Math.abs(now - seconds(t.time)) > 1e-8,
  }
  for (const l of allLayers(d)) {
    const previous = !!l.outsideClip
    pose(d, l, now, update)
    if (previous !== !!l.outsideClip) visual = true
  }
  const light = value(t.globalTracks, 'globalLighting', now)
  if (light && (light.globalAngle !== d.globalAngle || light.globalAltitude !== d.globalAltitude)) {
    d.globalAngle = light.globalAngle
    d.globalAltitude = light.globalAltitude
    d.lightChanged = true
    if (allLayers(d).some((l) => l.effects)) visual = true
  }
  setTimeline(d, changed(t, ['time'], { time }))
  if (visual) d.recompose = d.timeRendered = true
}
export function renderMoment(d, at, depth = 0) {
  check(depth < 10, '嵌套时间轴层级过深')
  check(d.videoMode && !d.timelineBlocked, '请先创建视频时间轴')
  const next = snapshot(d)
  const time = timeFor(d.timeline, { time: at })
  if (Math.abs(seconds(time) - seconds(d.timeline.time)) > 1e-8) seek(next, time, { mark: () => {}, depth })
  return renderDocument(next)
}
function insertTrack(d, l, o, key, mark) {
  const global = o.kind === 'globalLighting'
  check(global || l, '请选择图层')
  if (!global && !l.timeline) l.timeline = clipFor(d.timeline)
  const local = global ? 0 : seconds(l.timeline.start)
  const duration = global ? d.timeline.duration : l.timeline.duration
  const at = seconds(timeFor(d.timeline, o)) - local
  const time = timeValue(d.timeline, number(at, 0, seconds(duration) + 1e-7))
  const tracks = [...(global ? d.timeline.globalTracks : l.timeline.tracks || [])]
  const i = tracks.findIndex((t) => t.type === keyTracks[o.kind])
  if (o.to != null)
    o = { ...o, newTime: timeValue(d.timeline, number(o.to - local, 0, seconds(duration) + 1e-7)) }
  const track = editKeys(tracks[i], time, o, key)
  if (i < 0 && track) tracks.push(track)
  else if (i >= 0 && track) tracks[i] = track
  else if (i >= 0) tracks.splice(i, 1)
  else throw Error('找不到指定轨道')
  if (global) setTimeline(d, changed(d.timeline, ['globalTrackList'], { globalTracks: tracks }))
  else setTracks(l, tracks, mark)
}
function build(d, o, mark) {
  check(!d.frameMode, '请先转换或清空帧动画')
  check(!d.videoMode, '当前已经是视频时间轴')
  const rate = o.fps ?? 30,
    frameStep = frameInterval(rate),
    base = { frameStep }
  const duration = timeValue(base, number(o.duration ?? 5, 1 / rate, 86400))
  const t = changed(
    {},
    [
      'enab',
      'frameRate',
      'frameStep',
      'time',
      'duration',
      'workInTime',
      'workOutTime',
      'LCnt',
      'hasMotion',
      'globalTrackList',
    ],
    {
      enabled: true,
      hasMotion: true,
      frameRate: rate,
      frameStep,
      time: timeValue(base, 0),
      duration,
      workInTime: timeValue(base, 0),
      workOutTime: duration,
      repeats: number(o.repeats ?? 1, 0, 65535, true),
      globalTracks: [],
    },
  )
  setTimeline(d, t)
  for (const l of allLayers(d)) {
    l.timeline = clipFor(t)
    mark(l, 'timelineData')
  }
}
function timing(d, o, api) {
  const old = d.timeline,
    rate = o.fps ?? old.frameRate
  const t = { ...old, frameStep: o.fps != null ? frameInterval(rate) : old.frameStep }
  const previous = seconds(old.duration)
  const end = o.duration != null ? number(o.duration, 1 / rate, 86400) : previous
  const duration = o.duration != null ? timeValue(t, end) : old.duration
  const from = number(o.workIn ?? Math.min(seconds(t.workInTime), Math.max(0, end - 1 / rate)), 0, end)
  const until = number(
    o.workOut ??
      (Math.abs(previous - seconds(t.workOutTime)) < 1e-7 ? end : Math.min(seconds(t.workOutTime), end)),
    from,
    end + 1e-7,
  )
  check(until > from, '工作区域结束时间需要晚于起始时间')
  const repeats = number(o.repeats ?? old.repeats ?? 1, 0, 65535, true)
  const next = changed(old, ['frameRate', 'frameStep', 'duration', 'workInTime', 'workOutTime', 'LCnt'], {
    frameRate: rate,
    frameStep: t.frameStep,
    duration,
    workInTime: timeValue(t, from),
    workOutTime: timeValue(t, until),
    repeats,
  })
  check(seconds(next.workOutTime) > seconds(next.workInTime), '工作区域不能短于时间单位')
  setTimeline(d, next)
  if (end !== previous) {
    for (const l of allLayers(d)) {
      const c = l.timeline
      if (
        c &&
        Math.abs(seconds(c.duration) - previous) < 1e-8 &&
        seconds(c.start) === 0 &&
        seconds(c.outTime) === previous
      ) {
        l.timeline = changed(c, ['timeScope'], { duration, outTime: duration })
        api.mark(l, 'timelineData')
      }
    }
    if (seconds(t.time) >= end) seek(d, timeValue(t, Math.max(0, end - 1 / rate)), api)
    else if (allLayers(d).some((l) => !!l.outsideClip !== checkInside(l, seconds(t.time))))
      seek(d, t.time, api)
  }
}
function clipEdit(t, old, o) {
  const result = {},
    fields = []
  if (['start', 'inTime', 'outTime', 'duration'].some((k) => o[k] != null)) {
    const duration = number(o.duration ?? seconds(old.duration), 1 / 240, 86400)
    const inTime = number(o.inTime ?? seconds(old.inTime), 0, duration)
    const outTime = number(o.outTime ?? Math.min(seconds(old.outTime), duration), inTime, duration)
    const start = number(o.start ?? seconds(old.start), -86400, seconds(t.duration))
    check(inTime < outTime && start + inTime < seconds(t.duration) && start + outTime > 0, '图层时间范围无效')
    fields.push('timeScope')
    for (const [key, v] of Object.entries({ duration, start, inTime, outTime }))
      result[key] = timeValue(t, v, key === 'start')
    check(seconds(result.outTime) > seconds(result.inTime), '图层区间太短')
  }
  if (o.level != null) {
    fields.push('audioLevel')
    result.audioLevel = number(o.level, 0, 4)
  }
  if (o.muted != null) {
    fields.push('muted')
    check(typeof o.muted === 'boolean', '请设置音频静音开关')
    result.muted = o.muted
  }
  return changed(old, fields, result)
}
function audio(d, o) {
  const t = d.timeline,
    groups = [...(t.audioClipGroups || [])]
  const gi = number(o.group ?? 0, 0, o.action === 'addAudio' ? groups.length : groups.length - 1, true)
  const original = groups[gi] || { id: uniqueId(), muted: false, audioClips: [] }
  const list = [...original.audioClips]
  if (o.action === 'addAudio') {
    const path = String(o.linkPath || '').replaceAll('\\', '/')
    check(
      path.length > 0 &&
        path.length <= 4096 &&
        !/^(\/|[a-z]+:)/i.test(path) &&
        !path.split('/').some((p) => !p || p === '..' || p === '.') &&
        !/[\x00-\x1f]/.test(path),
      '请提供本地相对音频路径',
    )
    const kind = path.split('.').pop().toLowerCase()
    const type = { mp3: 'ImporterMP3', wav: 'ImporterWAV', aif: 'ImporterAIFF', aiff: 'ImporterAIFF' }[kind]
    check(type, '请选择 MP3、WAV 或 AIFF')
    const clip = clipFor(t)
    clip.duration = clip.outTime = timeValue(t, number(o.duration, 1 / 240, 86400))
    const frameReader = {
      type: 1364477522,
      mediaDescriptor: type,
      link: { name: path.split('/').at(-1), fullPath: '', relativePath: path },
    }
    list.push(clipEdit(t, { ...clip, id: uniqueId(), muted: false, frameReader }, o))
  } else {
    const index = number(o.index ?? 0, 0, list.length - 1, true)
    if (o.action === 'removeAudio') list.splice(index, 1)
    else list[index] = clipEdit(t, list[index], o)
  }
  const group = changed(original, ['audioClipList'], { audioClips: list })
  if (o.muteGroup != null) {
    check(typeof o.muteGroup === 'boolean', '请设置音频组静音开关')
    groups[gi] = changed(group, ['muted'], { muted: o.muteGroup })
  } else groups[gi] = group
  setTimeline(d, changed(t, ['audioClipGroupList'], { audioClipGroups: groups }))
}
export function editTimeline(d, o, api) {
  const { mark, locate } = api
  check(timelineActions.includes(o.action), '未识别的时间轴命令')
  check(!d.timelineBlocked && !d.fixedChannels, '当前文档的时间轴不可修改')
  if (o.action === 'create') return build(d, o, mark)
  const t = d.timeline
  check(d.videoMode && t, '请先创建视频时间轴')
  if (o.action === 'seek') return seek(d, timeFor(t, o), api)
  if (o.action === 'settings') return timing(d, o, api)
  if (o.action === 'clear') {
    for (const l of allLayers(d)) {
      if (l.timeline) {
        l.timeline = undefined
        l.outsideClip = false
        mark(l, 'timelineData')
      }
    }
    setTimeline(d, undefined)
    d.resetVideo = true
    d.onion = undefined
    d.onionChanged = true
    d.recompose = d.timeRendered = true
    return
  }
  if (o.action === 'onion') {
    const previous = d.onion || {},
      mode = o.mode ?? previous.blendMode ?? 'normal'
    check(onionModes.includes(mode), '未识别的洋葱皮混合模式')
    const enabled = o.enabled ?? previous.enabled ?? true
    check(typeof enabled === 'boolean', '请指定洋葱皮开关')
    const minOpacity = number(o.minOpacity ?? previous.minOpacity ?? 0.15, 0, 1)
    const maxOpacity = number(o.maxOpacity ?? previous.maxOpacity ?? 0.4, minOpacity, 1)
    d.onion = {
      enabled,
      framesBefore: number(o.before ?? previous.framesBefore ?? 1, 0, 12, true),
      framesAfter: number(o.after ?? previous.framesAfter ?? 1, 0, 12, true),
      frameSpacing: number(o.spacing ?? previous.frameSpacing ?? 1, 1, 240, true),
      minOpacity: Math.round(minOpacity * 100) / 100,
      maxOpacity: Math.round(maxOpacity * 100) / 100,
      blendMode: mode,
    }
    d.onionChanged = true
    return
  }
  if (['audio', 'addAudio', 'removeAudio'].includes(o.action)) return audio(d, o)
  const l = o.kind === 'globalLighting' ? null : locate(d, o.id).l
  if (l) check(!l.locked, '该图层已锁定')
  if (o.action === 'clip') {
    check(l, '请指定剪辑图层')
    check(o.muted == null, '图层声音请通过 level 设置音量，0 表示静音')
    l.timeline = clipEdit(t, l.timeline || clipFor(t), o)
    mark(l, 'timelineData')
  } else {
    check(Object.hasOwn(keyTracks, o.kind), '请指定关键帧属性')
    if (o.kind === 'transform') check(l.placedLayer, '请先转换为智能对象')
    if (o.kind === 'position') check(!l.children, '请为组内图层分别设置位置关键帧')
    const key = o.action === 'key' ? readKey(d, l, o) : null
    insertTrack(d, l, o, key, mark)
  }
  seek(d, t.time, api)
}
export function noteTimelineEdits(before, d, o, mark) {
  if (
    !before.videoMode ||
    before.timelineBlocked ||
    [
      'timeline',
      'select',
      'guide',
      'path',
      'channel',
      'imageSize',
      'canvasSize',
      'rotateCanvas',
      'crop',
      'trim',
      'revealAll',
    ].includes(o.op)
  )
    return
  const old = new Map(allLayers(before).map((l) => [l.id, l]))
  const now = seconds(d.timeline.time)
  for (const l of allLayers(d)) {
    const prev = old.get(l.id)
    if (!prev) {
      if (!l.timeline) l.timeline = clipFor(d.timeline)
      mark(l, 'timelineData')
      continue
    }
    const tracks = l.timeline?.tracks
    if (!tracks?.length) continue
    const capture = (kind) => {
      const tr = find(tracks, kind)
      if (!tr || tr.enabled === false) return
      const p = { op: 'timeline', action: 'key', kind, time: now, id: l.id }
      const local = now - seconds(l.timeline.start)
      if (local < 0 || local > seconds(l.timeline.duration)) return
      insertTrack(d, l, p, readKey(d, l, p), mark)
    }
    if (l.opacity !== prev.opacity) capture('opacity')
    if (l.effects !== prev.effects) capture('style')
    if (
      [
        'move',
        'transform',
        'smartTransform',
        'editShape',
        'editText',
        'vectorMask',
        'comp',
        'align',
        'distribute',
      ].includes(o.op)
    ) {
      const [x, y] = stateOrigin(prev),
        [u, v] = stateOrigin(l)
      const dx = Math.round(u - x),
        dy = Math.round(v - y)
      if (dx || dy) {
        trackPosition(l, dx, dy, mark)
        capture('position')
      }
      if (l.placedLayer && l.placedLayer !== prev.placedLayer) capture('transform')
    }
  }
}
