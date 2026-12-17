import { applyOperation, renderDocument, imageDocument, snapshot } from './document.js'
import { scaleForExport } from './bulk-export.js'
import { check, number } from './surface.js'
import { frameItems, sequence } from './frames.js'
import { gifFrames, makeGif } from './gif-codec.js'
import { animatedPng, pngFrames, makeAPNG } from './png-animation.js'
import { renderMoment, videoRange } from './timeline.js'
import { proofSheet } from './proof-sheet.js'

export async function animatedDocument(bytes, name, decode) {
  const type = String.fromCharCode(...bytes.subarray(0, 6))
  const data = ['GIF87a', 'GIF89a'].includes(type)
    ? gifFrames(bytes)
    : animatedPng(bytes)
      ? await pngFrames(bytes, decode)
      : null
  if (!data) return
  const { frames, repeats } = data
  const doc = imageDocument(frames[0].canvas, frames.length > 1 ? '帧 1' : name)
  if (frames.length === 1) return doc
  for (let i = 1; i < frames.length; i++)
    applyOperation(doc, { op: 'image', name: '帧 ' + (i + 1), canvas: frames[i].canvas })
  applyOperation(doc, { op: 'frame', action: 'fromLayers', repeats })
  doc.animation.frames = doc.animation.frames.map((f, i) => ({
    ...f,
    delay: Math.min(655.35, Math.round(frames[i].delay * 100) / 100),
    dispose: frames[i].dispose,
  }))
  doc.dirty = false
  return doc
}
export function renderFrame(d, index) {
  if (d.videoMode) {
    const t = d.timeline
    return renderMoment(d, number(index, 0, 100000000, true) / t.frameRate)
  }
  const s = sequence(d)
  check(s, '请先创建帧动画')
  if (index === s.activeFrame) return renderDocument(d)
  const copy = snapshot(d)
  applyOperation(copy, { op: 'frame', action: 'apply', index })
  return renderDocument(copy)
}
export function frameSheet(d) {
  if (d.videoMode) {
    const range = videoRange(d)
    const count = Math.min(range.count, 36)
    const items = Array.from({ length: count }, (_, i) => {
      const index = count === 1 ? 0 : Math.round((i * (range.count - 1)) / (count - 1))
      return {
        time: range.at(index),
        name: range.at(index).toFixed(3) + ' s',
        comment: '帧 ' + Math.round(range.at(index) * d.timeline.frameRate),
      }
    })
    return proofSheet(items, d.width / d.height, (f) => renderMoment(d, f.time))
  }
  const items = frameItems(d).map((f) => ({ ...f, comment: f.delay + ' s' }))
  return proofSheet(items, d.width / d.height, (f) => renderFrame(d, f.index))
}
export function animationPlan(d, options = {}, ticks = 1000) {
  if (d.videoMode) {
    check(options.start == null && options.end == null, '视频时间轴以 from 和 to 指定秒数')
    const r = videoRange(d, options)
    check(r.fps <= ticks, '请降低采样帧率')
    const tick = (i) => Math.round((i * ticks) / r.fps)
    return {
      count: r.count,
      repeats: d.timeline.repeats,
      frame: (i) => ({
        image: renderMoment(d, r.at(i)),
        delay: (tick(i + 1) - tick(i)) / ticks,
        dispose: 'dispose',
      }),
    }
  }
  check(options.from == null && options.to == null && options.fps == null, '请用 start 和 end 指定帧动画范围')
  const seq = sequence(d)
  check(seq && !d.framesBlocked && seq.frames.length, '请先创建可编辑的动画')
  const frames = frameItems(d)
  const first = number(options.start ?? 0, 0, frames.length - 1, true)
  const end = number(options.end ?? frames.length - 1, first, frames.length - 1, true)
  const items = frames.slice(first, end + 1)
  return {
    count: items.length,
    repeats: seq.repeats,
    frame: (i) => ({ ...items[i], image: renderFrame(d, items[i].index) }),
  }
}
export async function animate(d, options = {}, progress) {
  const { format = 'gif', maxSize, colors } = options
  const plan = animationPlan(d, options, format === 'gif' ? 100 : 1000)
  const repeats = number(options.repeats ?? plan.repeats ?? 0, 0, 65535, true)
  check(['gif', 'apng'].includes(format), '请选择 GIF 或动画 PNG')
  if (maxSize != null) number(maxSize, 1, 16384, true)
  const writer = format === 'gif' ? makeGif(repeats, colors) : makeAPNG(repeats, plan.count)
  let width,
    height,
    duration = 0
  for (let i = 0; i < plan.count; i++) {
    await progress?.(i, plan.count)
    const frame = plan.frame(i)
    const image = scaleForExport(frame.image, format, maxSize)
    width = image.width
    height = image.height
    writer.push(image, frame)
    duration += frame.delay
  }
  return {
    width,
    height,
    duration: Math.round(duration * 1000) / 1000,
    frames: plan.count,
    bytes: writer.finish(),
    format,
    repeats,
  }
}
