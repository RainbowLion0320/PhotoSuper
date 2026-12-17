import { videoRange, renderMoment } from './timeline.js'
import { seconds } from './timeline-keys.js'
import { surface, check, number } from './surface.js'

// Both native WebCodecs and FFmpeg receive the same frames, padded on the
// bottom/right for the chroma subsampling used by mainstream video players.
export function moviePlan(d, options = {}) {
  check(d.videoMode, '请先创建视频时间轴')
  check(
    ['start', 'end', 'colors', 'repeats'].every((k) => options[k] == null),
    '视频以 from 和 to 指定时间范围，不支持调色板和重复次数',
  )
  const r = videoRange(d, options)
  const limit = number(options.maxSize ?? 16384, 2, 16384, true)
  const ratio = Math.min(1, (2 * Math.floor(limit / 2)) / Math.max(d.width, d.height))
  const w = Math.max(1, Math.round(d.width * ratio)),
    h = Math.max(1, Math.round(d.height * ratio))
  const width = w + (w % 2),
    height = h + (h % 2)
  const canvas = surface(width, height),
    ctx = canvas.getContext('2d')
  const frame = (i) => {
    const c = renderMoment(d, r.at(i))
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, width, height)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(c, 0, 0, w, h)
    return canvas
  }
  return { ...r, width, height, canvas, frame, duration: r.count / r.fps }
}
export function audioClips(d, r) {
  const list = []
  for (const g of d.timeline.audioClipGroups || []) {
    if (g.muted) continue
    for (const clip of g.audioClips) {
      if (clip.muted || clip.audioLevel === 0) continue
      const base = seconds(clip.start),
        start = Math.max(base + seconds(clip.inTime), r.from)
      const end = Math.min(base + seconds(clip.outTime), r.to)
      if (end <= start) continue
      const name = clip.frameReader?.link?.name?.split(/[\\/]/).at(-1)
      list.push({
        name,
        clipId: clip.id,
        offset: start - base,
        delay: start - r.from,
        duration: end - start,
        level: Math.max(0, Math.min(4, clip.audioLevel ?? 1)),
      })
    }
  }
  return list
}
export function soundtrack(d, r, name) {
  const links = d.timeline.audioClipGroups?.flatMap((g) => g.audioClips) || []
  // A selected file with an unrelated name is a new soundtrack, starting
  // at document zero. Existing matching clips honour mute and trim settings.
  if (!links.some((c) => c.frameReader?.link?.name?.split(/[\\/]/).at(-1) === name))
    return [{ offset: r.from, delay: 0, duration: r.duration, level: 1, name }]
  return audioClips(d, r).filter((c) => c.name === name)
}
