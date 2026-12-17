import { choose, field, showDialog, escape, toast } from './ui.js'
import { seconds, currentTransform } from '../core/timeline-keys.js'
import { describeTimeline, describeClip } from '../core/timeline.js'
import { stateOrigin } from '../core/layer-comps.js'
import { check } from '../core/surface.js'
import { audioFile } from './movie.js'
export const properties = {
  position: '位置',
  opacity: '不透明度',
  style: '样式',
  transform: '变换',
  globalLighting: '全局光',
}
export const titles = {
  create: '创建视频时间轴',
  settings: '时间轴设置',
  seek: '定位播放头',
  clip: '修剪剪辑',
  key: '设置关键帧',
  editKey: '编辑关键帧',
  removeKey: '删除关键帧',
  track: '切换关键帧轨道',
  clear: '清空视频时间轴',
  onion: '洋葱皮设置',
  addAudio: '添加音频',
  removeAudio: '删除音频',
  audio: '音频选项',
}
const interpolation = { linear: '线性', hold: '保持' }
const round = (n) => Math.round(n * 1000000) / 1000000
const numeric = (title, key, v, attrs = '') => field(title, key, round(v), 'number', 'step="any" ' + attrs)
const numberValues = (v, keys) =>
  Object.fromEntries(
    keys
      .split(' ')
      .filter((k) => v[k] != null)
      .map((k) => [k, +v[k]]),
  )
const toggle = (name, label, value = false) =>
  `<label><input type="checkbox" name="${name}" ${value ? 'checked' : ''}> ${label}</label>`
const chooseAudio =
  '<label class="filePrompt">选择音频<input type="file" name="file" accept=".wav,.mp3,.aiff,.aif"></label>'
export function timelineSettings(t, action, edit) {
  const current = describeTimeline(t.doc),
    create = action === 'create'
  const fps = current?.fps ?? 30
  showDialog(
    titles[action],
    numeric('帧速率', 'fps', fps, 'min="1" max="240" autofocus') +
      numeric('持续时间（秒）', 'duration', current?.duration ?? 5, 'min="0.004" max="86400"') +
      (create
        ? ''
        : numeric('工作区域起点', 'workIn', current.workInTime) +
          numeric('工作区域终点', 'workOut', current.workOutTime)) +
      field('循环次数', 'repeats', current?.repeats ?? 0, 'number', 'min="0" max="65535"') +
      '<small>时间以秒为单位，循环次数为 0 时持续播放。</small>',
    create ? '创建' : '确定',
    (v) => {
      const values = numberValues(v, 'fps duration workIn workOut repeats')
      if (
        !create &&
        Math.abs(current.duration - current.workOutTime) < 1e-6 &&
        Math.abs(values.workOut - current.workOutTime) < 1e-6
      )
        values.workOut = values.duration
      t.timelineVisible = true
      edit(action, values)
    },
  )
}
export function onionDialog(t, edit) {
  const s = t.doc.onion || {}
  showDialog(
    titles.onion,
    toggle('enabled', '启用洋葱皮', s.enabled ?? true) +
      numeric('前面的帧', 'before', s.framesBefore ?? 1, 'min="0" max="12"') +
      numeric('后面的帧', 'after', s.framesAfter ?? 1, 'min="0" max="12"') +
      numeric('帧间距', 'spacing', s.frameSpacing ?? 1, 'min="1" max="240"') +
      numeric('最大不透明度 %', 'max', (s.maxOpacity ?? 0.4) * 100, 'min="0" max="100"') +
      numeric('最小不透明度 %', 'min', (s.minOpacity ?? 0.15) * 100, 'min="0" max="100"') +
      choose(
        '混合模式',
        'mode',
        { normal: '正常', multiply: '正片叠底', screen: '滤色', difference: '差值' },
        s.blendMode || 'normal',
      ),
    '确定',
    (v) =>
      edit('onion', {
        enabled: !!v.enabled,
        mode: v.mode,
        ...numberValues(v, 'before after spacing'),
        minOpacity: +v.min / 100,
        maxOpacity: +v.max / 100,
      }),
  )
}
function timing(c) {
  return (
    numeric('起点偏移（秒）', 'start', c.start) +
    numeric('入点（秒）', 'inTime', c.inTime, 'min="0"') +
    numeric('出点（秒）', 'outTime', c.outTime, 'min="0"') +
    numeric('音量 %', 'level', (c.level ?? c.audioLevel ?? 1) * 100, 'min="0" max="400"')
  )
}
export function clipDialog(t, l, edit) {
  const c = describeClip(l) || {
    duration: seconds(t.doc.timeline.duration),
    start: 0,
    inTime: 0,
    outTime: seconds(t.doc.timeline.duration),
  }
  showDialog(
    titles.clip,
    '<strong>' +
      escape(l.name) +
      '</strong>' +
      numeric('素材时长（秒）', 'duration', c.duration) +
      timing(c) +
      '<small>时间轴上的可见区间为起点偏移加上入点和出点。出点不包含在区间内。</small>',
    '确定',
    (v) =>
      edit('clip', { id: l.id, ...numberValues(v, 'duration start inTime outTime'), level: +v.level / 100 }),
  )
}
export function soundDialog(t, group, index, edit, refresh) {
  const add = group == null
  const audio = describeTimeline(t.doc).audio
  const c = add ? null : audio[group].clips[index]
  const ready = c && t.audioBuffers?.has(c.id)
  let form
  const note = add
    ? '仅保存相对文件名。请将原音频和 PSD 放在一起。'
    : ready
      ? '已连接本机音频。'
      : '当前仅保留引用，选择同名音频可重新连接。'
  showDialog(
    add ? titles.addAudio : titles.audio,
    (c ? '<strong>' + escape(c.name) + '</strong>' : '') +
      chooseAudio +
      (add
        ? numeric('开始（秒）', 'start', seconds(t.doc.timeline.time)) +
          numeric('音量 %', 'level', 100, 'min="0" max="400"')
        : timing(c) +
          toggle('muted', '静音', c.muted) +
          toggle('muteGroup', '静音整组', audio[group].muted) +
          toggle('remove', '从时间轴移除此剪辑')) +
      '<small>' +
      note +
      '</small>',
    add ? '添加' : '确定',
    async (v) => {
      if (v.remove) return edit('removeAudio', { group, index })
      const f = form.elements.file.files[0]
      if (f && c) check(c.name === f.name, '文件名不一致，请选择同名文件或另行添加音频')
      const buffer = f || add ? await audioFile(f) : null
      const data = { ...numberValues(v, 'start inTime outTime'), level: +v.level / 100 }
      if (add) edit('addAudio', { ...data, linkPath: f.name, duration: buffer.duration })
      else edit('audio', { ...data, group, index, muted: !!v.muted, muteGroup: !!v.muteGroup })
      if (buffer) {
        t.audioBuffers ??= new Map()
        const id = c?.id ?? t.doc.timeline.audioClipGroups[0].audioClips.at(-1).id
        t.audioBuffers.set(id, buffer)
        refresh()
        toast('已连接 ' + f.name)
      }
    },
    (f) => {
      form = f
    },
  )
}
export function keyDialog(t, l, kind, key, edit) {
  const global = kind === 'globalLighting',
    d = t.doc
  const id = global ? undefined : l.id
  const at = key ? seconds(key.time) + (global ? 0 : seconds(l.timeline.start)) : seconds(d.timeline.time)
  const [x, y] = stateOrigin(l)
  let fields = ''
  if (kind === 'position')
    fields = numeric('水平位置', 'x', x + (key?.x || 0)) + numeric('垂直位置', 'y', y + (key?.y || 0))
  if (kind === 'opacity')
    fields = numeric('不透明度 %', 'opacity', (key?.value ?? l.opacity) * 100, 'min="0" max="100"')
  if (kind === 'transform') {
    const p = key || currentTransform(l)
    fields =
      numeric('中心 X', 'x', p.translation.x) +
      numeric('中心 Y', 'y', p.translation.y) +
      numeric('宽度 %', 'width', p.scale.x * 100) +
      numeric('高度 %', 'height', p.scale.y * 100) +
      numeric('旋转 °', 'rotation', p.rotation) +
      numeric('水平斜切 °', 'skewX', p.skew.x) +
      numeric('垂直斜切 °', 'skewY', p.skew.y)
  }
  if (kind === 'style')
    fields = choose(
      '样式',
      'style',
      { ...(key ? { keep: '保留此帧样式' } : {}), current: '记录当前图层样式', clean: '无样式' },
      key ? 'keep' : 'current',
    )
  if (global)
    fields =
      numeric('角度 °', 'angle', key?.globalAngle ?? d.globalAngle ?? 120) +
      numeric('高度 °', 'altitude', key?.globalAltitude ?? d.globalAltitude ?? 30)
  const controls =
    numeric('时间（秒）', 'time', at, 'min="0" autofocus') +
    choose('插值', 'interpolation', interpolation, key?.interpolation || 'linear')
  const body = controls + fields + (key ? toggle('remove', '删除关键帧') : '')
  showDialog(properties[kind] + '关键帧', body, '确定', (v) => {
    const params = { id, kind, time: at }
    if (v.remove) return edit('removeKey', params)
    const change = { ...params, interpolation: v.interpolation }
    const data = numberValues(v, 'x y rotation skewX skewY angle altitude')
    if (kind === 'opacity') data.value = +v.opacity / 100
    if (kind === 'transform') {
      data.scaleX = +v.width / 100
      data.scaleY = +v.height / 100
    }
    if (kind === 'style') data.clearStyle = v.style === 'clean'
    if (key) {
      const commands = [{ action: 'editKey', ...change, to: +v.time }]
      if (v.style !== 'keep') {
        const changed = Object.keys(data).some((k) => {
          if (k === 'clearStyle') return true
          if (kind === 'position') return Math.abs((k === 'x' ? x : y) + key[k] - data[k]) > 1e-6
          if (kind === 'transform' && ['x', 'y'].includes(k))
            return Math.abs(key.translation[k] - data[k]) > 1e-6
          if (kind === 'transform' && ['scaleX', 'scaleY', 'skewX', 'skewY'].includes(k))
            return Math.abs(key[k.slice(0, -1)][k.slice(-1).toLowerCase()] - data[k]) > 1e-6
          if (global) return key[k === 'angle' ? 'globalAngle' : 'globalAltitude'] !== data[k]
          return Math.abs(key[k] - data[k]) > 1e-6
        })
        if (changed) commands.push({ action: 'key', ...change, ...data, time: +v.time })
      }
      return edit('editKey', commands)
    }
    return edit('key', { ...change, ...data, time: +v.time })
  })
}
