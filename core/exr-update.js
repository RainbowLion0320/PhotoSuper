// Update a view in place logically, without changing original chunk order,
// unknown attributes, unrelated channels, or bytes outside the chunk table.
// For lossy compression a changed block uses the EXR raw fallback. Running
// B44 or DWA again could damage *unmodified* pixels inside that block.
import { plateSamples } from './channels.js'
import { maxSample } from './channel-bytes.js'
import { concatBytes } from './channel-bytes.js'
import { check } from './surface.js'
import { nativeData } from './precision.js'
import { exrIndex, le } from './exr-index.js'
import { selectExr, exrIssues } from './exr-image.js'
import { readExrPlanes, writeExrBlock } from './exr-planes.js'
import { blockCodec } from './exr-codec.js'
import { exrGroups, exrPixels } from './exr-color.js'
import { ints } from './exr-output.js'
import { lightPixels, finiteSample } from './exr-export.js'
import { sceneMatrix, multiplyRGB } from './scene-color.js'

function replaceChunks(index, changes) {
  if (!changes.size) return index.bytes
  const { bytes, first } = index,
    header = bytes.slice(0, first),
    v = le(header)
  let offset = first,
    last = first
  const out = [header]
  for (const block of index.parts.flatMap((p) => p.chunks).sort((a, b) => a.start - b.start)) {
    if (block.start > last) {
      out.push(bytes.subarray(last, block.start))
      offset += block.start - last
    }
    v.setUint32(block.table, offset, true)
    const data = changes.get(block)
    if (data) {
      out.push(bytes.subarray(block.start, block.offset - 4), ints(data.length), data)
      offset += block.offset - block.start + data.length
    } else {
      out.push(bytes.subarray(block.start, block.end))
      offset += block.end - block.start
    }
    last = block.end
  }
  out.push(bytes.subarray(last))
  check(offset + bytes.length - last <= 512 * 1024 * 1024, '更新后的 EXR 超过 512 MiB')
  return concatBytes(out)
}
function put(c, i, value) {
  if (c.type === 0)
    check(
      Number.isInteger(value) && value >= 0 && value <= 4294967295,
      'UINT 通道只接受非负整数，请另存为浮点 EXR',
    )
  const next = finiteSample(value, c.type)
  if (c.samples[i] === next) return false
  c.samples[i] = next
  return true
}
// Ignore only a one-unit difference at the smallest floating-point
// magnitudes introduced by compositing a partly transparent sample.
const same = (x, y) => x === y || Math.abs(x - y) < 1e-13 * Math.max(1e-10, Math.abs(x), Math.abs(y))
export function updateViews(doc) {
  const src = doc.lightSource
  if (src?.format !== 'exr') return []
  try {
    const index = exrIndex(src.bytes, { headers: true })
    const { items, primary } = selectExr(index, src.settings)
    return items
      .flatMap((item) =>
        item.groups.map((g) => ({
          label: [item.part.name || '部分 ' + (item.part.index + 1), g.prefix || g.kind.toUpperCase()].join(
            ' · ',
          ),
          part: item.part.index,
          prefix: g.prefix,
          alpha: !!g.a && src.settings.alpha === 'channel',
          multi: item.part.levels.length > 1,
          primary: g === primary,
        })),
      )
      .sort((a, b) => Number(b.primary) - Number(a.primary))
  } catch {
    return []
  }
}
function alphaFromDocument(doc, items, primary, group, opts) {
  if (opts.plate === 'original') return
  const all = items
    .flatMap((item) => item.groups)
    .filter((g) => g.a)
    .sort((a, b) => Number(a === primary) - Number(b === primary))
  const id = all.indexOf(group) + 1
  const index = opts.plate ?? doc.plates?.findIndex((p) => p.id === id)
  check(
    Number.isInteger(index) && doc.plates?.[index],
    '独立 Alpha 通道已移除或改名，请指定通道或保留原件的 Alpha',
  )
  const values = plateSamples(doc, index)
  const scale = maxSample(doc.depth)
  return (i) => values[i] / scale
}
export function updateExr(doc, opts = {}, report = {}) {
  const src = doc.lightSource
  check(src?.format === 'exr', '当前文档没有可用的 EXR 原件，导入时可勾选嵌入原件')
  const index = exrIndex(src.bytes),
    settings = src.settings
  const { items, primary, area } = selectExr(index, settings)
  check(area.width === doc.width && area.height === doc.height, '画布尺寸已改变，请另存为新的 EXR')
  const target = opts.part ?? items.find((e) => e.groups.includes(primary)).part.index
  const item = items.find((e) => e.part.index === target)
  check(item, '当前窗口中没有该 EXR 部分')
  const { part, level, data } = item
  const prefix = opts.prefix ?? (item.groups.includes(primary) ? primary.prefix : item.groups[0].prefix)
  check(
    item.groups.some((g) => g.prefix === prefix),
    '当前窗口中不存在该通道组',
  )
  const codec = blockCodec(),
    planes = readExrPlanes(index, part, level, codec)
  const g = exrGroups(planes).find((g) => g.prefix === prefix)
  check(g, '没有匹配的 EXR 通道组')
  const full = g.kind !== 'yca' && g.channels.concat(g.a || []).every((c) => c.xs === 1 && c.ys === 1)
  const baseline = exrPixels(part, level, g, settings, exrIssues())
  const old = nativeData(baseline.canvas).data
  const next = lightPixels(doc).data
  const m = settings.space !== 'numbers' && g.kind === 'rgb' ? sceneMatrix(undefined, part.primaries) : null
  const separate = settings.alpha === 'channel'
  check(opts.plate === undefined || (separate && g.a), '仅独立 Alpha 通道可指定色版')
  const readAlpha =
    separate && g.a
      ? alphaFromDocument(
          doc,
          items,
          primary,
          item.groups.find((h) => h.prefix === prefix),
          opts,
        )
      : null
  const rgb = [],
    changed = new Set()
  const dx = area.x - data.x,
    dy = area.y - data.y
  const write = (x, y) =>
    changed.add(
      part.chunks[
        level.start + Math.floor(y / part.block.height) * level.nx + Math.floor(x / part.block.width)
      ],
    )
  let pixels = 0
  for (let v = 0, p = 0; v < area.height; v++)
    for (let u = 0; u < area.width; u++, p += 4) {
      const x = u + dx,
        y = v + dy
      const coverage = next[p + 3]
      if (x < 0 || y < 0 || x >= data.width || y >= data.height) {
        check(
          !coverage && (!readAlpha || !readAlpha(p / 4)),
          '编辑超出原件数据窗口，无法在保留窗口时写回，请另存 EXR',
        )
        continue
      }
      const i = y * data.width + x,
        q = i * 4,
        oldAlpha = separate && g.a ? baseline.alpha[i] : old[q + 3]
      if (separate) check(coverage === 1, '独立 Alpha 模式请编辑对应的色版，或另存带透明度的 EXR')
      const alpha = readAlpha ? readAlpha(p / 4) : separate ? oldAlpha : coverage
      const alphaSame = alpha === oldAlpha
      if (
        alphaSame &&
        (!coverage ||
          (same(old[q], next[p]) && same(old[q + 1], next[p + 1]) && same(old[q + 2], next[p + 2])))
      )
        continue
      check(full, '修改色差或稀疏采样组后，请另存为新 EXR')
      check(alphaSame || g.a, '所选通道组无法写入新的透明度，请另存带 Alpha 的 EXR')
      let touched = !alphaSame && put(g.a, i, alpha)
      const k =
        settings.alpha === 'straight' || (separate && alphaSame && alpha <= 0) ? 1 : Math.max(0, alpha)
      if (m) multiplyRGB(m, next[p], next[p + 1], next[p + 2], rgb)
      if (g.kind !== 'rgb')
        check(next[p] === next[p + 1] && next[p] === next[p + 2], '单通道不能保存彩色编辑，请另存 RGB EXR')
      for (let c = 0; c < g.channels.length; c++) {
        if (!m && alphaSame && same(old[q + c], next[p + c])) continue
        if (put(g.channels[c], i, (m ? rgb[c] : next[p + c]) * k)) touched = true
      }
      if (touched) {
        pixels++
        write(x, y)
      }
    }
  check(
    !changed.size || part.levels.length === 1 || opts.levelOnly,
    '多分辨率 EXR 请勾选仅更新所选层级，其他层级会保持原样',
  )
  const changes = new Map()
  const lossy = part.compression >= 5
  const encode = lossy ? (_, b, raw) => raw : codec
  for (const block of changed) changes.set(block, writeExrBlock(part, planes, block, encode))
  Object.assign(report, {
    part: target,
    level: [level.lx, level.ly],
    prefix,
    pixels,
    changedBlocks: changes.size,
    originalBlocks: index.parts.reduce((n, p) => n + p.count, 0) - changes.size,
    rawFallback: lossy && changes.size > 0,
  })
  return replaceChunks(index, changes)
}
