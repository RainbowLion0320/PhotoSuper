import { matchVideoDuration, trimOpusPadding } from '../core/movie-duration.js'
import {
  Output,
  BufferTarget,
  Mp4OutputFormat,
  WebMOutputFormat,
  CanvasSource,
  AudioBufferSource,
  canEncodeVideo,
  canEncodeAudio,
  QUALITY_HIGH,
} from 'mediabunny'
import { check } from '../core/surface.js'
import { moviePlan, audioClips } from '../core/movie.js'
import { animate } from '../core/animation-io.js'
import { showDialog, toast, choose, field } from './ui.js'

let playback
const available = (t, r) => audioClips(t.doc, r).map((c) => ({ ...c, buffer: t.audioBuffers?.get(c.clipId) }))
function schedule(context, items) {
  const sources = []
  const now = context.currentTime
  for (const c of items) {
    if (!c.buffer || c.offset >= c.buffer.duration) continue
    const source = context.createBufferSource(),
      volume = context.createGain()
    volume.gain.value = c.level
    source.buffer = c.buffer
    source.connect(volume).connect(context.destination)
    source.start(now + c.delay, c.offset, c.duration)
    sources.push(source)
  }
  return () => {
    for (const s of sources) {
      s.stop()
      s.disconnect()
    }
  }
}
export function playSound(t, r) {
  if (!t.audioBuffers?.size) return
  const items = available(t, r)
  playback ??= new AudioContext()
  if (playback.state === 'suspended') playback.resume().catch(() => {})
  return schedule(playback, items)
}
export async function audioFile(f) {
  check(f && /\.(wav|mp3|aiff?)$/i.test(f.name), '请选择 WAV、MP3 或 AIFF 文件')
  check(f.size > 0 && f.size <= 128 * 1024 * 1024, '音频文件须小于 128 MiB')
  const context = new OfflineAudioContext(2, 1, 48000)
  const decoded = await context.decodeAudioData(await f.arrayBuffer())
  check(decoded.duration > 0, '文件没有音频内容')
  return decoded
}
async function mix(t, r) {
  const clips = available(t, r)
  if (!clips.length) return
  check(
    clips.every((c) => c.buffer),
    '请先在音轨中重新连接音频，或关闭导出声音',
  )
  check(r.duration <= 600, '超过 10 分钟的音频请用本地命令行导出')
  const offline = new OfflineAudioContext(2, Math.round(48000 * r.duration), 48000)
  schedule(offline, clips)
  return offline.startRendering()
}
async function encode(t, params, progress) {
  const plan = moviePlan(t.doc, params),
    { width, height, fps } = plan
  const mp4 = params.format === 'mp4',
    codec = mp4 ? 'avc' : 'vp9',
    audioCodec = mp4 ? 'aac' : 'opus'
  const settings = { quality: QUALITY_HIGH }
  check(
    await canEncodeVideo(codec, { width, height, frameRate: fps, ...settings }),
    '当前设备无法编码此尺寸和格式。可选择更小的尺寸、另一种格式或使用本地命令行。',
  )
  const sound = params.sound ? await mix(t, plan) : null
  if (sound)
    check(
      await canEncodeAudio(audioCodec, { numberOfChannels: 2, sampleRate: 48000, bitrate: 160000 }),
      '本机不支持此音频编码，请选择其他格式或关闭声音',
    )
  const format = mp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat()
  const target = new BufferTarget(),
    output = new Output({ format, target })
  const video = new CanvasSource(plan.canvas, { codec, ...settings })
  output.addVideoTrack(video, { frameRate: fps })
  const audio = sound ? new AudioBufferSource({ codec: audioCodec, bitrate: 160000 }) : null
  if (audio) output.addAudioTrack(audio)
  await output.start()
  try {
    // Feed audio and video concurrently. The muxer applies back pressure
    // between tracks, so waiting for all audio before writing video stalls.
    await Promise.all([
      sound ? audio.add(sound).then(() => audio.close()) : null,
      (async () => {
        for (let i = 0; i < plan.count; i++) {
          await progress(i, plan.count)
          plan.frame(i)
          await video.add(i / fps, 1 / fps)
        }
        video.close()
      })(),
    ])
    await output.finalize()
  } catch (e) {
    try {
      await output.cancel()
    } catch {}
    throw e
  }
  check(target.buffer?.byteLength, '视频编码失败')
  const bytes = new Uint8Array(target.buffer)
  return {
    bytes: !sound ? bytes : mp4 ? matchVideoDuration(bytes) : trimOpusPadding(bytes, plan.duration),
    frames: plan.count,
  }
}
const fmt = { mp4: 'MP4 · H.264', webm: 'WebM · VP9', gif: 'GIF · 256 色以内', apng: '动画 PNG · 保留半透明' }
const sizes = {
  0: '原始尺寸',
  2160: '长边至多 2160 px',
  1600: '长边至多 1600 px',
  1024: '长边至多 1024 px',
  640: '长边至多 640 px',
  320: '长边至多 320 px',
}
export function exportVideo(t, r, download) {
  const d = t.doc
  const count = audioClips(d, r).length
  let form,
    busy = false
  const timing = (name, title, value) =>
    field(title, name, Math.round(value * 1e7) / 1e7, 'number', 'min="0" step="any"')
  showDialog(
    '渲染视频',
    choose('格式', 'format', fmt, 'mp4') +
      choose('图像尺寸', 'maxSize', sizes, '0') +
      timing('fps', '帧速率', r.fps) +
      timing('from', '开始（秒）', r.from) +
      timing('to', '结束（不含）', r.to) +
      '<label data-sound><input type="checkbox" name="sound" ' +
      (count ? 'checked' : '') +
      '> 导出声音</label><small data-progress></small>',
    '渲染',
    async (v) => {
      check(!busy, '正在渲染')
      const opened = () => form.isConnected && form.closest('dialog')?.open
      const button = form.querySelector('.primary')
      busy = button.disabled = true
      try {
        const options = {
          format: v.format,
          maxSize: +v.maxSize || undefined,
          from: +v.from,
          to: +v.to,
          fps: +v.fps,
          sound: !!v.sound,
        }
        const progress = async (i, total) => {
          if (!opened() || t.doc !== d) throw Error('已取消渲染')
          form.querySelector('[data-progress]').textContent = '渲染中　' + (i + 1) + ' / ' + total
          if (i % 3 === 0) await new Promise((resolve) => requestAnimationFrame(resolve))
        }
        const movie = ['mp4', 'webm'].includes(v.format)
        const { bytes, frames } = movie
          ? await encode(t, options, progress)
          : await animate(d, options, progress)
        if (!opened()) return false
        const ext = v.format === 'apng' ? 'png' : v.format
        if (
          await download(
            t.name.replace(/\.[^.]+$/, '') + '-时间轴.' + ext,
            bytes,
            (movie ? 'video/' : 'image/') + ext,
          )
        )
          toast('已渲染 ' + frames + ' 帧')
      } catch (e) {
        if (opened()) throw e
        return false
      } finally {
        busy = button.disabled = false
      }
    },
    (f) => {
      form = f
      const changed = () => {
        const movie = ['mp4', 'webm'].includes(f.elements.format.value)
        f.querySelector('[data-sound]').hidden = !movie
        f.querySelector('[data-progress]').textContent = movie
          ? '透明区域填黑。音频需手动连接。可在本机命令行使用 FFmpeg。'
          : '动图不包含音轨。导出范围以秒为单位。'
      }
      f.elements.format.onchange = changed
      changed()
    },
  )
}
