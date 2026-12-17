// In a Photoshop PDF, "Alph" embeds saved selections. Spot ink pixels
// have separate image streams. Channel identifiers must follow the extra
// samples, not the display order of the page's image XObjects.
import { taggedBlocks } from './preserve.js'
import { be16, be32, view, unicode, signature } from './resources.js'
import { check } from './surface.js'
import { concatBytes as join } from './channel-bytes.js'
import { layerBytes } from './pixel-preservation.js'
import { encodePlane } from './merged.js'
import { serializeMetadata } from './channels.js'

const pad = (n) => new Uint8Array((4 - (n % 4)) % 4)
const kinds = { sele: 'selected', spot: 'spot', prot: 'protected' }
const codes = Object.fromEntries(Object.entries(kinds).map(([k, v]) => [v, k]))
export const pdfBlock = (key, data) =>
  join([signature('8BIM' + key), be32(data.length), data, pad(data.length)])
function expand(bytes, fill, { width, height, depth }) {
  const stride = depth / 8,
    full = new Uint8Array(width * height * stride).fill(fill)
  if (!bytes) return full
  const v = view(bytes)
  check(bytes.length >= 18, 'PDF 的 Alpha 数据矩形被截断')
  const [y, x, bot, right] = [0, 4, 8, 12].map((i) => v.getInt32(i))
  if (right === x || bot === y) return full
  const w = right - x,
    h = bot - y
  check(
    w > 0 && h > 0 && x >= 0 && y >= 0 && right <= width && bot <= height,
    'PDF 中的 Alpha 通道超出文档边界',
  )
  const part = layerBytes(
    bytes,
    { start: 16, end: bytes.length, length: bytes.length - 16 },
    w,
    h,
    depth,
    false,
  )
  for (let j = 0; j < h; j++)
    full.set(part.subarray(j * w * stride, (j + 1) * w * stride), ((y + j) * width + x) * stride)
  return full
}
export function readPdfChannels(bytes, src, spotPlanes) {
  const v = view(bytes),
    count = v.getUint32(4)
  const maxSize = src.width * src.height * (src.depth / 8)
  check(
    count + src.components + Number(src.alpha) <= 56 && count * maxSize <= 400 * 1048576,
    'PDF 附加通道过多',
  )
  let pos = 8,
    spot = 0
  const plates = [],
    planes = []
  for (let i = 0; i < count; i++) {
    pos += pad(pos).length
    const len = v.getUint32(pos)
    pos += 4
    check(len >= 8 && pos + len <= bytes.length, 'PDF 通道记录大小异常')
    const fill = v.getUint32(pos + 4) & 255
    const fields = new Map()
    for (const b of taggedBlocks(bytes, v, pos + 8, pos + len)) {
      check(!fields.has(b.key), 'PDF 通道内部字段重复')
      fields.set(b.key, bytes.subarray(b.data, b.end))
    }
    pos += len
    const name = fields.get('name')
    const chars = name ? view(name).getUint32(0) : 0
    check(chars <= 32768 && (!chars || 4 + chars * 2 <= name.length), 'PDF 通道名称损坏')
    const label = chars
      ? new TextDecoder('utf-16be', { fatal: true })
          .decode(name.subarray(4, 4 + 2 * chars))
          .replace(/\0$/, '')
      : 'Alpha ' + (i + 1)
    const type = fields.get('kind')
    const code = type ? String.fromCharCode(...type.subarray(4, 8)) : 'prot'
    check(Object.hasOwn(kinds, code), 'PDF 通道种类不受支持')
    const kind = kinds[code]
    const opacity = (fields.get('opac')?.[0] ?? 128) / 255
    const id = fields.has('id  ') ? view(fields.get('id  ')).getUint32(0) : i + 1
    const raw = fields.get('colr')
    check(!raw || raw.length >= 10, 'PDF 通道显示颜色不完整')
    const plane = kind === 'spot' ? spotPlanes[spot++] : expand(fields.get('data'), fill, src)
    check(plane?.length === maxSize, 'PDF 中缺少专色版或数据长度异常')
    plates.push({ name: label, id, raw, kind, opacity, color: '#ff0000' })
    planes.push(plane)
  }
  check(spot === spotPlanes.length, 'PDF 专色图像数与记录不一致')
  return { planes, metadata: serializeMetadata({ plates }, src.alpha) }
}
export function pdfChannels(doc, s, planes, components) {
  const plates = doc.plates || []
  check(plates.length === planes.length, 'PSD 额外通道与名称数量不匹配')
  if (!plates.length) return { spots: [] }
  const body = [be32(components + plates.length), be32(plates.length)]
  const spots = [],
    display = serializeMetadata(doc, false).get(1077)
  for (let i = 0; i < plates.length; i++) {
    const p = plates[i],
      bytes = planes[i],
      offset = 4 + 13 * i
    const fill = bytes[0] === 255 ? 255 : 0
    const record = [
      be32(i + components),
      be32(fill ? -1 : 0),
      pdfBlock('name', unicode(p.name, false)),
      pdfBlock('kind', signature('8BIM' + codes[p.kind])),
      pdfBlock('opac', Uint8Array.of(Math.round(255 * p.opacity))),
      pdfBlock('colr', display.subarray(offset, offset + 10)),
      pdfBlock('id  ', be32(p.id)),
    ]
    if (p.kind === 'spot') spots.push(bytes)
    else if (!bytes.every((b) => b === fill)) {
      const { counts, payload } = encodePlane(bytes, s.width * (s.depth / 8), s.height, false, 1)
      const data =
        counts.length + payload.length < bytes.length ? [be16(1), counts, payload] : [be16(0), bytes]
      record.push(pdfBlock('data', join([be32(0), be32(0), be32(s.height), be32(s.width), ...data])))
    }
    const value = join(record)
    body.push(be32(value.length), value, pad(value.length))
  }
  return { block: pdfBlock('Alph', join(body)), spots }
}
