// Keep the WASM sensor and full linear frame in one disposable worker.
// Only downscaled display pixels cross this boundary while dragging.
import { unzlibSync } from 'fflate'
import { rawSession } from '../core/raw-decode.js'
import { developFrame } from '../core/raw-render.js'
import { rawDimensions, rawSettings, cameraParams } from '../core/raw-options.js'
import { cameraView, rawMap } from '../core/raw-geometry.js'
import { estimatedKelvin, neutralSettings, rgbTransfer } from '../core/raw-color.js'
import { clamp01 } from '../core/raw-mask.js'

let frame,
  session,
  sourceId,
  decodeKey,
  view,
  viewKey,
  ready = false
function wasm() {
  if (ready) return
  const binary = atob(__PHOTOSUPER_RAW_WASM__)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return unzlibSync(bytes)
}
function reset() {
  frame = decodeKey = view = viewKey = undefined
}
async function prepare(job, o, final) {
  const key = JSON.stringify([cameraParams(o), o.kelvin, job.profileId, !!final || !!job.fine])
  if (key !== decodeKey) {
    reset()
    frame = await session.decode(o, !final && !job.fine, job.dcp)
    decodeKey = key
  }
  const crop = JSON.stringify([
    job.size,
    o.rotation,
    o.angle,
    o.crop,
    o.flipX,
    o.flipY,
    o.maxSize,
    o.vertical,
    o.horizontal,
    o.scale,
    o.distortion,
  ])
  if (!final && crop !== viewKey) {
    view = cameraView(frame, o, job.size)
    viewKey = crop
  }
}
function sample(o, x, y) {
  const [cx, cy] = rawMap(frame, o, rawDimensions(frame, o))(x, y, [0, 0]).map(Math.round)
  const samples = [0, 0, 0]
  let n = 0
  for (let j = Math.max(0, cy - 2); j <= Math.min(cy + 2, frame.height - 1); j++)
    for (let i = Math.max(0, cx - 2); i <= Math.min(cx + 2, frame.width - 1); i++) {
      for (let c = 0; c < 3; c++) samples[c] += frame.data[(j * frame.width + i) * 3 + c]
      n++
    }
  if (!n) throw Error('请在照片内取样')
  return samples.map((x) => x / n)
}
async function run(job) {
  if (job.sourceId !== sourceId || !session) {
    reset()
    session?.close()
    session = undefined
    session = await rawSession(job.bytes, wasm())
    ready = true
    sourceId = job.sourceId
  }
  if (job.kind === 'xmp') return { xmp: await session.xmp() }
  const info = session.info
  if (job.kind === 'info') return { info }
  const final = job.kind === 'final'
  const o = rawSettings(job.settings)
  await prepare(job, o, final)
  if (job.point) {
    const rgb = sample(o, ...job.point)
    if (job.kind === 'neutral') return { correction: neutralSettings(...rgb) }
    const [screen] = rgbTransfer('srgb')
    return {
      color:
        '#' +
        rgb
          .map((c) =>
            Math.round(clamp01(screen(c)) * 255)
              .toString(16)
              .padStart(2, '0'),
          )
          .join(''),
    }
  }
  const pixels = developFrame(frame, o, final ? {} : { previewSize: job.size, mask: job.mask, view })
  const result = {
    pixels,
    info,
    scaled: frame.scaled,
    kelvin: estimatedKelvin(info),
    warnings: frame.cautions,
  }
  if (!final && frame.scaled) {
    pixels.target = rawDimensions({ ...frame, width: info.width, height: info.height }, o)
  }
  if (!final && job.before) {
    // Use the same spatial mapping so the split stays registered.
    const before = rawSettings({ tone: 'standard', profile: o.profile })
    result.before = developFrame(frame, before, { previewSize: job.size, view }).data
  }
  if (final) {
    reset()
    session.close()
    session = sourceId = undefined
  }
  return result
}
self.onmessage = async ({ data: job }) => {
  try {
    const result = await run(job)
    self.postMessage(
      { result },
      [result.pixels?.data, result.pixels?.mask, result.before].filter(Boolean).map((a) => a.buffer),
    )
  } catch (e) {
    self.postMessage({ error: e.message || String(e) })
  }
}
