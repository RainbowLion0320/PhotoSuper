// Extract a native-depth window as an ordinary PSD/PSB. Crops retain the
// color table, ICC profile and channel definitions, without leaking camera
// metadata, private thumbnails or the contents of unrelated layers.
import { check, dimensions, number } from './surface.js'
import { colorModeBlock } from './hdr-header.js'
import { view, be16, be32, signature, unicode } from './resources.js'
import { channelSize } from './preserve.js'
import { tagData } from './descriptor-bytes.js'
import { colorCount } from './merged.js'
import { concatBytes as join, readPlane, planeBytes, maxSample } from './channel-bytes.js'
import { readRange } from './large-source.js'
import { fieldLength as sized } from './large-splice.js'
import { rowStore, readRows } from './large-rows.js'

const displayResources = new Set([1005, 1037, 1039, 1041, 1046, 1047, 1049])
const plateResources = new Set([1006, 1007, 1045, 1053, 1077])

export function windowTarget(s, settings = {}) {
  const { layer, mask, channel } = settings
  const full = { x: 0, y: 0, width: s.width, height: s.height }
  if (layer == null) {
    check(!mask, '请选择蒙版所属图层')
    if (channel != null) number(channel, 0, s.channels - 1, true)
    return { ...full, name: '合成图', scalar: channel != null, channel }
  }
  const r = s.records[layer]
  check(r && (!r.divider || (mask && r.divider !== 3)), '请选择包含像素的图层')
  if (mask) {
    check(channel == null && ['user', 'real'].includes(mask), '请选择普通蒙版或真实蒙版')
    const id = mask === 'user' ? -2 : -3
    check(
      r.channels.some((c) => c.id === id && c.length > 2),
      '没有此蒙版的像素数据',
    )
    const [width, height] = channelSize(r.bytes, r, id)
    const off = r.mask + (id === -2 ? 4 : 24),
      v = view(r.bytes)
    return {
      name: r.name + ' · 蒙版',
      x: v.getInt32(off + 4),
      y: v.getInt32(off),
      width,
      height,
      r,
      scalar: true,
      channel: id,
    }
  }
  if (channel != null) number(channel, -1, 55, true)
  check(
    r.channels.some((c) => c.id === (channel ?? 0) && c.length > 2),
    '此图层没有可读取的指定通道像素',
  )
  return {
    x: r.left,
    y: r.top,
    width: r.right - r.left,
    height: r.bottom - r.top,
    name: r.name,
    r,
    scalar: channel != null,
    channel,
  }
}

function plan(target, settings) {
  const { maxSize, region } = settings
  const { x = 0, y = 0, width = target.width, height = target.height } = region || {}
  number(width, 1, target.width, true)
  number(height, 1, target.height, true)
  number(x, 0, target.width - width, true)
  number(y, 0, target.height - height, true)
  if (maxSize != null) number(maxSize, 1, 16384, true)
  const k = maxSize ? Math.min(1, maxSize / Math.max(width, height)) : 1
  const w = Math.max(1, Math.round(width * k)),
    h = Math.max(1, Math.round(height * k))
  dimensions(w, h)
  return { x, y, width, height, w, h, scaled: k !== 1 }
}
async function resources(s, target, signal, imageOnly) {
  const out = []
  let total = 0
  for (const r of s.assets) {
    if (
      !r.standard ||
      !(
        r.id === 1005 ||
        (!target.scalar && (displayResources.has(r.id) || (!target.r && !imageOnly && plateResources.has(r.id))))
      )
    )
      continue
    total += r.end - r.start
    check(total <= 48 * 1024 * 1024, '颜色配置或通道表过大')
    out.push(await readRange(s.source, r.start, r.end - r.start, signal))
  }
  return join([be32(total), ...out])
}

export function legacyName(name) {
  const b = signature(name.replace(/[^ -~]/gu, '?').slice(0, 255))
  const data = new Uint8Array(4 * Math.ceil((b.length + 1) / 4))
  data[0] = b.length
  data.set(b, 1)
  return data
}
// Native unassociated channels, big-endian, including optional transparency.
export function pixelRecord({
  x = 0,
  y = 0,
  width,
  height,
  psb,
  name,
  id,
  planes,
  alpha,
  mask,
  defaultColor = 0,
  tags = [],
  divider = 0,
}) {
  const channels = alpha ? [{ id: -1, data: alpha }] : []
  for (const [i, data] of planes.entries()) channels.push({ id: i, data })
  const bounds = join([be32(y), be32(x), be32(y + height), be32(x + width)])
  if (mask) channels.push({ id: -2, data: mask })
  const pascal = legacyName(name)
  const maskBlock = mask ? join([be32(20), bounds, Uint8Array.of(defaultColor, 0, 0, 0)]) : be32(0)
  const section = divider
    ? tagData('lsct', divider === 3 ? be32(3) : join([be32(divider), signature('8BIMpass'), be32(0)]))
    : new Uint8Array()
  const extra = join([
    maskBlock,
    be32(0),
    pascal,
    tagData('luni', unicode(name, false)),
    ...(id != null ? [tagData('lyid', be32(id))] : []),
    section,
    ...tags,
  ])
  const header = join([
    divider ? new Uint8Array(16) : bounds,
    be16(channels.length),
    ...channels.flatMap((c) => [be16(c.id), sized(2 + c.data.length, psb)]),
    signature('8BIMnorm'),
    Uint8Array.of(255, 0, divider ? 24 : 0, 0),
    be32(extra.length),
    extra,
  ])
  return { header, pixels: channels.flatMap((c) => [be16(0), c.data]) }
}
function layerSection(s, target, planes, alpha, w, h, psb) {
  if (!target.r || target.scalar) {
    if (!alpha) return sized(0, psb)
    const key = s.depth === 8 ? 'Mtrn' : 'Mt' + s.depth
    const body = join([sized(0, psb), be32(0), tagData(key, new Uint8Array(), { large: psb, global: true })])
    return join([sized(body.length, psb), body])
  }
  const single = pixelRecord({ width: w, height: h, psb, name: target.name || '图层', id: 1, planes, alpha })
  return stackSection(s.depth, [single], !!alpha, psb)
}

export function stackSection(depth, records, alpha, psb) {
  const body = join([
    be16(alpha ? -records.length : records.length),
    ...records.map((r) => r.header),
    ...records.flatMap((r) => r.pixels),
  ])
  const pad = new Uint8Array((4 - (body.length % 4)) % 4)
  const tag = (k, b) => tagData(k, b, { large: psb, global: true })
  const group =
    depth === 8
      ? join([sized(body.length + pad.length, psb), body, pad, be32(0)])
      : join([
          sized(0, psb),
          be32(0),
          ...(alpha ? [tag('Mt' + depth, new Uint8Array())] : []),
          tag('Lr' + depth, body),
        ])
  return join([sized(group.length, psb), group])
}

function whiteMatte(s, planes, alpha, w, h) {
  const max = maxSample(s.depth),
    a = readPlane(alpha, s.depth, w, h)
  return planes
    .map((bytes, j) => {
      const p = readPlane(bytes, s.depth, w, h).slice()
      const white = s.mode === 9 && j > 0 ? (max + 1) / 2 : max
      for (let i = 0; i < p.length; i++)
        if (a[i] > 0 && a[i] < max) {
          const v = white + ((p[i] - white) * a[i]) / max
          p[i] = s.depth === 32 ? v : Math.round(v)
        }
      return planeBytes(p, s.depth, w, h)
    })
    .concat(alpha)
}
export function collect(row, box, indices, buffers, progress) {
  const { depth, height } = row
  const { x, y, w, h, width } = box
  const stride = Math.ceil((w * depth) / 8),
    first = Math.floor((x * depth) / 8)
  const after = Math.ceil(((x + width) * depth) / 8)
  const unit = depth / 8,
    items = []
  for (const [j, ch] of indices.entries()) {
    const out = buffers[j]
    for (let k = 0; k < h; k++) {
      const dst = k * stride
      const i = ch * height + y + Math.floor(((k + 0.5) * box.height) / h)
      items.push({
        i,
        write(bytes, start) {
          if (depth !== 1 && w === width) {
            out.set(bytes.subarray(first - start, after - start), dst)
          } else
            for (let u = 0; u < w; u++) {
              const px = x + Math.floor(((u + 0.5) * width) / w)
              if (depth === 1) {
                if (bytes[(px >> 3) - start] & (128 >> px % 8)) out[dst + (u >> 3)] |= 128 >> u % 8
              } else {
                const src = px * unit - start
                for (let k = 0; k < unit; k++) out[dst + u * unit + k] = bytes[src + k]
              }
            }
        },
      })
    }
  }
  return readRows(row, items, first, after, progress)
}

export async function readWindow(s, settings = {}, signal, progress) {
  const t = windowTarget(s, settings),
    box = plan(t, settings)
  const { r, scalar } = t
  const { w, h } = box
  const alpha = !scalar && (r ? r.channels.some((c) => c.id === -1 && c.length > 2) : s.hasMergedAlpha)
  const n = colorCount(s.mode)
  const mode = scalar ? 1 : s.mode
  check(!scalar || s.depth !== 1, '位图请读取完整图像通道')
  check(r || !s.noComposite, '原稿没有可用的合成图，请改选单个图层或蒙版')
  check(!r || scalar || n > 0, '此颜色模式请选择单个通道')
  const imageOnly = settings.imageOnly && !r && !scalar && !!n
  const total = r ? n : imageOnly ? n + Number(alpha) : s.channels
  const indices = scalar ? [t.channel] : Array.from({ length: total }, (_, i) => i)
  if (r && alpha) indices.push(-1)
  const size = Math.ceil((w * s.depth) / 8) * h
  check(size * indices.length <= 160 * 1024 * 1024, '所选区域数据超过 160 MiB，请缩小范围')
  const planes = indices.map(() => new Uint8Array(size))
  if (r) {
    for (const [j, id] of indices.entries()) {
      const c = r.channels.find((c) => c.id === id)
      check(c && c.length > 2, '所选图层的颜色通道不完整')
      const row = await rowStore(s, signal, { ...c, width: t.width, height: t.height })
      await collect(row, box, [0], [planes[j]], progress && ((v) => progress((j + v) / indices.length)))
    }
  } else await collect(await rowStore(s, signal), box, indices, planes, progress)
  const psb = settings.psb ?? false
  const palette =
    !scalar && s.resources > 30 ? await readRange(s.source, 26, s.resources - 26, signal) : colorModeBlock(s.depth)
  const info = await resources(s, t, signal, imageOnly)
  const count = planes.length,
    transparency = alpha ? planes[n] : null
  const section = layerSection(s, t, planes.slice(0, n), transparency, w, h, psb)
  const merged = r && alpha ? whiteMatte(s, planes.slice(0, n), transparency, w, h) : planes
  const bytes = join([
    signature('8BPS'),
    be16(psb ? 2 : 1),
    new Uint8Array(6),
    be16(count),
    be32(h),
    be32(w),
    be16(s.depth),
    be16(mode),
    palette,
    info,
    section,
    be16(0),
    ...merged,
  ])
  return {
    bytes,
    box,
    name: t.name,
    compositeOf: !r && !scalar && !imageOnly ? s : undefined,
    targetOf: r || scalar ? s : undefined,
    selection:
      r || scalar ? { layer: settings.layer, mask: settings.mask, channel: settings.channel } : undefined,
    origin: { x: t.x + box.x, y: t.y + box.y },
    sourceWidth: t.width,
    sourceHeight: t.height,
  }
}
