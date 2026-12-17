import { Inflate } from 'pako'
import { check } from './surface.js'

export function concatBytes(parts) {
  const size = parts.reduce((n, p) => n + p.length, 0)
  check(size <= 0x7fffffff, '文档超出当前内存上限')
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }
  return bytes
}
export function inflateBounded(input, size) {
  check(size > 0 && size <= 600 * 1024 * 1024, '压缩通道展开后超出内存预算')
  const result = new Uint8Array(size)
  const inflater = new Inflate({ chunkSize: Math.min(65536, size) })
  let written = 0
  inflater.onData = (bytes) => {
    check(written + bytes.length <= size, 'ZIP 解码结果超出通道长度')
    result.set(bytes, written)
    written += bytes.length
  }
  const ok = inflater.push(input, true)
  check(ok && inflater.ended && !inflater.err && written === size, 'ZIP 解码失败或通道被截断')
  return result
}
// ZIP prediction for a planar 32-bit channel. Shuffle each row, then
// difference across the four adjacent byte planes (not across row breaks).
export function predictFloatRows(bytes, width, height) {
  const row = 4 * width
  check(bytes.length === row * height, '浮点通道大小与图层尺寸不符')
  const buf = new Uint8Array(row)
  for (let start = 0; start < bytes.length; start += row) {
    for (let k = 0; k < 4; k++)
      for (let x = 0; x < width; x++) buf[k * width + x] = bytes[start + 4 * x + k]
    for (let i = row - 1; i > 0; i--) bytes[start + i] = buf[i] - buf[i - 1]
    bytes[start] = buf[0]
  }
  return bytes
}
// PSD 16-bit predictors operate on big-endian words. Float rows are
// shuffled into four byte planes and then byte-differenced across each row.
export function undoPrediction(bytes, width, height, depth) {
  const row = Math.ceil((width * depth) / 8)
  if (depth === 16) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    for (let y = 0; y < height; y++)
      for (let i = y * row + 2; i < (y + 1) * row; i += 2) v.setUint16(i, v.getUint16(i) + v.getUint16(i - 2))
  } else {
    const buf = depth === 32 ? new Uint8Array(row) : null
    for (let y = 0; y < height; y++) {
      const start = y * row
      for (let i = start + 1; i < start + row; i++) bytes[i] += bytes[i - 1]
      if (buf) {
        for (let i = 0; i < width; i++)
          for (let j = 0; j < 4; j++) buf[i * 4 + j] = bytes[start + j * width + i]
        bytes.set(buf, start)
      }
    }
  }
  return bytes
}
export function readPlane(raw, depth, width, height) {
  const n = width * height
  if (depth === 8) return raw
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  if (depth === 16) {
    const a = new Uint16Array(n)
    for (let i = 0; i < n; i++) a[i] = view.getUint16(i * 2)
    return a
  }
  if (depth === 32) {
    const a = new Float32Array(n)
    for (let i = 0; i < n; i++) a[i] = view.getFloat32(i * 4)
    return a
  }
  check(depth === 1, '不支持此通道位深')
  const a = new Uint8Array(n),
    step = Math.ceil(width / 8)
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++, i++) a[i] = raw[y * step + (x >> 3)] & (128 >> x % 8) ? 0 : 255
  return a
}
export function planeBytes(samples, depth, width, height) {
  if (depth === 8) return samples
  const step = Math.ceil((width * depth) / 8)
  const data = new Uint8Array(step * height),
    view = new DataView(data.buffer)
  if (depth === 16) for (let i = 0; i < samples.length; i++) view.setUint16(2 * i, samples[i])
  else if (depth === 32) for (let i = 0; i < samples.length; i++) view.setFloat32(4 * i, samples[i])
  else if (depth === 1)
    for (let y = 0, i = 0; y < height; y++)
      for (let x = 0; x < width; x++, i++) {
        if (samples[i] < 128) data[y * step + (x >> 3)] |= 128 >> x % 8
      }
  else throw new Error('不支持此通道位深')
  return data
}
export const maxSample = (depth) => (depth === 32 ? 1 : depth === 16 ? 65535 : 255)
export const sampleType = (depth) => (depth === 32 ? Float32Array : depth === 16 ? Uint16Array : Uint8Array)
