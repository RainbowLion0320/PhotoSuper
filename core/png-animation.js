// Full-resolution RGBA PNG frames with explicit blend and disposal.
// See https://www.w3.org/TR/png-3/ for the APNG chunk order and timebase.
import { deflate } from 'pako'
import crc32 from 'pako/lib/zlib/crc32.js'
import { check, dimensions, surface, copySurface } from './surface.js'
import { be16, be32, signature, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'

const header = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)
const code = (b, i) => String.fromCharCode(...b.subarray(i, i + 4))
const chunk = (type, payload = new Uint8Array()) => {
  const bytes = join([signature(type), payload])
  return join([be32(payload.length), bytes, be32(crc32(0, bytes, bytes.length, 0))])
}
function dataPixels(c) {
  const { width: w, height: h } = c
  const data = c.getContext('2d').getImageData(0, 0, w, h).data
  const row = w * 4,
    png = new Uint8Array((row + 1) * h)
  for (let j = 0; j < h; j++) {
    const offset = j * (row + 1)
    png[offset] = 1
    for (let k = 0; k < row; k++)
      png[offset + 1 + k] = data[j * row + k] - (k >= 4 ? data[j * row + k - 4] : 0)
  }
  return deflate(png, { level: 5 })
}
export function makeAPNG(repeats, count) {
  const parts = [header]
  let number = 0,
    length = 8
  return {
    push(canvas, frame) {
      const first = number === 0
      const { width: w, height: h } = canvas
      if (first) {
        parts.push(
          chunk('IHDR', join([be32(w), be32(h), Uint8Array.of(8, 6, 0, 0, 0)])),
          chunk('acTL', join([be32(count), be32(repeats)])),
        )
      }
      const delay = Math.round(frame.delay * 1000),
        denominator = delay <= 65535 ? 1000 : 100
      const control = join([
        be32(number++),
        be32(w),
        be32(h),
        be32(0),
        be32(0),
        be16(Math.round(frame.delay * denominator)),
        be16(denominator),
        Uint8Array.of(frame.dispose === 'dispose' ? 1 : 0, 0),
      ])
      const pixels = dataPixels(canvas)
      parts.push(
        chunk('fcTL', control),
        first ? chunk('IDAT', pixels) : chunk('fdAT', join([be32(number++), pixels])),
      )
      length += pixels.length + 54
      check(length <= 512 * 1024 * 1024, '动画 PNG 超过 512 MiB')
    },
    finish() {
      return join([...parts, chunk('IEND')])
    },
  }
}
export function animatedPng(b) {
  if (b.length < 33 || !header.every((v, i) => b[i] === v)) return false
  const v = view(b)
  for (let p = 8; p + 12 <= b.length; p += 12 + v.getUint32(p)) {
    const k = code(b, p + 4)
    if (k === 'acTL') return true
    if (k === 'IDAT' || k === 'IEND') return false
  }
  return false
}
export async function pngFrames(bytes, decode) {
  const v = view(bytes),
    w = v.getUint32(16),
    h = v.getUint32(20)
  dimensions(w, h)
  const chunks = [],
    pieces = []
  let count,
    repeats,
    current,
    order = 0,
    closed = false
  for (let p = 8; p + 12 <= bytes.length; ) {
    const n = v.getUint32(p),
      key = code(bytes, p + 4),
      end = p + 12 + n
    check(end <= bytes.length, 'PNG 区段超出文件范围')
    const b = bytes.subarray(p + 8, end - 4),
      t = view(b)
    check(crc32(0, bytes, n + 4, p + 4) >>> 0 === v.getUint32(end - 4), 'PNG 帧校验失败')
    if (key === 'acTL') {
      count = t.getUint32(0)
      repeats = t.getUint32(4)
      check(
        count > 0 && count <= 560 && count * w * h <= 100000000 && repeats <= 65535,
        '动画帧数或尺寸超出容量',
      )
    } else if (key === 'fcTL') {
      check(n === 26 && t.getUint32(0) === order++ && pieces.length < count, '帧序号错误')
      const width = t.getUint32(4),
        height = t.getUint32(8),
        x = t.getUint32(12),
        y = t.getUint32(16)
      check(
        width && height && x + width <= w && y + height <= h && b[24] <= 2 && b[25] <= 1,
        'PNG 局部帧无效',
      )
      const delay = t.getUint16(20) / (t.getUint16(22) || 100)
      current = { width, height, x, y, delay, disposal: b[24], over: b[25], data: [] }
      pieces.push(current)
    } else if (key === 'IDAT') {
      if (current) current.data.push(bytes.subarray(p, end))
    } else if (key === 'fdAT') {
      check(current && t.getUint32(0) === order++, '帧像素顺序错误')
      current.data.push(chunk('IDAT', b.subarray(4)))
    } else if (key === 'IEND') {
      closed = true
      break
    } else if (['PLTE', 'tRNS', 'iCCP', 'sRGB', 'gAMA', 'cHRM', 'sBIT'].includes(key))
      chunks.push(bytes.subarray(p, end))
    p = end
  }
  check(pieces.length === count && closed, 'PNG 动画缺少图像')
  const frames = [],
    screen = surface(w, h),
    ctx = screen.getContext('2d')
  for (const p of pieces) {
    const { width, height, x, y, disposal } = p
    const ihdr = chunk('IHDR', join([be32(width), be32(height), bytes.subarray(24, 29)]))
    const frame = await decode(join([header, ihdr, ...chunks, ...p.data, chunk('IEND')]), 'png')
    check(frame.width === width && frame.height === height, '解码后的 PNG 尺寸与帧描述符不符')
    const saved = disposal === 2 ? ctx.getImageData(x, y, width, height) : null
    if (!p.over) ctx.clearRect(x, y, width, height)
    ctx.drawImage(frame, x, y)
    frames.push({ canvas: copySurface(screen), delay: p.delay, dispose: disposal === 1 ? 'dispose' : 'auto' })
    if (disposal === 1) ctx.clearRect(x, y, width, height)
    if (saved) ctx.putImageData(saved, x, y)
  }
  return { frames, repeats }
}
