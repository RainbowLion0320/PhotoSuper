import { exrIndex, exrSummary } from './exr-index.js'
import { exrGroups, exrPixels } from './exr-color.js'
import { planeSize, readExrPlanes } from './exr-planes.js'
import { blockCodec } from './exr-codec.js'
import { check, dimensions } from './surface.js'

export function exrInfo(bytes) {
  const a = exrIndex(bytes, { headers: true }),
    result = exrSummary(a)
  result.parts.forEach((p, i) => {
    p.groups = exrGroups(a.parts[i].list).map((g) => ({ kind: g.kind, prefix: g.prefix, alpha: !!g.a }))
  })
  return result
}
function union(boxes) {
  const x = Math.min(...boxes.map((b) => b.x)),
    y = Math.min(...boxes.map((b) => b.y))
  return {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  }
}
export function selectExr(index, opts = {}) {
  const parts = opts.part == null ? index.parts : [index.parts[opts.part]]
  check(parts.every(Boolean), '文件中没有指定部分')
  const [lx, ly] = opts.level || [0, 0]
  const items = []
  let usage = 0,
    peak = 0
  for (const part of parts) {
    const level = part.levels.find((l) => l.lx === lx && l.ly === ly)
    check(level, '所选部分不包含该分辨率层级 · ' + part.index)
    const { width, height } = level
    const groups = exrGroups(part.list).filter(
      (g) =>
        (opts.prefix === undefined || g.prefix === opts.prefix) && (opts.aux !== 'skip' || g.kind !== 'aux'),
    )
    if (!groups.length) continue
    dimensions(width, height)
    peak = Math.max(peak, planeSize(part, level))
    usage += groups.length * width * height
    items.push({ part, level, groups, data: { x: part.data.x, y: part.data.y, width, height } })
  }
  check(items.length, '没有匹配的 EXR 通道组，请保留数据通道或选择其他部分')
  const area = union(
    items.flatMap((i) =>
      lx || ly || opts.window === 'data'
        ? [i.data]
        : opts.window === 'union'
          ? [i.part.display, i.data]
          : [i.part.display],
    ),
  )
  dimensions(area.width, area.height)
  const alpha =
    opts.alpha === 'channel' ? items.reduce((n, i) => n + i.groups.filter((g) => g.a).length, 0) : 0
  check(
    peak + 20 * usage + alpha * 4 * area.width * area.height <= 900 * 1024 * 1024,
    'EXR 所选通道和窗口需要过多内存，请缩小分辨率或选择单个部分或通道组',
  )
  const primary = items.flatMap((i) => i.groups).find((g) => g.kind !== 'aux') || items[0].groups[0]
  return { items, area, primary }
}
export function exrIssues() {
  return { invalid: 0, alpha: 0, integer: 0, emissive: 0 }
}
function planeInWindow(alpha, width, height, x, y, area) {
  if (x === 0 && y === 0 && width === area.width && height === area.height) return alpha
  const samples = new Float32Array(area.width * area.height)
  const start = Math.max(0, -x),
    end = Math.min(width, area.width - x)
  if (start < end)
    for (let j = Math.max(0, -y); j < Math.min(height, area.height - y); j++) {
      samples.set(alpha.subarray(j * width + start, j * width + end), (j + y) * area.width + x + start)
    }
  return samples
}
export function exrImage(bytes, opts, issues) {
  const index = exrIndex(bytes)
  const { items, area, primary } = selectExr(index, opts)
  const layers = [],
    codec = blockCodec()
  for (const { part, level, data, groups } of items) {
    const planes = readExrPlanes(index, part, level, codec)
    const all = exrGroups(planes)
    const x = data.x - area.x,
      y = data.y - area.y
    for (const sel of groups) {
      const g = all.find((g) => g.kind === sel.kind && g.prefix === sel.prefix)
      const { canvas, alpha } = exrPixels(part, level, g, opts, issues)
      const name =
        [part.name || (index.multi ? 'Part ' + (part.index + 1) : ''), g.prefix]
          .filter(Boolean)
          .join(' · ') || (g.kind === 'y' ? 'Y' : g.kind === 'yca' ? 'Y · RY · BY' : 'RGB')
      layers.push({
        name,
        canvas,
        x,
        y,
        visible: sel === primary,
        alpha: alpha && planeInWindow(alpha, data.width, data.height, x, y, area),
      })
    }
  }
  // The default view should also be the initial editing target.
  layers.sort((a, b) => Number(a.visible) - Number(b.visible))
  return { width: area.width, height: area.height, layers }
}
