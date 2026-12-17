import { check, dimensions, number } from './surface.js'
import { headerText } from './light-text.js'

export function pfmInfo(bytes) {
  const { line, position } = headerText(bytes)
  const kind = line()
  check(kind === 'Pf' || kind === 'PF', '缺少 PFM 标识')
  const fields = []
  while (fields.length < 3) {
    const text = line().split('#')[0].trim()
    if (text) fields.push(...text.split(/\s+/))
  }
  check(fields.length === 3, 'PFM 文件头不完整')
  const [width, height, factor] = fields.map(Number)
  dimensions(width, height)
  check(Number.isFinite(factor) && factor !== 0, 'PFM 比例需要非零值')
  const channels = kind === 'PF' ? 3 : 1
  check(bytes.length - position() === width * height * channels * 4, 'PFM 像素长度不符')
  return {
    format: 'PFM',
    width,
    height,
    channels,
    scale: Math.abs(factor),
    endian: factor < 0 ? 'little' : 'big',
    offset: position(),
  }
}
export function pfmImage(bytes, opts, issues) {
  const { width, height, channels, scale, endian, offset } = pfmInfo(bytes)
  const data = new Float32Array(width * height * 4),
    v = new DataView(bytes.buffer, bytes.byteOffset + offset)
  const little = endian === 'little'
  let i = 0
  for (let y = height - 1; y >= 0; y--)
    for (let x = 0, p = y * width * 4; x < width; x++, p += 4) {
      for (let c = 0; c < channels; c++, i += 4) {
        const n = v.getFloat32(i, little)
        data[p + c] = opts.scale === false ? n : n / scale
        if (!Number.isFinite(data[p + c])) {
          issues.invalid++
          data[p + c] = 0
        }
      }
      if (channels === 1) data[p + 1] = data[p + 2] = data[p]
      data[p + 3] = 1
    }
  return { width, height, data, name: channels === 1 ? 'PFM · Y' : 'PFM · RGB' }
}
export function writePfm({ data, width, height }, opts = {}) {
  const little = opts.endian !== 'big',
    scale = number(opts.scale ?? 1, 1e-20, 1e20)
  const gray = !!opts.gray
  const header = new TextEncoder().encode(
    (gray ? 'Pf' : 'PF') + '\n' + width + ' ' + height + '\n' + (little ? -scale : scale) + '\n',
  )
  const out = new Uint8Array(header.length + width * height * (gray ? 4 : 12))
  out.set(header)
  const v = new DataView(out.buffer)
  let pos = header.length
  const put = (n) => {
    check(Number.isFinite(Math.fround(n * scale)), 'PFM 数据超出浮点范围')
    v.setFloat32(pos, n * scale, little)
    pos += 4
  }
  for (let y = height - 1; y >= 0; y--)
    for (let x = 0, p = y * width * 4; x < width; x++, p += 4) {
      if (gray) put(0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2])
      else for (let c = 0; c < 3; c++) put(data[p + c])
    }
  return out
}
