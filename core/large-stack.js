// Recompose a crop without expanding the surrounding document. Only the
// temporary stack is simplified. The output retains the actual PSD records.
import { check } from './surface.js'
import { be16, be32, view } from './resources.js'
import { channelSize, scanPSD } from './preserve.js'
import { colorCount, compositePlanes, unpackRows } from './merged.js'
import { concatBytes as join, planeBytes, readPlane, sampleType, maxSample } from './channel-bytes.js'
import { openDocument, flatten } from './document.js'
import { eachComponentTile } from './compositor.js'
import { captureInks, processOutput, separatedMode } from './process-pixels.js'
import { makeColorTransform } from './tone.js'
import { fieldLength } from './large-splice.js'
import { cancelled, readRange } from './large-source.js'
import { regionDisplay, applyDisplay, descriptorLayers, regionPatterns } from './large-display.js'
import { maskPlane, boxFor, intersection } from './planes.js'
import { photoshopWord } from './precision-word.js'
import { featherReach } from './mask-feather.js'
import { rowStore } from './large-rows.js'
import { collect, stackSection, readWindow } from './large-window.js'

const adjustments = new Set([
  'brit',
  'levl',
  'curv',
  'expA',
  'vibA',
  'hue ',
  'hue2',
  'blnc',
  'blwh',
  'phfl',
  'mixr',
  'clrL',
  'nvrt',
  'post',
  'thrs',
  'grdm',
  'selc',
  'CgEd',
])
const displayTags = new Set(['lsct', 'lsdk', 'iOpa', 'clbl', 'infx', 'knko', 'brst', 'tsly', 'luni', 'lyid'])
const generators = new Set([
  'TySh',
  'tySh',
  'SoLd',
  'SoLE',
  'PlLd',
  'plLd',
  'SoCo',
  'PtFl',
  'GdFl',
  'vscg',
  'vstk',
])
const grow = (b, k) => ({ x: b.x - k, y: b.y - k, width: b.width + 2 * k, height: b.height + 2 * k })
export const paintedRecord = (r) => !r.divider && !r.keys.some((k) => generators.has(k) || adjustments.has(k))
export function intersectArea(a, b) {
  const x = Math.max(a.x, b.x),
    y = Math.max(a.y, b.y)
  const width = Math.min(a.x + a.width, b.x + b.width) - x
  const height = Math.min(a.y + a.height, b.y + b.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : null
}
function rect(area) {
  if (!area) return new Uint8Array(16)
  const { x, y, width, height } = area
  return join([be32(y), be32(x), be32(y + height), be32(x + width)])
}
export function mergedBytes(bytes, scan) {
  const stride = Math.ceil((scan.width * scan.depth) / 8)
  return compositePlanes(bytes, scan).list.map((p) => unpackRows(p, stride, scan.height, scan.psb))
}

// Images and masks have independent bounds. Read a channel only where its
// own rectangle intersects the page crop, never through the full layer.
async function extract(s, r, c, outer, clip, signal) {
  const size = clip.width * clip.height * (s.depth / 8)
  const bytes = new Uint8Array(size)
  const store = await rowStore(s, signal, { ...c, width: outer.width, height: outer.height })
  const box = {
    x: clip.x - outer.x,
    y: clip.y - outer.y,
    width: clip.width,
    height: clip.height,
    w: clip.width,
    h: clip.height,
  }
  await collect(store, box, [0], [bytes])
  return bytes
}
function applyCrop(raw, change, clip, window, step) {
  const overlap = intersectArea(clip, window)
  if (!overlap) return raw
  const next = raw.slice()
  for (let y = overlap.y; y < overlap.y + overlap.height; y++) {
    const start = ((y - window.y) * window.width + overlap.x - window.x) * step
    const end = start + overlap.width * step
    const offset = ((y - clip.y) * clip.width + overlap.x - clip.x) * step
    for (let i = start; i < end; i++)
      check(change.before[i] === raw[offset + i - start], '原稿通道已变化，请重新打开区域')
    next.set(change.after.subarray(start, end), offset)
  }
  return next
}

// When a document has a vector mask and a separate pixel mask, -3 is
// editable and -2 is a derived fallback. Keep both synchronized even on
// a hidden layer, without overwriting unrelated cached antialiased edges.
export async function maskFallback(s, r, window, change, signal) {
  const l = descriptorLayers(s, r).get(r.index)
  const a = l.realMask,
    m = l.mask
  check(a && m?.fromVectorData && l.vectorMask, '无法识别矢量蒙版与真实蒙版')
  const fallback = r.channels.find((c) => c.id === -2)
  if (!fallback || fallback.length <= 2 || a.disabled) return
  const area = (m) => ({ x: m.left, y: m.top, width: m.right - m.left, height: m.bottom - m.top })
  const bound = area(m),
    rawBound = area(a)
  const radius = featherReach(m.userMaskFeather)
  check(radius >= 0 && radius <= 3072, '蒙版羽化半径异常')
  const clip = intersectArea(bound, grow(window, radius))
  if (!clip) return
  const read = intersectArea(rawBound, grow(clip, radius))
  if (!read) return
  const padded = grow(clip, radius)
  check(padded.width * padded.height <= 12000000, '复合蒙版范围过大，请缩小区域')
  const c = r.channels.find((c) => c.id === -3)
  const raw = await extract(s, r, c, rawBound, read, signal)
  const after = applyCrop(raw, change, read, window, s.depth / 8)
  const max = maxSample(s.depth),
    { width, height } = clip
  function compute(bytes) {
    const plane = readPlane(bytes, s.depth, read.width, read.height)
    const realMask = {
      ...a,
      readCoverage(b) {
        const samples = new Float32Array(b.w * b.h).fill((a.defaultColor || 0) / 255)
        const section = intersection(b, boxFor(read.x, read.y, read.width, read.height))
        if (section)
          for (let j = 0; j < section.h; j++) {
            let src = (j + section.y - read.y) * read.width + section.x - read.x,
              dst = (j + section.y - b.y) * b.w + section.x - b.x
            for (let i = 0; i < section.w; i++) samples[dst++] = Math.min(1, Math.max(0, plane[src++] / max))
          }
        return samples
      },
    }
    return maskPlane(
      { ...l, realMask, forceVector: true, maskDomain: s },
      boxFor(clip.x, clip.y, width, height),
    )
  }
  const x = compute(raw),
    y = compute(after)
  if (!x || !y) return
  const before = await extract(s, r, fallback, bound, clip, signal)
  const values = readPlane(before, s.depth, width, height).slice()
  let changed = 0
  for (let i = 0; i < x.length; i++) {
    if (x[i] === y[i]) continue
    const value =
      s.depth === 32 ? y[i] : s.depth === 16 ? photoshopWord(Math.round(y[i] * max)) : Math.round(y[i] * max)
    if (values[i] === value) continue
    values[i] = value
    changed++
  }
  if (changed)
    return {
      channel: fallback,
      box: { x: clip.x - bound.x, y: clip.y - bound.y, width, height },
      width: bound.width,
      height: bound.height,
      before,
      after: planeBytes(values, s.depth, width, height),
      changed,
    }
}

async function cropRecord(s, r, page, target, budget, signal) {
  const n = colorCount(s.mode)
  const area = { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }
  const clip = !r.divider && intersectArea(area, page)
  const visible = !r.hidden && r.divider !== 3
  const layer = new Map()
  const channels = r.channels.filter((c) => c.id >= -3 && c.id < n)
  const pixels = [],
    updated = []
  const before = []
  const mask = visible ? r.bytes.slice(r.mask, r.ranges) : be32(0)
  if (mask.length >= 22) mask.fill(0, 4, 20)
  if (mask.length >= 40 && r.channels.some((c) => c.id === -3)) mask.fill(0, 24, 40)
  if (visible && clip) {
    check(
      r.keys.some((k) => adjustments.has(k)) ||
        Array.from({ length: n }, (_, i) => channels.some((c) => c.id === i && c.length > 2)).every(Boolean),
      '区域覆盖的图层缺少可用的像素缓存',
    )
  }
  for (const c of channels) {
    let outer = area,
      bounds = clip
    if (c.id <= -2 && visible) {
      const off = c.id === -2 ? 4 : 24
      const [width, height] = channelSize(r.bytes, r, c.id)
      const v = view(r.bytes)
      outer = { x: v.getInt32(r.mask + off + 4), y: v.getInt32(r.mask + off), width, height }
      bounds = intersectArea(outer, page)
      if (c.length > 2) mask.set(rect(bounds), off)
    }
    const present = visible && bounds && c.length > 2
    let data = new Uint8Array(),
      next
    if (present) {
      budget.bytes += bounds.width * bounds.height * (s.depth / 8)
      check(budget.bytes <= 96 * 1024 * 1024, '区域涉及的图层过多，请缩小范围再存回')
      data = await extract(s, r, c, outer, bounds, signal)
      const change = target.layer === r.index && target.changes.get(c.id)
      if (change) next = applyCrop(data, change, bounds, target.window, s.depth / 8)
    }
    check(!layer.has(c.id), '区域合成存在重复图层通道')
    layer.set(c.id, true)
    before.push(be16(c.id), fieldLength(2 + data.length, s.psb))
    pixels.push(be16(0), data)
    updated.push(be16(0), next || data)
  }
  const tags = r.blocks
    .filter((b) => displayTags.has(b.key) || (visible && adjustments.has(b.key)))
    .map((b) => r.bytes.subarray(b.start, b.end))
  const extra = join([mask, r.bytes.subarray(r.ranges, r.tags), ...tags])
  const header = join([
    rect(visible && clip),
    be16(channels.length),
    ...before,
    r.bytes.subarray(r.blend, r.blend + 12),
    be32(extra.length),
    extra,
  ])
  return { header, pixels, updated }
}

// Render tiles in absolute coordinates so the dissolve and dither grids
// keep their phase. The temporary document allocates only the crop.
function compose(s, page, layers, base, scan, display) {
  const section = stackSection(s.depth, layers, s.hasMergedAlpha, s.psb)
  const doc = openDocument(join([base.subarray(0, scan.layerMask), section, base.subarray(scan.composite)]))
  check(
    doc.compatibility.editable &&
      doc.original &&
      doc.layers.length > 0 &&
      flatten(doc.layers).length === s.records.filter((r) => r.divider !== 3).length,
    '无法核对局部图层栈，请单独保存区域',
  )
  for (const l of flatten(doc.layers)) {
    if (l.hidden) continue
    applyDisplay(l, display)
    if (l.type === 'adjustment') check(makeColorTransform(l.adjustment, doc), '此调整图层无法在区域内重算')
  }
  const { width, height } = page
  const type = sampleType(s.depth),
    max = maxSample(s.depth),
    n = colorCount(s.mode)
  const inks = separatedMode(doc) && processOutput({ ...doc, width, height })
  const result = inks ? inks.process.slice() : Array.from({ length: n }, () => new type(width * height))
  const alpha = new type(width * height)
  const encode = s.depth === 32 ? (v) => v : (v) => Math.round(Math.max(0, Math.min(1, v)) * max)
  doc.width = s.width
  doc.height = s.height
  if (s.versionInfo) doc.versionInfo = s.versionInfo
  doc.patterns = display.patterns
  doc.recompose = true
  eachComponentTile(
    doc,
    (data, b) => {
      const x = b.x - page.x,
        y = b.y - page.y
      if (inks) captureInks(inks, { ...b, x, y }, data)
      for (let row = 0, i = 0; row < b.h; row++) {
        let off = (y + row) * width + x
        for (let j = 0; j < b.w; j++, i += 4, off++) {
          const a = Math.max(0, Math.min(1, data[i + 3]))
          alpha[off] = encode(a)
          if (!inks) for (let c = 0; c < n; c++) result[c][off] = encode(1 + (data[i + c] - 1) * a)
        }
      }
    },
    true,
    page,
  )
  return [...result, alpha]
}
export async function mergedChanges(s, target, signal, progress) {
  if (target.hidden || s.noComposite) return
  const dpi = s.assets.find((a) => a.standard && a.id === 1005 && a.end - a.data >= 4)
  const resolution = dpi ? view(await readRange(s.source, dpi.data, 4, signal)).getUint32(0) / 65536 : 72
  const display = regionDisplay(s, target, resolution)
  display.patterns = await regionPatterns(s, display, signal)
  const page = intersectArea(grow(target.window, display.affected), {
    x: 0,
    y: 0,
    width: s.width,
    height: s.height,
  })
  if (!page) return
  const sample = grow(page, display.reach)
  check(sample.width * sample.height <= 16000000, '图层样式需要的合成范围过大，请缩小区域')
  check(page.width * page.height <= 12000000, '合成区域较大，请拆分为不超过 1200 万像素的区域')
  const base = await readWindow(s, { region: page, psb: s.psb }, signal)
  const scan = scanPSD(base.bytes)
  const count = colorCount(s.mode),
    size = count + Number(s.hasMergedAlpha)
  const old = mergedBytes(base.bytes, scan).slice(0, size)
  const layers = [],
    budget = { bytes: 0 }
  for (const r of s.records) {
    cancelled(signal)
    layers.push(await cropRecord(s, r, sample, target, budget, signal))
    progress?.(((r.index + 1) / s.records.length) * 0.75)
  }
  const before = compose(s, page, layers, base.bytes, scan, display)
  cancelled(signal)
  progress?.(0.85)
  const after = compose(
    s,
    page,
    layers.map((r) => ({ header: r.header, pixels: r.updated })),
    base.bytes,
    scan,
    display,
  )
  const { width, height } = page,
    max = maxSample(s.depth)
  const output = old.map((raw) => readPlane(raw, s.depth, width, height).slice())
  const tolerance = s.depth === 8 ? 3 : s.depth === 16 ? 258 : 0.002
  let changed = 0
  for (let i = 0; i < width * height; i++) {
    if (before.every((a, k) => a[i] === after[k][i])) continue
    check(s.hasMergedAlpha || after[count][i] === max, '原稿没有合成透明通道，请保持区域不透明')
    for (let k = 0; k < size; k++) {
      // Transparent colors vary among writers. They do not contribute to
      // the visible composite, so compare only alpha when fully transparent.
      if (k === count || before[count][i] !== 0)
        check(
          Math.abs(before[k][i] - output[k][i]) <= tolerance,
          '原始合成图与局部图层渲染不一致，请完整打开文档或单独保存区域',
        )
      if (before[k][i] !== after[k][i] || before[count][i] !== after[count][i]) output[k][i] = after[k][i]
    }
    changed++
  }
  progress?.(1)
  return { box: page, old, after: output.map((v) => planeBytes(v, s.depth, width, height)), changed }
}
