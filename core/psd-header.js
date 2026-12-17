import { view } from './resources.js'
import { check } from './surface.js'
export const psdModes = Object.freeze({
  0: 'Bitmap',
  1: 'Grayscale',
  2: 'Indexed',
  3: 'RGB',
  4: 'CMYK',
  7: 'Multichannel',
  8: 'Duotone',
  9: 'Lab',
})
export function readHeader(bytes) {
  check(bytes.length >= 26, 'PSD 文件头不完整')
  const v = view(bytes)
  check(v.getUint32(0) === 0x38425053, '文件没有有效的 PSD 标识')
  const version = v.getUint16(4)
  check(version === 1 || version === 2, '不支持的 Photoshop 文档版本')
  const channels = v.getUint16(12),
    height = v.getUint32(14),
    width = v.getUint32(18),
    depth = v.getUint16(22),
    mode = v.getUint16(24)
  const psb = version === 2,
    limit = psb ? 300000 : 30000
  check(width >= 1 && height >= 1 && width <= limit && height <= limit, '文档尺寸超出文件格式范围')
  check(channels >= 1 && channels <= 56 && [1, 8, 16, 32].includes(depth), '文档位深或通道数异常')
  return { psb, version, depth, mode, width, height, channels }
}
export function requiresWindow({ width, height, channels, depth }, size) {
  return (
    size > 512 * 1024 * 1024 ||
    width > 16384 ||
    height > 16384 ||
    width * height > 40000000 ||
    width * height * Math.max(4, channels) * Math.max(1, depth / 8) > 500 * 1024 * 1024
  )
}
