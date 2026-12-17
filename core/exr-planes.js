import { check, dimensions } from './surface.js'
import { blockBytes } from './exr-index.js'
import { blockCodec, halfFloat } from './exr-codec.js'

export const exrArray = (type) => (type === 1 ? Uint16Array : type === 2 ? Float32Array : Uint32Array)
export const channelValue = (c, i) => (c.type === 1 ? halfFloat(c.samples[i]) : c.samples[i])
export function planeSize(p, level) {
  return p.list.reduce((n, c) => n + c.bytes * (level.width / c.xs) * (level.height / c.ys), 0)
}
export function readExrPlanes(index, p, level = p.levels[0], codec = blockCodec()) {
  dimensions(level.width, level.height)
  check(planeSize(p, level) <= 600 * 1024 * 1024, 'EXR 取样数据超过 600 MiB')
  const planes = p.list.map((c) => {
    const width = level.width / c.xs,
      height = level.height / c.ys
    const samples = new (exrArray(c.type))(width * height)
    return { ...c, width, height, samples, bytesView: new Uint8Array(samples.buffer) }
  })
  for (let i = level.start; i < level.start + level.nx * level.ny; i++) {
    const b = p.chunks[i]
    const raw = codec(p, b, index.bytes.subarray(b.offset, b.end), blockBytes(p, b))
    let offset = 0
    for (let y = b.y; y < b.y + b.height; y++) {
      for (const c of planes) {
        if ((p.data.y + y) % c.ys) continue
        const target = ((y / c.ys) * c.width + b.x / c.xs) * c.bytes
        const len = (b.width / c.xs) * c.bytes
        c.bytesView.set(raw.subarray(offset, offset + len), target)
        offset += len
      }
    }
    check(offset === raw.length, 'EXR 块取样长度发生偏差')
  }
  return planes
}
export function writeExrBlock(p, planes, b, codec) {
  const buffer = new Uint8Array(blockBytes(p, b))
  let offset = 0
  for (let y = b.y; y < b.y + b.height; y++)
    for (const c of planes) {
      if ((p.data.y + y) % c.ys) continue
      const start = ((y / c.ys) * c.width + b.x / c.xs) * c.bytes
      const len = (b.width / c.xs) * c.bytes
      buffer.set(c.bytesView.subarray(start, start + len), offset)
      offset += len
    }
  check(offset === buffer.length, 'EXR 通道长度与块尺寸不符')
  return codec(p, b, buffer, buffer.length, true)
}
