import { wasm } from '#jpeg-bundle'
import { check, dimensions, number } from './surface.js'

const maxPayload = 256 * 1024 * 1024
let compiled

// The library has no host imports, callbacks or shared state. A malformed
// stream traps only its own instance. Never return a view into that memory.
function run(bytes, action) {
  check(
    ArrayBuffer.isView(bytes) &&
      bytes.BYTES_PER_ELEMENT === 1 &&
      bytes.byteLength > 0 &&
      bytes.byteLength <= maxPayload,
    'JPEG 输入大小无效或超过 256 MiB',
  )
  const e = new WebAssembly.Instance((compiled ??= new WebAssembly.Module(wasm))).exports
  e._initialize()
  try {
    const p = e.malloc(bytes.byteLength)
    check(p, 'JPEG 数据无法分配内存')
    new Uint8Array(e.memory.buffer, p, bytes.byteLength).set(bytes)
    const ptr = action(e, p)
    const length = e.outputSize()
    check(ptr && length && length <= maxPayload, 'JPEG 输出大小超限')
    return {
      data: new Uint8Array(e.memory.buffer, ptr, length).slice(),
      width: e.width(),
      height: e.height(),
      channels: e.channels(),
      adobe: e.adobe(),
      model: e.model(),
      progressive: Boolean(e.progressive()),
    }
  } catch (error) {
    if (!(error instanceof WebAssembly.RuntimeError)) throw error
    const code = e.errorCode()
    if (code === -1) throw Error('JPEG 尺寸或颜色通道数不受支持')
    if (code === -2) throw Error('JPEG 需要每通道 8 位样本')
    if (code === -9) throw Error('JPEG 渐进扫描次数超限')
    if (code === -10) throw Error('JPEG 尺寸或通道数与容器声明不一致')
    throw Error('JPEG 数据不完整、编码错误或内存不足 (' + code + ')')
  }
}
export const isJpeg = (bytes) => bytes[0] === 255 && bytes[1] === 216
// Return raw decompressed tuples. A CMYK Adobe APP14 inversion is a file
// convention, NOT a DCT filter: PDF and PostScript have their own /Decode.
export function decodeJpeg(bytes, transform = -1, expected) {
  check(isJpeg(bytes), 'JPEG 文件头无效')
  check([-1, 0, 1].includes(transform), 'JPEG 颜色变换无效')
  const decoded = run(bytes, (e, p) =>
    e.decode(p, bytes.byteLength, transform, expected?.width, expected?.height, expected?.channels),
  )
  const { width, height, channels, data } = decoded
  dimensions(width, height)
  check([1, 3, 4].includes(channels) && data.length === width * height * channels, 'JPEG 样本数量不一致')
  return decoded
}
export function encodeJpeg(
  { data, width, height, channels = 3 },
  { quality = 94, sampling = '444', progressive = false, resolution = 72, rgb = false } = {},
) {
  dimensions(width, height)
  number(quality, 1, 100, true)
  number(resolution, 1, 65535)
  const sample = ['444', '422', '420'].indexOf(sampling)
  check(sample >= 0 && typeof progressive === 'boolean' && typeof rgb === 'boolean', 'JPEG 编码设置无效')
  check(!rgb || channels === 3, '原始 RGB 编码仅适用于三通道')
  check(!sample || (channels === 3 && !rgb), '色度抽样只适用于 YCbCr 颜色变换')
  check(
    [1, 3, 4].includes(channels) && data.length === width * height * channels,
    'JPEG 输入通道数或长度不一致',
  )
  return run(data, (e, p) =>
    e.encode(p, width, height, channels, quality, sample, +progressive, Math.round(resolution), +rgb),
  ).data
}
