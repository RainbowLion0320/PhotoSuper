// Serialize scanline, regular-tile and multipart files. Keep the
// serialized channel order and in-block sample order strictly identical.
import { check, number, dimensions } from './surface.js'
import { concatBytes } from './channel-bytes.js'
import { le, exrMethods, scanRows } from './exr-index.js'
import { blockCodec } from './exr-codec.js'
import { writeExrBlock } from './exr-planes.js'

const zero = Uint8Array.of(0),
  encoder = new TextEncoder(),
  text = (s) => encoder.encode(s)
function numbers(float, values) {
  const b = new Uint8Array(4 * values.length),
    view = le(b)
  values.forEach((x, i) => (float ? view.setFloat32(i * 4, x, true) : view.setInt32(i * 4, x, true)))
  return b
}
export const ints = (...v) => numbers(false, v)
const floats = (...v) => numbers(true, v)
const field = (key, kind, data) => concatBytes([text(key), zero, text(kind), zero, ints(data.length), data])
function compare(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]
  return a.length - b.length
}
function header(part, multi) {
  const { width, height, x, y } = part.data
  const win = ints(x, y, x + width - 1, y + height - 1)
  const parts = [
    field('channels', 'chlist', part.layout),
    field('compression', 'compression', Uint8Array.of(part.compression)),
    field('dataWindow', 'box2i', win),
    field('displayWindow', 'box2i', win),
    field('lineOrder', 'lineOrder', zero),
    field('pixelAspectRatio', 'float', floats(part.ratio)),
    field('screenWindowCenter', 'v2f', floats(0, 0)),
    field('screenWindowWidth', 'float', floats(1)),
    field('chromaticities', 'chromaticities', floats(...part.primaries)),
    field('software', 'string', text('PhotoSuper')),
  ]
  if (part.tile) parts.push(field('tiles', 'tiledesc', concatBytes([ints(part.tile, part.tile), zero])))
  if (multi)
    parts.push(
      field('name', 'string', text(part.name)),
      field('type', 'string', text(part.tile ? 'tiledimage' : 'scanlineimage')),
      field('chunkCount', 'int', ints(part.count)),
    )
  return concatBytes([...parts, zero])
}
function preparePart({ name, planes }, i, width, height, opts) {
  const tile = opts.tileSize == null ? 0 : number(opts.tileSize, 8, 1024, true)
  const compression = exrMethods.indexOf(opts.compression ?? 'zip')
  check(compression >= 0 && compression < 10, '无效的 OpenEXR 压缩')
  const ratio = number(opts.pixelAspectRatio ?? 1, 0.0001, 10000)
  const quality = number(opts.quality ?? 45, 0, 1000)
  const x = number(opts.x ?? 0, -1000000, 1000000, true),
    y = number(opts.y ?? 0, -1000000, 1000000, true)
  const data = { x, y, width, height }
  const list = planes
    .map((c) => {
      const id = text(c.name)
      check(id.length > 0 && id.length <= 255 && !c.name.includes('\0'), 'EXR 通道名称无效')
      const bytes = c.type === 1 ? 2 : 4
      check(
        c.samples.length === width * height && c.samples.BYTES_PER_ELEMENT === bytes,
        'EXR 平面与输出窗口不符',
      )
      const bytesView = new Uint8Array(c.samples.buffer, c.samples.byteOffset, c.samples.byteLength)
      return { ...c, bytesView, xs: 1, ys: 1, width, height, id, bytes }
    })
    .sort((a, b) => compare(a.id, b.id))
  check(
    list.length && list.length <= 256 && list.every((c, i) => !i || compare(list[i - 1].id, c.id) !== 0),
    'EXR 通道重名或数量超过 256',
  )
  const layout = concatBytes([
    ...list.flatMap((c) => [c.id, zero, ints(c.type, c.linear ? 1 : 0, 1, 1)]),
    zero,
  ])
  const w = tile || width,
    h = tile || scanRows[compression]
  const nx = Math.ceil(width / w),
    ny = Math.ceil(height / h)
  return {
    index: i,
    name,
    list,
    data,
    layout,
    tile,
    w,
    h,
    nx,
    ny,
    count: nx * ny,
    compression,
    quality,
    ratio,
    primaries: opts.primaries,
  }
}
export function assembleExr(parts, width, height, opts) {
  dimensions(width, height)
  check(parts.length > 0 && parts.length <= 128, 'EXR 支持 1 至 128 个部分')
  const rows = parts.map((p, i) => preparePart(p, i, width, height, opts))
  const count = rows.reduce((n, p) => n + p.count, 0)
  check(count <= 1e6, 'EXR 块数量过多，请增大图块或使用扫描行')
  const multi = rows.length > 1 || opts.layout === 'multipart'
  const longNames = rows.some((p) => p.list.some((c) => c.id.length > 31))
  const flags = 2 + (multi ? 4096 : rows[0].tile ? 512 : 0) + (longNames ? 1024 : 0)
  const table = new Uint8Array(count * 8),
    v = le(table)
  const chunks = [
    ints(20000630, flags),
    ...rows.map((p) => header(p, multi)),
    ...(multi ? [zero] : []),
    table,
  ]
  let offset = chunks.reduce((n, b) => n + b.length, 0),
    i = 0
  const codec = blockCodec()
  for (const p of rows)
    for (let ty = 0; ty < p.ny; ty++)
      for (let tx = 0; tx < p.nx; tx++) {
        const x = tx * p.w,
          y = ty * p.h
        const block = { x, y, width: Math.min(width - x, p.w), height: Math.min(height - y, p.h) }
        const payload = writeExrBlock(p, p.list, block, codec)
        const head = ints(
          ...(multi ? [p.index] : []),
          ...(p.tile ? [tx, ty, 0, 0] : [p.data.y + y]),
          payload.length,
        )
        v.setUint32(i * 8, offset, true)
        i++
        chunks.push(head, payload)
        offset += head.length + payload.length
        check(offset <= 512 * 1024 * 1024, 'EXR 输出超过 512 MiB，请分别导出图层或选择半精度')
      }
  return concatBytes(chunks)
}
