// Static PNG. Read and write straight alpha, including RGB under transparent
// pixels, without a trip through an 8-bit premultiplied drawing surface.
// https://www.w3.org/TR/png-3/
import { Deflate, Inflate } from 'pako'
import crc32 from 'pako/lib/zlib/crc32.js'
import { check, dimensions } from './surface.js'
import { be32, signature, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { parseExif } from './info-exif.js'

const magic = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)
export const isPng = (b) => b?.length >= 8 && magic.every((n, i) => b[i] === n)
const code = (b, i) => String.fromCharCode(...b.subarray(i, i + 4))
const channels = [1, 0, 3, 1, 2, 0, 4]
const adam = [
  [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
  [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
]
function paeth(a, b, c) {
  const x = Math.abs(b - c), y = Math.abs(a - c), z = Math.abs(a + b - c - c)
  return x <= y && x <= z ? a : y <= z ? b : c
}
function prediction(filter, left, up, previous) {
  switch (filter) {
    case 0: return 0
    case 1: return left
    case 2: return up
    case 3: return (left + up) >> 1
    case 4: return paeth(left, up, previous)
    default: throw Error('PNG 行滤波类型无效')
  }
}
function parse(bytes) {
  check(isPng(bytes) && bytes.length <= 512 * 1024 * 1024, 'PNG 文件头或大小无效')
  const v = view(bytes)
  let width, height, bits, type, interlace, palette, trns, resolution, orientation = 1
  const blocks = []
  let chunks = 0, ended = false, complete = false
  for (let i = 8; i + 12 <= bytes.length; ) {
    const length = v.getUint32(i), key = code(bytes, i + 4), end = i + 12 + length
    check(++chunks <= 262144 && end <= bytes.length, 'PNG 区块已截断或数量过多')
    check((crc32(0, bytes, length + 4, i + 4) >>> 0) === v.getUint32(end - 4), 'PNG 校验失败 · ' + key)
    check(width || key === 'IHDR', 'PNG 缺少 IHDR')
    if (blocks.length && key !== 'IDAT') ended = true
    const data = bytes.subarray(i + 8, end - 4)
    if (key === 'IHDR') {
      check(!width && length === 13, 'PNG 文件头重复或长度错误')
      width = v.getUint32(i + 8)
      height = v.getUint32(i + 12)
      dimensions(width, height)
      bits = data[8]
      type = data[9]
      interlace = data[12]
      check(channels[type] && [1, 2, 4, 8, 16].includes(bits) &&
        (type === 0 || (type === 3 ? bits <= 8 : bits >= 8)) &&
        data[10] === 0 && data[11] === 0 && interlace <= 1, 'PNG 颜色、位深或压缩方式错误')
    } else if (key === 'PLTE') {
      check(!blocks.length && !palette && length && length <= 768 && length % 3 === 0 &&
        type !== 0 && type !== 4 && (type !== 3 || length <= 3 << bits), 'PNG 调色板无效')
      palette = data
    } else if (key === 'tRNS') {
      check(!blocks.length && !trns && ((type === 0 && length === 2) ||
        (type === 2 && length === 6) || (type === 3 && palette && length && length <= palette.length / 3)),
      'PNG 透明色数据无效')
      trns = data
    } else if (key === 'pHYs' && length === 9 && data[8] === 1) {
      const ppi = v.getUint32(i + 8) * 0.0254
      if (ppi >= 1 && ppi <= 32000) resolution = Math.round(ppi * 100) / 100
    } else if (key === 'eXIf') {
      try {
        const n = parseExif(data).root.num(274)
        if (n >= 1 && n <= 8) orientation = n
      } catch { /* metadata validation is independent of the pixels */ }
    } else if (key === 'IDAT') {
      check(!ended && (type !== 3 || palette), 'PNG 图像数据顺序错误')
      blocks.push(data)
    } else if (key === 'IEND') {
      check(!length, 'PNG 结束标记无效')
      complete = true
      break
    } else check((bytes[i + 4] & 32) !== 0, '未知 PNG 必需区块 · ' + key)
    i = end
  }
  check(complete && blocks.length, 'PNG 图像数据不完整')
  return { width, height, bits, type, interlace, palette, trns, resolution, orientation, blocks }
}

// Each pass restarts the filter history. Inflate only a bounded number of
// rows and reject surplus bytes, including a second compressed frame.
export function decodePng(bytes) {
  const { width: w, height: h, bits, type, interlace, palette, trns, orientation, resolution, blocks } = parse(bytes)
  const width = orientation >= 5 ? h : w, height = orientation >= 5 ? w : h
  const count = channels[type], step = Math.ceil(bits * count / 8)
  const max = bits === 16 ? 65535 : 255
  const data = new (bits === 16 ? Uint16Array : Uint8ClampedArray)(4 * w * h)
  const key = type === 0 || type === 2 ? trns && view(trns) : null
  const grayKey = key?.getUint16(0)
  const rKey = type === 2 && grayKey, gKey = type === 2 && key?.getUint16(2), bKey = type === 2 && key?.getUint16(4)
  const passes = (interlace ? adam : [[0, 0, 1, 1]]).filter(([x, y]) => x < w && y < h)
  let x0, y, dx, dy, row, up, pos = 0, pass = 0, filter
  function begin() {
    ;[x0, y, dx, dy] = passes[pass]
    const size = Math.ceil(Math.ceil((w - x0) / dx) * bits * count / 8)
    row = new Uint8Array(size)
    up = new Uint8Array(size)
  }
  function value(i) {
    if (bits === 8) return row[i]
    if (bits === 16) return (row[i * 2] << 8) | row[i * 2 + 1]
    return (row[(i * bits) >> 3] >> (8 - bits - ((i * bits) & 7))) & ((1 << bits) - 1)
  }
  function scan() {
    for (let i = 0; i < row.length; i++)
      row[i] += prediction(filter, i < step ? 0 : row[i - step], up[i], i < step ? 0 : up[i - step])
    for (let x = x0, n = 0; x < w; x += dx, n += count) {
      let u = orientation >= 5 ? y : x, v = orientation >= 5 ? x : y
      if (orientation === 2 || orientation === 3 || orientation === 6 || orientation === 7) u = width - 1 - u
      if (orientation === 3 || orientation === 4 || orientation === 7 || orientation === 8) v = height - 1 - v
      const i = 4 * (u + v * width)
      const first = value(n)
      if (type === 3) {
        check(3 * first < palette.length, 'PNG 索引超出调色板')
        data[i] = palette[first * 3]
        data[i + 1] = palette[first * 3 + 1]
        data[i + 2] = palette[first * 3 + 2]
        data[i + 3] = trns?.[first] ?? 255
      } else if (type === 0 || type === 4) {
        data[i] = data[i + 1] = data[i + 2] = bits < 8 ? first * (255 / ((1 << bits) - 1)) : first
        data[i + 3] = type === 4 ? value(n + 1) : first === grayKey ? 0 : max
      } else {
        data[i] = first
        data[i + 1] = value(n + 1)
        data[i + 2] = value(n + 2)
        data[i + 3] = type === 6 ? value(n + 3)
          : first === rKey && data[i + 1] === gKey && data[i + 2] === bKey ? 0 : max
      }
    }
    pos = 0
    y += dy
    if (y < h) [up, row] = [row, up]
    else if (++pass < passes.length) begin()
  }
  begin()
  const decoder = new Inflate({ chunkSize: 65536, windowBits: 15 })
  decoder.onData = (b) => {
    for (let i = 0; i < b.length; ) {
      check(pass < passes.length, 'PNG 解压结果超出图像范围')
      if (!pos) {
        filter = b[i++]
        pos = 1
      }
      const n = Math.min(b.length - i, row.length - pos + 1)
      row.set(b.subarray(i, i + n), pos - 1)
      pos += n
      i += n
      if (pos === row.length + 1) scan()
    }
  }
  for (let i = 0; i < blocks.length; i++) {
    if (!blocks[i].length) continue
    check(decoder.push(blocks[i], i === blocks.length - 1) && !decoder.err, 'PNG 压缩数据已损坏')
  }
  check(decoder.ended && pass === passes.length && !pos, 'PNG 解压数据不完整')
  return { width, height, data, depth: bits === 16 ? 16 : 8, mode: type === 0 || type === 4 ? 'Grayscale' : 'RGB', resolution }
}

function chunk(type, data = new Uint8Array()) {
  const body = join([signature(type), data])
  return join([be32(data.length), body, be32(crc32(0, body, body.length, 0))])
}
// Pick a predictor by sampling a bounded number of pixels in the row.
// All samples in the row still go through the selected lossless filter.
function rowFilter(row, up, step, out) {
  let best = 0, cost = Infinity
  const stride = Math.max(1, Math.floor(row.length / 1024))
  for (let filter = 0; filter <= 4; filter++) {
    let score = 0
    for (let i = 0; i < row.length && score < cost; i += stride) {
      const value = row[i] - prediction(filter, i < step ? 0 : row[i - step], up[i], i < step ? 0 : up[i - step])
      score += Math.abs((value << 24) >> 24)
    }
    if (score < cost) {
      cost = score
      best = filter
    }
  }
  out[0] = best
  for (let i = 0; i < row.length; i++)
    out[i + 1] = row[i] - prediction(best, i < step ? 0 : row[i - step], up[i], i < step ? 0 : up[i - step])
}
export function encodePng({ width, height, data }, { gray = false, resolution } = {}) {
  dimensions(width, height)
  const bits = data.BYTES_PER_ELEMENT * 8
  check((data instanceof Uint16Array || data instanceof Uint8Array || data instanceof Uint8ClampedArray) &&
    data.length === width * height * 4, 'PNG 需要完整的 8 或 16 位 RGBA 像素')
  const max = bits === 16 ? 65535 : 255
  let alpha = false
  for (let i = 3; i < data.length; i += 4) if (data[i] !== max) {
    alpha = true
    break
  }
  const type = (gray ? 0 : 2) + (alpha ? 4 : 0)
  const header = join([be32(width), be32(height), Uint8Array.of(bits, type, 0, 0, 0)])
  const parts = [magic, chunk('IHDR', header)]
  if (resolution >= 1 && resolution <= 32000) {
    const ppm = be32(Math.round(resolution / 0.0254))
    parts.push(chunk('pHYs', join([ppm, ppm, Uint8Array.of(1)])))
  }
  const writer = new Deflate({ level: 6, chunkSize: 65536 })
  writer.onData = (part) => parts.push(chunk('IDAT', part))
  const step = (bits / 8) * channels[type]
  let row = new Uint8Array(width * step), up = new Uint8Array(row.length)
  const filtered = new Uint8Array(row.length + 1)
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0, n = 0; x < width; x++, i += 4) {
      if (gray) check(data[i] === data[i + 1] && data[i] === data[i + 2], 'PNG 灰度像素三个通道不一致')
      for (let c = 0; c < 4; c++) {
        if ((gray && c === 1) || (gray && c === 2) || (!alpha && c === 3)) continue
        const v = data[i + c]
        if (bits === 16) row[n++] = v >>> 8
        row[n++] = v & 255
      }
    }
    rowFilter(row, up, step, filtered)
    check(writer.push(filtered, y === height - 1) && !writer.err, 'PNG 编码失败')
    ;[row, up] = [up, row]
  }
  parts.push(chunk('IEND'))
  return join(parts)
}
