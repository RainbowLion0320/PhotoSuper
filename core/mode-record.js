// Rebuild record headers and channel streams. Do not serialize TySh, Txt2,
// Smart Object descriptors, effects, vector paths or unknown tags through
// a partial object model merely because pixel storage is changing.
import { be16, be32, signature, unicode } from './resources.js'
import { concatBytes as join, planeBytes, readPlane } from './channel-bytes.js'
import { layerBytes, layerChannelData } from './pixel-preservation.js'
import { channelSize } from './preserve.js'
import { tagData } from './descriptor-bytes.js'
import { convertFilterResources } from './filter-resources.js'
import { check, dimensions } from './surface.js'
import { modeLookupTail } from './lut-mode.js'

const length = (size, psb) => (psb ? join([be32(0), be32(size)]) : be32(size))
const pad = (n) => new Uint8Array((4 - (n % 4)) % 4)
const streams = new Set(['Layr', 'Lr16', 'Lr32', 'Mtrn', 'Mt16', 'Mt32'])

function layerPixels(bytes, r, plan) {
  const { old, depth, n, m } = plan
  const w = r.right - r.left,
    h = r.bottom - r.top
  const raw = (c) => bytes.subarray(c.start, c.end)
  const values = (c, w, h) => {
    dimensions(w, h)
    return readPlane(layerBytes(bytes, c, w, h, old, r.psb), old, w, h)
  }
  const pack = (p, w, h) => layerChannelData(planeBytes(p, depth, w, h), w, h, depth, r.psb)
  const color = (c) => c.id >= 0 && c.id < n
  const channels = r.channels.filter(color).sort((a, b) => a.id - b.id)
  const list = []
  const ids = new Set(r.channels.map((c) => c.id))
  check(ids.size === r.channels.length, '图层包含重复通道')
  const filled = channels.some((c) => c.length > 2)
  if (filled) check(channels.length === n && channels.every((c) => c.length > 2), '图层的颜色平面不完整')
  let done = false
  for (const c of r.channels) {
    if (color(c)) {
      if (done) continue
      done = true
      if (filled) {
        const planes = plan.colors(
          channels.map((p) => values(p, w, h)),
          w,
          h,
          { x: r.left, y: r.top },
        )
        for (const [id, p] of planes.entries()) list.push({ id, bytes: pack(p, w, h) })
      } else for (let id = 0; id < m; id++) list.push({ id, bytes: raw(channels[id] ?? channels[0]) })
    } else {
      const id = c.id >= n ? c.id + m - n : c.id
      let data = raw(c)
      if (old !== depth && c.length > 2) {
        const [width, height] = channelSize(bytes, r, c.id)
        data = pack(plan.coverage(values(c, width, height)), width, height)
      }
      list.push({ id, bytes: data })
    }
  }
  return list
}
function singleLayer(s, depth, { planes, alpha }) {
  const list = [alpha, ...planes].map((p, i) => ({
    id: i - 1,
    bytes: layerChannelData(planeBytes(p, depth, s.width, s.height), s.width, s.height, depth, s.psb),
  }))
  const extra = join([
    be32(0),
    be32(0),
    Uint8Array.of(5),
    signature('Image'),
    be16(0),
    tagData('luni', unicode('合并图像', false)),
    tagData('lyid', be32(1)),
  ])
  return {
    bounds: join([be32(0), be32(0), be32(s.height), be32(s.width)]),
    list,
    tail: join([signature('8BIMnorm'), Uint8Array.of(255, 0, 0, 0), be32(extra.length), extra]),
  }
}

export function modeLayers(bytes, s, planFor, alpha, flatten, flatPixels, dst) {
  const len = (n) => length(n, s.psb)
  const plan = planFor(s.depth),
    depth = plan.depth
  const records = [],
    data = []
  let total = 0
  const add = ({ bounds, list, tail }) => {
    check(list.length <= 56, '图层通道过多')
    const record = join([
      bounds,
      be16(list.length),
      ...list.flatMap(({ id, bytes }) => [be16(id), len(bytes.length)]),
      tail,
    ])
    records.push(record)
    total += record.length
    for (const c of list) {
      data.push(c.bytes)
      total += c.bytes.length
    }
    check(total <= 512 * 1024 * 1024, '转换后图层数据超过 512 MiB')
  }
  if (flatPixels) add(singleLayer(s, depth, flatPixels))
  else if (!flatten)
    for (const r of s.records)
      add({
        bounds: bytes.subarray(r.start, r.start + 16),
        list: layerPixels(bytes, r, plan),
        tail: (dst?.profileChanged && r.keys.includes('clrL') && modeLookupTail(bytes, r, dst)) ||
          bytes.subarray(r.blend, r.end),
      })
  const N = records.length
  const body = N ? join([be16(alpha ? -N : N), ...records, ...data]) : new Uint8Array()
  const parts = []
  if (depth === 8 && N) parts.push(len(body.length + pad(body.length).length), body, pad(body.length))
  else parts.push(len(0))
  parts.push(!flatten && s.globalTags - s.global >= 4 ? bytes.subarray(s.global, s.globalTags) : be32(0))
  const tag = (key, payload) => tagData(key, payload, { global: true, large: s.psb })
  if (alpha && (depth !== 8 || !N || s.globalKeys.includes('Mtrn')))
    parts.push(tag(depth === 8 ? 'Mtrn' : 'Mt' + depth, new Uint8Array()))
  if (depth !== 8 && N) parts.push(tag('Lr' + depth, body))
  if (!flatten) {
    const filters = convertFilterResources(bytes, s, planFor)
    for (const [i, block] of s.globalBlocks.entries()) {
      if (streams.has(block.key)) continue
      parts.push(
        filters.get(block.key) ?? bytes.subarray(block.start, s.globalBlocks[i + 1]?.start ?? s.composite),
      )
    }
  }
  return [len(parts.reduce((n, p) => n + p.length, 0)), ...parts]
}
