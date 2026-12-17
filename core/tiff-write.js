import { check, number } from './surface.js'
import { nativeTiff, originalTiffColors } from './tiff-read.js'
import { encodeTiffSegment, predictTiff, tiffCompression } from './tiff-compression.js'
import { encodeJpeg } from './jpeg-codec.js'
import { fields, assembleTiff } from './tiff-ifd.js'
import { exportTiffResources } from './tiff-metadata.js'
import { photoshopTiffLayers } from './tiff-layers.js'
import { compositePlanes, colorCount, unpackRows } from './merged.js'
import { layerBytes } from './pixel-preservation.js'
import { maxSample, readPlane, sampleType } from './channel-bytes.js'
import { view } from './resources.js'
import { scanPSD } from './preserve.js'
import { openDocument, saveDocument } from './document.js'
import { verifyReopened } from './audit.js'
import { modeSource } from './mode-edit.js'

const settings = (o) => {
  const { compression = 'zip', byteOrder = 'big', layout = 'chunky', layers = true, predictor = true } = o
  check(Object.hasOwn(tiffCompression, compression), 'TIFF 压缩方式无效')
  check(['big', 'little'].includes(byteOrder), 'TIFF 字节顺序无效')
  check(['chunky', 'planar'].includes(layout), 'TIFF 分量排列无效')
  check(typeof layers === 'boolean' && typeof predictor === 'boolean', 'TIFF 图层和预测选项应为布尔值')
  if (o.rowsPerStrip != null) number(o.rowsPerStrip, 1, 16384, true)
  check(compression === 'jpeg' || o.quality == null, '只有 JPEG TIFF 需要指定质量')
  if (compression === 'jpeg') {
    check(layout === 'chunky', 'JPEG TIFF 需要交错的像素顺序')
    number(o.quality ?? 94, 1, 100, true)
  }
  if (o.tileSize != null) {
    check([16, 32, 64, 128, 256, 512, 1024].includes(o.tileSize), 'TIFF 瓦片边长无效')
    check(o.rowsPerStrip == null, '请选择条带或分块中的一种')
  }
  return {
    ...o,
    compression: tiffCompression[compression],
    little: byteOrder === 'little',
    separate: layout === 'planar',
    layers,
    predictor,
  }
}
function mergedPlane(bytes, s) {
  const { list } = compositePlanes(bytes, s)
  return (i) =>
    readPlane(
      unpackRows(list[i], Math.ceil((s.width * s.depth) / 8), s.height, s.psb),
      s.depth,
      s.width,
      s.height,
    )
}
// Preserve invisible colors and low-opacity detail from a single raster layer
// if its complete channel and the composite agree under white-matting.
function preciseSource(bytes, s, color, alpha) {
  if (!alpha || s.records.length !== 1) return
  const l = s.records[0]
  if (l.left || l.top || l.right !== s.width || l.bottom !== s.height || l.hidden || l.opacity !== 255) return
  const plane = (id) => {
    const channel = l.channels.find((ch) => ch.id === id)
    if (!channel || channel.length <= 2) return
    return readPlane(
      layerBytes(bytes, channel, s.width, s.height, s.depth, s.psb),
      s.depth,
      s.width,
      s.height,
    )
  }
  try {
    const a = plane(-1)
    if (!a || a.some((k, i) => k !== alpha[i])) return
    const max = maxSample(s.depth),
      result = []
    for (let c = 0; c < color.length; c++) {
      const p = plane(c)
      if (!p) return
      const w = s.mode === 9 && c ? (max + 1) / 2 : max
      for (let i = 0; i < p.length; i++) {
        const q = w + ((p[i] - w) * alpha[i]) / max
        if (alpha[i] && (s.depth === 32 ? Math.abs(q - color[c][i]) > 1e-5 : Math.round(q) !== color[c][i]))
          return
      }
      result.push(p)
    }
    return result
  } catch {
    return
  }
}
export function samplesForTiff(doc, bytes, s, inkCount) {
  const read = mergedPlane(bytes, s)
  if (s.mode === 7) {
    const max = maxSample(s.depth)
    return Array.from({ length: s.channels }, (_, i) => {
      const src = read(i)
      if (i >= inkCount) return src
      // Raw 8-bit planes can alias the original PSD or a Node Buffer.
      const p = new (sampleType(s.depth))(src.length)
      for (let k = 0; k < p.length; k++) p[k] = max - src[k]
      return p
    })
  }
  const n = colorCount(s.mode),
    max = maxSample(s.depth)
  const alpha = s.hasMergedAlpha ? read(n) : null
  const start = n + Number(!!alpha)
  const color = Array.from({ length: n }, (_, i) => read(i))
  const precise = doc.tiff?.layered
    ? (originalTiffColors(doc, s, alpha, color) ?? preciseSource(bytes, s, color, alpha))
    : preciseSource(bytes, s, color, alpha)
  const samples = []
  for (let c = 0; c < n; c++) {
    const src = precise ? precise[c] : color[c]
    if (s.mode === 0) {
      samples.push(src)
      continue
    }
    if ((!alpha || precise) && s.mode !== 4 && s.mode !== 9) {
      samples.push(src)
      continue
    }
    const p = new (sampleType(s.depth))(src.length)
    const paper = s.mode === 9 && c ? (max + 1) / 2 : max
    for (let i = 0; i < src.length; i++) {
      let value = src[i]
      if (!precise && alpha && alpha[i] > 0 && alpha[i] < max)
        value = paper + ((value - paper) * max) / alpha[i]
      if (s.depth !== 32) value = Math.round(Math.min(max, Math.max(0, value)))
      if (s.mode === 4) value = max - value
      if (s.mode === 9 && c) value ^= 1 << (s.depth - 1)
      p[i] = value
    }
    samples.push(p)
  }
  if (alpha) samples.push(alpha)
  for (let i = start; i < s.channels; i++) samples.push(read(i))
  return samples
}
function encodeSegments(dir, s, samples, o, predictor) {
  const { compression, little, separate, tileSize } = o
  const { width: w, height: h, depth, channels } = s
  const components = separate ? 1 : channels
  const width = tileSize ?? w,
    row = Math.ceil((width * components * depth) / 8)
  const jpeg = compression === 7
  const unit = jpeg ? 8 : 1
  const height =
    tileSize ?? Math.min(h, o.rowsPerStrip ?? unit * Math.max(1, Math.floor(131072 / row / unit)))
  if (jpeg) check(height === h || height % 8 === 0, 'JPEG TIFF 的每带行数应为 8 的倍数')
  const nx = Math.ceil(w / width),
    ny = Math.ceil(h / height),
    units = nx * ny
  const count = units * (separate ? channels : 1)
  check(row * height * count <= 512 * 1024 * 1024 && count <= 1e6, 'TIFF 分段数量或数据量过大')
  dir.tiles = !!tileSize
  const segments = (dir.segments = [])
  if (tileSize) {
    dir.ints(322, width, true)
    dir.ints(323, height, true)
  } else dir.ints(278, height, true)
  for (let i = 0; i < count; i++) {
    const x0 = (i % nx) * width,
      y0 = Math.floor((i % units) / nx) * height
    const rows = Math.min(height, h - y0),
      cols = Math.min(width, w - x0)
    const data = new Uint8Array((tileSize ? height : rows) * row),
      v = view(data)
    const first = separate ? Math.floor(i / units) : 0
    for (let y = 0; y < rows; y++) {
      let at = y * row
      for (let x = 0; x < cols; x++) {
        const k = (y + y0) * w + x0 + x
        for (let c = 0; c < components; c++) {
          const z = samples[first + c][k]
          if (depth === 8) data[at++] = z
          else if (depth === 16) {
            v.setUint16(at, z, little)
            at += 2
          } else if (depth === 32) {
            v.setFloat32(at, z, little)
            at += 4
          } else if (z < 128) data[at + (x >> 3)] |= 128 >> (x & 7)
        }
      }
    }
    if (jpeg) {
      // Replicate partial tile edges before the DCT to avoid dark halos.
      if (tileSize) {
        for (let y = 0; y < rows; y++) {
          const last = row * y + (cols - 1) * components
          for (let x = cols; x < width; x++)
            data.copyWithin(row * y + x * components, last, last + components)
        }
        for (let y = rows; y < height; y++) data.copyWithin(y * row, (rows - 1) * row, rows * row)
      }
      segments.push(
        encodeJpeg(
          { data, width, height: tileSize || rows, channels: components },
          { quality: o.quality ?? 94 },
        ),
      )
      continue
    }
    predictTiff(data, predictor, depth, components, width, little, false)
    segments.push(encodeTiffSegment(data, compression, row))
  }
}
function tiffPage(doc, bytes, o) {
  const s = scanPSD(bytes),
    { depth, width, height, channels, mode } = s
  const id = { 0: 0, 1: 1, 2: 3, 3: 2, 4: 5, 7: 5, 9: 8 }[mode]
  check(id != null, '双色调请保留 PSD 或 PSB。导出油墨分色时请先转为多通道副本')
  let n = colorCount(mode)
  const hasAlpha = s.hasMergedAlpha
  if (mode === 7) {
    check(
      !s.records.length && !hasAlpha && doc.plates?.length === channels,
      '多通道 TIFF 需要无图层的独立分色版',
    )
    n = doc.plates.findLastIndex((p) => p.kind === 'spot') + 1 || channels
  }
  check(n && channels >= n + Number(hasAlpha), 'TIFF 通道数不足')
  const dir = fields(o.little),
    ints = dir.ints
  ints(256, width, true)
  ints(257, height, true)
  ints(258, new Array(channels).fill(depth))
  ints(259, o.compression)
  if (o.compression === 7) {
    check(
      depth === 8 && [1, 3, 4].includes(mode) && !hasAlpha && channels === n,
      'JPEG TIFF 仅支持不透明的 8 位灰度、RGB 或 CMYK，含透明度、专色或额外通道请使用 ZIP',
    )
  }
  if (o.compression === 7 && mode === 3) {
    ints(262, 6)
    ints(530, [1, 1])
    ints(531, 2)
  } else ints(262, id)
  ints(274, 1)
  ints(277, channels)
  ints(284, o.separate ? 2 : 1)
  if (depth === 32) ints(339, new Array(channels).fill(3))
  if (mode === 4) ints(332, 1)
  if (mode === 7) {
    ints(332, 2)
    ints(334, n)
    const names = doc.plates
      .slice(0, n)
      .map((p, i) => (/^[\x20-\x7e]{1,255}$/.test(p.name) ? p.name : 'Ink ' + (i + 1)))
    dir.ascii(333, names.join('\0'))
  }
  if (channels > n)
    ints(
      338,
      Array.from({ length: channels - n }, (_, i) => (i === 0 && hasAlpha ? 2 : 0)),
    )
  if (mode === 2) {
    check(s.resources === 798, 'PSD 索引色板无效')
    ints(
      320,
      Array.from(bytes.subarray(30, 798), (v) => v * 257),
    )
  }
  const predictor = o.predictor && depth > 1 && [5, 8].includes(o.compression) ? (depth === 32 ? 3 : 2) : 1
  if (predictor !== 1) ints(317, predictor)
  exportTiffResources(dir, bytes, s, { flatten: !o.layers, resolution: doc.resolution || 72 })
  if (o.layers) {
    const data = photoshopTiffLayers(bytes, s, o.little)
    if (data) dir.field(37724, 7, data)
  }
  const values = samplesForTiff(doc, bytes, s, n)
  encodeSegments(dir, s, values, o, predictor)
  return dir
}

export function encodeTiff(doc, bytes, options = {}) {
  const o = settings(options)
  return assembleTiff([tiffPage(doc, bytes, o)], o.little)
}
function verifyPage(doc, source, target, page = 1) {
  const result = openDocument(target, { page })
  const prefix = 'TIFF 第 ' + page + ' 页'
  check(
    result.width === doc.width &&
      result.height === doc.height &&
      result.depth === doc.depth &&
      result.mode === doc.mode,
    prefix + '回读的画布信息不匹配',
  )
  if (!source) return result
  const before = scanPSD(source)
  if (before.mode === 7) {
    check(result.plates?.length === doc.plates.length, prefix + '多通道数量变化')
    const first = mergedPlane(source, before),
      second = mergedPlane(result.original, scanPSD(result.original))
    for (let i = 0; i < before.channels; i++) {
      const a = first(i),
        b = second(i)
      check(a.length === b.length && !a.some((v, k) => v !== b[k]), prefix + '多通道色版内容变化')
    }
    return verifyReopened(doc, result)
  }
  if (!before.records.length) return result
  const after = scanPSD(result.original)
  check(before.records.length === after.records.length, prefix + '图层数量异常')
  // The sign of the count can change when an extra channel needs a
  // separate transparency marker. All records and compressed planes,
  // including opaque layer descriptors, must survive byte for byte.
  const a = source.subarray(before.recordStart + 2, before.records.at(-1).dataEnd)
  const b = result.original.subarray(after.recordStart + 2, after.records.at(-1).dataEnd)
  check(a.length === b.length, prefix + '图层记录长度变化')
  for (let i = 0; i < a.length; i++)
    if (a[i] !== b[i]) throw Error(prefix + '图层原始记录有变化，请改用大端或保留原稿')
  return verifyReopened(doc, result)
}
export function checkedTiff(doc, options = {}, pageOnly = false) {
  const raw = nativeTiff(doc)
  if (!pageOnly && raw && !Object.values(options).some((x) => x != null)) return { bytes: raw, reopened: doc }
  const source = modeSource(doc, saveDocument)
  const bytes = encodeTiff(doc, source, options)
  return { bytes, reopened: verifyPage(doc, options.layers !== false && source, bytes) }
}
export function saveTiff(doc, options = {}) {
  return checkedTiff(doc, options).bytes
}
export function tiffBook(documents, options = {}) {
  const o = settings(options)
  check(documents.length > 0 && documents.length <= 256, '请提供 1 至 256 页 TIFF 文档')
  const originals = []
  let total = 0
  const pages = documents.map((entry, i) => {
    const { doc, name } = entry
    const source = modeSource(doc, saveDocument)
    total += source.length
    check(total <= 512 * 1024 * 1024, '多页 TIFF 源文档超过 512 MiB，请分批导出')
    if (o.layers) originals.push(source)
    const dir = tiffPage(doc, source, o)
    if (name) dir.ascii(285, String(name).slice(0, 256))
    dir.ints(297, [i, documents.length])
    dir.ints(254, 2, true)
    return dir
  })
  const result = assembleTiff(pages, o.little)
  for (const [i, { doc }] of documents.entries()) {
    verifyPage(doc, originals[i], result, i + 1)
    originals[i] = null
  }
  return result
}
