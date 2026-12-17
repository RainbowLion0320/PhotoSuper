// OpenEXR headers end in a zero name, not a length-delimited struct.
// Separate the file's immutable index from decompression and color handling.
import { check } from './surface.js'
export const exrMethods = [
  'none',
  'rle',
  'zips',
  'zip',
  'piz',
  'pxr24',
  'b44',
  'b44a',
  'dwaa',
  'dwab',
  'htj2k32',
  'htj2k256',
]
export const scanRows = [1, 1, 1, 16, 32, 16, 32, 32, 32, 256, 32, 256]
export const exrTypes = ['uint', 'half', 'float']
export const channelSize = (type) => (type === 1 ? 2 : 4)
export const isExr = (b) => b?.length >= 8 && b[0] === 118 && b[1] === 47 && b[2] === 49 && b[3] === 1
export const le = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const decode = new TextDecoder()
const utf = (b) => decode.decode(b)
const MB = 1024 * 1024
const limit = 1000000
function reader(bytes) {
  const view = le(bytes)
  let i = 0
  function take(n) {
    const old = i
    check(n >= 0 && n <= bytes.length - i, 'EXR 字段不完整')
    i += n
    return bytes.subarray(old, i)
  }
  function name() {
    const start = i
    while (i < bytes.length && i - start <= 255 && bytes[i] !== 0) i++
    check(i < bytes.length && i - start <= 255, 'EXR 字段名称过长或没有结束符')
    i++
    return utf(bytes.subarray(start, i - 1))
  }
  function u32() {
    take(4)
    return view.getUint32(i - 4, true)
  }
  return { name, take, u32, offset: () => i }
}
function channels(data) {
  const r = reader(data)
  const result = [],
    names = new Set()
  for (let s = r.name(); s; s = r.name()) {
    check(!names.has(s) && result.length < 256, 'EXR 通道重复或超过 256 个')
    names.add(s)
    const type = r.u32(),
      linear = !!r.take(4)[0],
      xs = r.u32(),
      ys = r.u32()
    check(type < 3 && xs > 0 && xs <= 16384 && ys > 0 && ys <= 16384, '无效的 EXR 取样方式')
    result.push({ name: s, type, linear, xs, ys, bytes: channelSize(type) })
  }
  check(result.length && r.offset() === data.length, 'EXR 通道列表为空或长度异常')
  return result
}
function bounds(b) {
  const v = le(b),
    x = v.getInt32(0, true),
    y = v.getInt32(4, true)
  const width = v.getInt32(8, true) - x + 1,
    height = v.getInt32(12, true) - y + 1
  check(
    width > 0 &&
      height > 0 &&
      width <= 1000000 &&
      height <= 1000000 &&
      Math.abs(x) <= 1e8 &&
      Math.abs(y) <= 1e8,
    'EXR 窗口位置或大小异常',
  )
  return { x, y, width, height }
}
function header(bytes, multi, flags, index) {
  const attributes = new Map()
  for (let key = bytes.name(); key; key = bytes.name()) {
    const kind = bytes.name(),
      n = bytes.u32()
    check(
      kind && n <= 64 * MB && attributes.size < 4096 && !attributes.has(key),
      'EXR 属性过大、重复或类型为空',
    )
    attributes.set(key, { key, kind, bytes: bytes.take(n) })
  }
  const attr = (key, type, size, optional = false) => {
    const item = attributes.get(key)
    if (!item && optional) return
    check(
      item && (!type || item.kind === type) && (!size || item.bytes.length === size),
      'EXR 属性缺失或类型无效 · ' + key,
    )
    return item.bytes
  }
  const text = (key) => {
    const raw = attr(key, 'string', null, true)
    if (raw) {
      check(raw.length <= 4096, 'EXR 名称过长')
      return utf(raw)
    }
  }
  const name = text('name') || '',
    kind = text('type') || (flags & 512 ? 'tiledimage' : 'scanlineimage')
  check(!multi || name, '多部分 EXR 缺少名称')
  check(['scanlineimage', 'tiledimage', 'deepscanline', 'deeptile'].includes(kind), '未知 EXR 图像类型')
  const deep = kind.startsWith('deep')
  const layout = attr('channels', 'chlist')
  const list = channels(layout)
  const compression = attr('compression', 'compression', 1)[0]
  const order = attr('lineOrder', 'lineOrder', 1)[0]
  check(compression < scanRows.length && order < 3, '未知 EXR 压缩或行序')
  const data = bounds(attr('dataWindow', 'box2i', 16)),
    display = bounds(attr('displayWindow', 'box2i', 16))
  const ratio = le(attr('pixelAspectRatio', 'float', 4)).getFloat32(0, true)
  check(ratio > 0 && Number.isFinite(ratio), 'EXR 像素长宽比无效')
  const chroma = attr('chromaticities', 'chromaticities', 32, true)
  const primaries = chroma
    ? Array.from({ length: 8 }, (_, i) => le(chroma).getFloat32(i * 4, true))
    : undefined
  if (primaries) check(primaries.every(Number.isFinite), 'EXR 色度信息无效')
  const rawCount = attr('chunkCount', 'int', 4, !multi && !deep)
  const declared = rawCount && le(rawCount).getUint32(0, true)
  const block = { width: data.width, height: scanRows[compression] }
  let tiles
  if (kind === 'tiledimage' || kind === 'deeptile') {
    const v = le(attr('tiles', 'tiledesc', 9)),
      mode = v.getUint8(8)
    tiles = { mode: mode & 15, up: !!(mode & 16), width: v.getUint32(0, true), height: v.getUint32(4, true) }
    check(
      tiles.width &&
        tiles.height &&
        tiles.width <= 1e6 &&
        tiles.height <= 1e6 &&
        tiles.mode <= 2 &&
        mode < 32,
      'EXR 分块设置无效',
    )
    Object.assign(block, tiles)
  }
  for (const c of list) {
    check(
      !(data.width % c.xs || data.height % c.ys || data.x % c.xs || data.y % c.ys),
      'EXR 通道取样与窗口不匹配',
    )
    check(!tiles || c.xs * c.ys === 1, '分块 EXR 不支持稀疏通道')
  }
  const levels = []
  let count = 0
  function level(lx, ly, w, h) {
    const nx = Math.ceil(w / block.width),
      ny = Math.ceil(h / block.height)
    levels.push({ lx, ly, width: w, height: h, nx, ny, start: count })
    count += nx * ny
  }
  const scale = (n, p) => Math.max(1, (tiles?.up ? Math.ceil : Math.floor)(n / 2 ** p))
  const depth = (n) => (tiles?.up ? Math.ceil : Math.floor)(Math.log2(n))
  if (tiles?.mode === 1) {
    for (let i = 0; i <= depth(Math.max(data.width, data.height)); i++)
      level(i, i, scale(data.width, i), scale(data.height, i))
  } else if (tiles?.mode === 2) {
    for (let y = 0; y <= depth(data.height); y++)
      for (let x = 0; x <= depth(data.width); x++) level(x, y, scale(data.width, x), scale(data.height, y))
  } else level(0, 0, data.width, data.height)
  check(count > 0 && count <= limit && (declared == null || declared === count), 'EXR 数据块计数与尺寸不符')
  return {
    index,
    name,
    kind,
    attributes,
    layout,
    list,
    data,
    display,
    compression,
    order,
    ratio,
    deep,
    primaries,
    tiles,
    block,
    count,
    levels,
  }
}
export function blockBytes(part, b) {
  const top = b.y + part.data.y
  return part.list.reduce((total, c) => {
    const n = Math.ceil((top + b.height) / c.ys) - Math.ceil(top / c.ys)
    return total + n * (b.width / c.xs) * c.bytes
  }, 0)
}
function locateChunk(view, pos, part, multi) {
  const start = pos
  const read = () => {
    check(pos + 4 <= view.byteLength, 'EXR 数据块不完整')
    pos += 4
    return view.getInt32(pos - 4, true)
  }
  if (multi) check(read() === part.index, 'EXR 数据块指向其他部分')
  const { block, levels, tiles } = part
  let level = levels[0],
    tx = 0,
    ty
  if (tiles) {
    tx = read()
    ty = read()
    const lx = read(),
      ly = read()
    level = levels.find((l) => l.lx === lx && l.ly === ly)
  } else ty = (read() - part.data.y) / block.height
  check(
    level && tx >= 0 && ty >= 0 && Number.isInteger(ty) && tx < level.nx && ty < level.ny,
    'EXR 数据块超出层级或窗口',
  )
  const x = tx * block.width,
    y = ty * block.height
  const width = Math.min(block.width, level.width - x),
    height = Math.min(block.height, level.height - y)
  const index = level.start + ty * level.nx + tx
  const length = read()
  check(length > 0 && length <= view.byteLength - pos, 'EXR 压缩数据被截断')
  return { index, start, offset: pos, end: pos + length, x, y, width, height, level }
}
export function exrIndex(input, { headers = false } = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  check(isExr(bytes), '文件没有 OpenEXR 签名')
  const r = reader(bytes)
  r.take(4)
  const flags = r.u32()
  check([1, 2].includes(flags & 255) && !(flags & ~0x1eff), '未知 OpenEXR 版本或扩展')
  const multi = !!(flags & 4096)
  const parts = []
  let count = 0
  do {
    check(parts.length < 128 && r.offset() < 64 * MB, 'EXR 头部或图像部分过多')
    const part = header(r, multi, flags, parts.length)
    count += part.count
    check(count <= limit, 'EXR 数据块过多')
    parts.push(part)
  } while (multi && bytes[r.offset()])
  if (multi) check(r.take(1)[0] === 0, 'EXR 多部分头未结束')
  const first = r.offset() + count * 8
  check(first <= bytes.length, 'EXR 偏移表不完整')
  const index = { bytes, flags, multi, parts, first }
  if (headers) return index
  check(!parts.some((p) => p.deep), '深度采样 EXR 可检查头部，编辑前请先展平深度样本')
  const view = le(bytes),
    ranges = []
  for (const part of parts) {
    const blocks = (part.chunks = new Array(part.count))
    for (let i = 0; i < part.count; i++) {
      const table = r.offset()
      const lo = r.u32(),
        hi = r.u32()
      check(hi === 0 && lo >= first && lo < bytes.length, 'EXR 块偏移无效或文件写入未完成')
      const b = locateChunk(view, lo, part, multi)
      check(!blocks[b.index], 'EXR 块索引重复')
      b.table = table
      blocks[b.index] = b
      ranges.push(b)
    }
  }
  ranges.sort((a, b) => a.start - b.start)
  for (let i = 1; i < ranges.length; i++) check(ranges[i - 1].end <= ranges[i].start, 'EXR 数据块重叠')
  return index
}
export function exrSummary(index) {
  return {
    format: 'EXR',
    parts: index.parts.map((p) => ({
      index: p.index,
      name: p.name,
      type: p.kind,
      data: p.data,
      display: p.display,
      pixelAspectRatio: p.ratio,
      chromaticities: p.primaries,
      compression: exrMethods[p.compression],
      tiles: p.tiles,
      levels: p.levels.map((l) => [l.lx, l.ly, l.width, l.height]),
      attributes: Array.from(p.attributes.keys()),
      channels: p.list.map((c) => ({ name: c.name, type: exrTypes[c.type], sampling: [c.xs, c.ys] })),
    })),
  }
}
