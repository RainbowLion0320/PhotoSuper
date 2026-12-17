import { decodeJpeg } from './jpeg-codec.js'
import { check, dimensions } from './surface.js'
import { view } from './resources.js'
import { maxSample, sampleType, concatBytes as join } from './channel-bytes.js'
import { decodeTiffSegment, predictTiff } from './tiff-compression.js'

const baseCounts = { 0: 1, 1: 1, 2: 3, 3: 1, 5: 4, 6: 3, 8: 3, 9: 3 }
const ranges = { 1: 1, 2: 3, 4: 15, 8: 255, 10: 1023, 12: 4095, 14: 16383, 16: 65535, 32: 1 }
const reversed = Uint8Array.from({ length: 256 }, (_, n) => {
  let z = 0
  for (let i = 0; i < 8; i++) {
    z = (z << 1) | (n & 1)
    n >>= 1
  }
  return z
})
function photoJPEG(input, page, colorCount, width, height) {
  const shared = page.raw(347)
  check(
    !shared ||
      (shared.length >= 4 &&
        shared[0] === 255 &&
        shared[1] === 216 &&
        shared.at(-2) === 255 &&
        shared.at(-1) === 217),
    'TIFF JPEG 表损坏',
  )
  const data = shared
    ? join([
        shared.subarray(0, shared.length - 2),
        input.subarray(input[0] === 255 && input[1] === 216 ? 2 : 0),
      ])
    : input
  // TIFF photometric 5 stores true ink coverage. Do not apply the APP14
  // inversion used by standalone JPEG. Convert to PSD once with other TIFFs.
  return decodeJpeg(data, page.num(262) === 6 ? 1 : 0, { width, height, channels: colorCount }).data
}
function shape(page) {
  const { num, list } = page
  const w = num(256),
    h = num(257),
    samples = num(277, 1),
    photo = num(262),
    format = num(339, 1),
    bits = num(258, 1)
  dimensions(w, h)
  const separated = photo === 5 && num(332, 1) === 2
  const base = separated ? num(334, 4) : baseCounts[photo]
  check(base != null, '无法直接显示此 TIFF 光度类型 · ' + photo)
  check(photo !== 5 || separated || num(332, 1) === 1, '未知的 TIFF 油墨集')
  check(Number.isInteger(base) && base >= 1 && base <= 56, '分色 TIFF 油墨数无效')
  if (photo === 5 && page.tags.has(336)) {
    const limits = list(336, 112)
    check(
      limits.length > 0 &&
        limits.length % 2 === 0 &&
        limits.every((v, i) => v === (i % 2 ? ranges[bits] : 0)),
      '此分色 TIFF 使用非标准 DotRange，无法推定油墨浓度',
    )
  }
  let inks
  if (separated) {
    const names = page.raw(333)
    if (names) {
      check(names.length <= 65536 && names.at(-1) === 0, '分色 TIFF 油墨名称无效')
      inks = new TextDecoder().decode(names.subarray(0, -1)).split('\0')
      check(inks.length === base, '分色 TIFF 名称与油墨数不一致')
    } else inks = Array.from({ length: base }, (_, i) => 'Ink ' + (i + 1))
  }
  check(Number.isInteger(samples) && samples >= base && samples <= 56, 'TIFF 通道数无效')
  check(
    list(258, 56).every((n) => n === bits) && list(339, 56).every((n) => n === format),
    '不支持每个样本使用不同位深或数值格式的 TIFF',
  )
  check(bits === 32 ? format === 3 : ranges[bits] && format === 1, '不支持此 TIFF 样本类型或位深')
  check(photo !== 3 || (bits <= 8 && samples === 1), '索引 TIFF 需要不超过 8 位的独立颜色表')
  check(![5, 8, 9].includes(photo) || bits === 8 || bits === 16, 'CMYK / Lab TIFF 需要 8 或 16 位无符号样本')
  const mode = separated
    ? 7
    : photo === 3
      ? 2
      : photo === 5
        ? 4
        : photo >= 8
          ? 9
          : photo === 2 || photo === 6
            ? 3
            : bits === 1 && samples === 1
              ? 0
              : 1
  const depth = mode === 0 ? 1 : Math.max(bits > 8 && bits < 16 ? 16 : bits, 8)
  const compression = num(259, 1),
    planar = num(284, 1)
  check(planar === 1 || planar === 2, '未知的 TIFF 色版排列')
  if (compression === 7)
    check(
      [1, 3, 4].includes(base) &&
        !separated &&
        planar === 1 &&
        base === samples &&
        bits === 8 &&
        [0, 1, 2, 5, 6].includes(photo),
      'JPEG 压缩的 TIFF 需要交错的 8 位灰度、RGB、YCbCr 或 CMYK',
    )
  if (photo === 6) check(compression === 7, '暂不支持无 JPEG 编码的 YCbCr TIFF')
  const orientation = num(274, 1)
  check(Number.isInteger(orientation) && orientation >= 1 && orientation <= 8, 'TIFF 方向无效')
  const types = list(338, 56)
  check(types.length <= samples - base, 'TIFF 附加通道超出样本范围')
  check(
    types.every((k) => k === 0 || k === 1 || k === 2),
    '无法识别 TIFF 透明度类型',
  )
  const alpha = types.findIndex((t) => t === 1 || t === 2)
  check(alpha < 0 || types.filter((x) => x !== 0).length === 1, '存在多个 TIFF 透明度通道')
  check(!separated || alpha < 0, '多通道 TIFF 不能同时保留合成透明度，请单独保存透明版')
  return {
    w,
    h,
    inks,
    width: orientation >= 5 ? h : w,
    height: orientation >= 5 ? w : h,
    orientation,
    photo,
    bits,
    samples,
    base,
    mode,
    depth,
    compression,
    separate: planar === 2,
    alpha: alpha < 0 ? -1 : base + alpha,
    associated: types[alpha] === 1,
  }
}
function segments(page, src) {
  const { num, list, tags } = page
  const { w, h, separate, samples, bits } = src
  const tiles = tags.has(324)
  const width = tiles ? num(322) : w,
    height = tiles ? num(323) : Math.min(h, num(278, h))
  check(
    width > 0 && height > 0 && Number.isSafeInteger(width) && Number.isSafeInteger(height),
    'TIFF 分段尺寸无效',
  )
  const nx = Math.ceil(w / width),
    ny = Math.ceil(h / height),
    units = nx * ny
  const components = separate ? 1 : samples
  const row = Math.ceil((width * bits * components) / 8)
  check(
    units * (separate ? samples : 1) <= 1e6 &&
      row * height * units * (separate ? samples : 1) <= 512 * 1024 * 1024,
    'TIFF 分段数量或解码大小超出范围',
  )
  const offsets = list(tiles ? 324 : 273, 1e6),
    lengths = list(tiles ? 325 : 279, 1e6)
  if (!lengths.length && offsets.length === 1 && src.compression === 1) lengths.push(row * height)
  check(
    offsets.length === units * (separate ? samples : 1) && offsets.length === lengths.length,
    'TIFF 分段偏移与数量不匹配',
  )
  return { offsets, lengths, width, height, tiles, nx, units, components, row }
}
const orient = (o, w, h, x, y) => {
  switch (o) {
    case 2:
      return (y + 1) * w - x - 1
    case 3:
      return (h - y) * w - x - 1
    case 4:
      return (h - y - 1) * w + x
    case 5:
      return x * h + y
    case 6:
      return (x + 1) * h - 1 - y
    case 7:
      return (w - x) * h - 1 - y
    case 8:
      return (w - x - 1) * h + y
    default:
      return y * w + x
  }
}
export function readTiffSamples(index, page) {
  const src = shape(page)
  const {
    w,
    h,
    orientation,
    bits,
    depth,
    samples,
    photo,
    mode,
    base,
    compression,
    separate,
    alpha,
    associated,
  } = src
  const max = depth === 1 ? 255 : maxSample(depth)
  const { offsets, lengths, width, height, tiles, nx, units, components, row } = segments(page, src)
  const predictor = page.num(317, 1),
    order = page.num(266, 1)
  check(order === 1 || order === 2, 'TIFF 填充顺序无效')
  if (compression === 7) {
    check(predictor === 1 && order === 1, 'JPEG TIFF 不支持预测或反转位序')
    const tables = page.raw(347)?.length || 0
    check(
      tables * offsets.length + lengths.reduce((n, v) => n + v, 0) <= 768 * 1024 * 1024,
      'TIFF JPEG 通道表和分段总量超限',
    )
  }
  check(w * h * samples * Math.max(1, depth / 8) <= 320 * 1024 * 1024, 'TIFF 样本数据量过大')
  const planes = Array.from({ length: samples }, () => new (sampleType(depth))(w * h))
  const bytes = index.bytes,
    little = page.little
  for (let i = 0; i < offsets.length; i++) {
    const start = offsets[i],
      end = start + lengths[i],
      x0 = (i % nx) * width,
      y0 = Math.floor((i % units) / nx) * height
    if (!start && !lengths[i]) continue
    check(
      Number.isSafeInteger(start) &&
        Number.isSafeInteger(end) &&
        start > 0 &&
        end > start &&
        end <= bytes.length,
      'TIFF 分段数据越界',
    )
    const rows = Math.min(height, h - y0),
      cols = Math.min(width, w - x0)
    const stored = tiles ? height : rows
    const input = bytes.subarray(start, end)
    const data =
      compression === 7
        ? photoJPEG(input, page, base, width, stored)
        : decodeTiffSegment(input, compression, row * stored)
    if (order === 2) for (let j = 0; j < data.length; j++) data[j] = reversed[data[j]]
    predictTiff(data, predictor, bits, components, width, little, true)
    const v = view(data),
      first = separate ? Math.floor(i / units) : 0
    for (let y = 0; y < rows; y++) {
      let p = y * row
      for (let x = 0; x < cols; x++) {
        const at = orient(orientation, w, h, x0 + x, y0 + y)
        for (let c = 0; c < components; c++) {
          let z = 0
          if (bits === 8) z = data[p++]
          else if (bits === 16) {
            z = v.getUint16(p, little)
            p += 2
          } else if (bits === 32) {
            z = v.getFloat32(p, little)
            p += 4
            check(Number.isFinite(z), 'TIFF 浮点样本不是有限值')
          } else {
            const offset = (x * components + c) * bits
            for (let j = offset; j < offset + bits; j++)
              z = (z << 1) | ((data[p + (j >> 3)] >> (7 - (j & 7))) & 1)
            if (mode !== 2) z = Math.round((max * z) / ranges[bits])
          }
          planes[c + first][at] = z
        }
      }
    }
  }
  // TIFF may store associated colors against black. PSD carries an
  // independent alpha channel and its composite against a white matte.
  if (associated) {
    const a = planes[alpha]
    for (let c = 0; c < base; c++)
      for (let j = 0; j < a.length; j++) {
        const v = a[j] > 0 ? (planes[c][j] * max) / a[j] : 0
        planes[c][j] = depth === 32 ? v : Math.min(max, Math.round(v))
      }
  }
  if (photo === 0 || photo === 5)
    for (let c = 0; c < base; c++) {
      const p = planes[c]
      for (let j = 0; j < p.length; j++) p[j] = max - p[j]
    }
  if (photo === 8 || photo === 9) {
    for (let c = 0; c < 3; c++) {
      const p = planes[c]
      if (photo === 8 && c) for (let j = 0; j < p.length; j++) p[j] ^= 1 << (depth - 1)
      if (photo === 9 && depth === 16 && c === 0)
        for (let j = 0; j < p.length; j++) p[j] = Math.min(65535, Math.round((p[j] * 65535) / 65280))
    }
  }
  let palette
  if (mode === 2) {
    const values = page.list(320, 768),
      n = 1 << bits
    check(values.length === n * 3, 'TIFF 调色板长度不正确')
    palette = new Uint8Array(768)
    for (let c = 0; c < 3; c++)
      for (let i = 0; i < n; i++) palette[256 * c + i] = Math.round(values[n * c + i] / 257)
  }
  const colors = planes.slice(0, base)
  const extras = planes.slice(base).filter((_, i) => i + base !== alpha)
  return { ...src, colors, extras, palette, opacity: planes[alpha], tiles, predictor }
}
