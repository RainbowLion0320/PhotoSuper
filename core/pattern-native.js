// Photoshop VMAL pattern words use the application's internal [0, 32768]
// range. Float color planes are linear and can include out-of-gamut samples.
// Keep these planes separate from the small display projection used by PAT UI.
import { check } from './surface.js'
import { encodeLinear } from './precision.js'
import { be16, be32, signature, unicode, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { unpackRows } from './merged.js'

export const patternSampleBudget = 192 * 1024 * 1024
export function patternMax(data) {
  return data instanceof Float32Array ? 1 : data instanceof Uint16Array ? 32768 : 255
}

function preview(p, data) {
  const factor = 255 / patternMax(data)
  for (let i = 0; i < data.length; i++) {
    const value = factor === 255 && i % 4 !== 3 ? encodeLinear(data[i]) : data[i]
    p.data[i] = Math.max(0, Math.min(255, Math.round(value * factor)))
  }
  p.samples = data
  return p
}

export function nativePattern(p, raw, meta, budget) {
  const { mode, slots, w, h, index } = meta
  const depth = slots[0].depth
  if ((mode !== 1 && mode !== 3) || (depth !== 16 && depth !== 32)) return p
  const channels = mode === 1 ? 1 : 3
  const size = depth / 8
  check(w * h * 4 * size <= budget, '高精度图案超过可用内存，请改用较小的预设集')
  const data = depth === 16 ? new Uint16Array(w * h * 4) : new Float32Array(w * h * 4)
  const max = patternMax(data)
  const v = view(raw)
  const top = v.getInt32(index + 8),
    left = v.getInt32(index + 12)
  if (slots.length <= channels) for (let i = 3; i < data.length; i += 4) data[i] = max
  for (let k = 0; k < Math.min(slots.length, channels + 1); k++) {
    const { start, end, depth: bits } = slots[k]
    const dest = k === channels ? 3 : k
    const at = start + 8
    const x0 = v.getInt32(at + 8) - left,
      y0 = v.getInt32(at + 4) - top
    const width = v.getInt32(at + 16) - left - x0,
      height = v.getInt32(at + 12) - top - y0
    check(
      x0 >= 0 && y0 >= 0 && width >= 0 && height >= 0 && x0 + width <= w && y0 + height <= h,
      '高精度图案色版越界',
    )
    const step = bits / 8,
      codec = raw[at + 22]
    const payload = raw.subarray(at + 23, end)
    check(
      [8, 16, 32].includes(bits) && (codec === 0 || (codec === 1 && payload.length >= height * 2)),
      '不支持的高精度图案通道',
    )
    // Even in a PSB these row counts are words.
    const decoded =
      codec === 1
        ? unpackRows(
            { counts: payload.subarray(0, height * 2), payload: payload.subarray(height * 2) },
            width * step,
            height,
          )
        : payload
    check(decoded.length >= width * height * step, '高精度图案色版不完整')
    const plane = view(decoded)
    for (let y = 0, i = 0; y < height; y++) {
      let dst = ((y + y0) * w + x0) * 4 + dest
      for (let x = 0; x < width; x++, i += step, dst += 4) {
        const value =
          bits === 32 ? plane.getFloat32(i) : bits === 16 ? plane.getUint16(i) / 32768 : decoded[i] / 255
        check(Number.isFinite(value), '图案中包含非有限浮点数')
        const sample = dest === 3 || depth !== 32 ? Math.min(1, Math.max(0, value)) : value
        data[dst] = depth === 32 ? sample : Math.round(sample * max)
        if (mode === 1 && !dest) data[dst + 1] = data[dst + 2] = data[dst]
      }
    }
  }
  return preview(p, data)
}

export function writeNativePattern(p, pixels) {
  const { w, h } = p.bounds
  const size = pixels.BYTES_PER_ELEMENT,
    depth = size * 8
  check(pixels.byteLength <= patternSampleBudget, '高精度图案过大，请缩小选区')
  const id = signature(p.id)
  check(id.length > 0 && id.length < 256, '图案标识过长')
  const header = join([
    be32(1),
    be32(3),
    be16(p.x),
    be16(p.y),
    unicode(p.name),
    Uint8Array.of(id.length),
    id,
    be32(3),
  ])
  // RGB in arrays 0..2 and the sheet mask at 25. Write raw big-endian
  // channels directly to the final padded record to avoid a second copy.
  const bytes = w * h * size,
    plane = 23 + bytes
  const block = 20 + 26 * 4 + 4 * (4 + plane)
  const length = header.length + 4 + block
  const out = new Uint8Array(4 + Math.ceil(length / 4) * 4),
    v = view(out)
  v.setUint32(0, length)
  out.set(header, 4)
  let at = 4 + header.length
  v.setUint32(at, block)
  v.setUint32(at + 12, h)
  v.setUint32(at + 16, w)
  v.setUint32(at + 20, 24)
  at += 24
  for (let k = 0; k < 4; k++) {
    if (k === 3) at += 22 * 4
    v.setUint32(at, 1)
    v.setUint32(at + 4, plane)
    v.setUint32(at + 8, depth)
    v.setUint32(at + 20, h)
    v.setUint32(at + 24, w)
    v.setUint16(at + 28, depth)
    at += 31
    for (let i = k; i < pixels.length; i += 4, at += size) {
      const sample = pixels[i]
      if (depth === 32) {
        check(Number.isFinite(sample) && (k !== 3 || (sample >= 0 && sample <= 1)), '图案浮点像素无效')
        v.setFloat32(at, sample)
      } else {
        check(sample <= 32768, '图案色版超出 16 位工作范围')
        v.setUint16(at, sample)
      }
    }
  }
  return {
    pattern: preview(p, pixels.slice()),
    record: { key: depth === 32 ? 'Pat3' : 'Pat2', data: out },
    mode: 3,
    depth,
  }
}
