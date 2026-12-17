// In-place regional edits are published to a new file. Keep the original
// layer count, native samples and all unrelated descriptors and channels.
import { check } from './surface.js'
import { view } from './resources.js'
import { colorCount } from './merged.js'
import { scanPSD } from './preserve.js'
import { layerBytes } from './pixel-preservation.js'
import { nativeData } from './precision.js'
import { photoshopWord } from './precision-word.js'
import { maxSample, sampleType, planeBytes, readPlane } from './channel-bytes.js'
import { windowTarget, readWindow } from './large-window.js'
import { patchRows } from './large-splice.js'
import { replaceLayerRows } from './large-records.js'
import { cancelled } from './large-source.js'
import { finishLarge } from './large-output.js'
import { paintedRecord, mergedChanges, mergedBytes, maskFallback } from './large-stack.js'

const equal = (a, b) => a.length === b?.length && a.every((v, i) => v === b[i])
function protection(r) {
  const entry = r.blocks.find((b) => b.key === 'lspf')
  if (!entry) return 0
  check(entry.length >= 4, '图层锁定记录不完整')
  return view(r.bytes).getUint32(entry.data)
}
function parents(s, r) {
  const out = []
  let depth = 0
  for (let i = r.index + 1; i < s.records.length; i++) {
    const item = s.records[i]
    if (item.divider === 3) depth++
    else if (item.divider) {
      if (depth) depth--
      else out.push(item)
    }
  }
  return out
}
export function targetPermission(s, selection) {
  check(!s.ambiguous, '原稿存在多个图层区，无法安全存回')
  const t = windowTarget(s, selection),
    r = t.r
  const colors = colorCount(s.mode)
  check([8, 16, 32].includes(s.depth) && [1, 3, 4, 9].includes(s.mode), '此色彩模式仅支持单独保存区域')
  if (!r) {
    check(
      t.scalar && !s.noComposite && (!s.records.length || t.channel >= colors + Number(s.hasMergedAlpha)),
      '分层稿的合成颜色或透明度来自图层，请选择具体图层或全部合成通道',
    )
    return { t, kind: 'channel' }
  }
  const parent = parents(s, r)
  const lock = protection(r)
  check(!(lock & 0x80000000) && !parent.some((p) => protection(p) & 0x80000000), '图层或所在组已锁定')
  const mask = !!selection.mask
  if (selection.mask === 'user' && r.ranges >= r.mask + 22 && r.bytes[r.mask + 21] & 8)
    throw Error(
      r.channels.some((c) => c.id === -3 && c.length > 2)
        ? '此蒙版是矢量合成缓存，请选择真实用户蒙版'
        : '矢量蒙版的预览缓存受保护，请在完整文档内编辑路径',
    )
  if (!mask) {
    check(paintedRecord(r), '文字、形状、调整和智能对象的像素缓存受保护。可编辑其用户蒙版或单独保存区域')
    check(!(lock & 2), '图层像素已锁定')
    check(!t.scalar || t.channel < colors, '此通道仅支持单独保存区域')
  }
  const alphaLock = !!(lock & 1 || r.flags & 1)
  check(!(alphaLock && t.channel === -1), '图层透明度已锁定')
  return {
    t,
    kind: mask ? 'mask' : t.scalar ? 'layerChannel' : 'layer',
    alphaLock,
    hidden: r.hidden || parent.some((p) => p.hidden),
  }
}
function rawLayer(bytes, scan, id) {
  const r = scan.records[0]
  const channel = r.channels.find((c) => c.id === id)
  if (!channel) {
    check(id === -1, '区域图层缺少颜色通道')
    const fill = new (sampleType(scan.depth))(scan.width * scan.height).fill(maxSample(scan.depth))
    return planeBytes(fill, scan.depth, scan.width, scan.height)
  }
  return layerBytes(bytes, channel, scan.width, scan.height, scan.depth, scan.psb)
}
function directLayer(d, scan) {
  const r = scan.records[0],
    l = d.layers[0]
  return (
    scan.records.length === 1 &&
    l.type === 'pixel' &&
    !l.hidden &&
    !l.clipping &&
    l.opacity === 1 &&
    (l.fillOpacity ?? 1) === 1 &&
    !l.mask &&
    !l.realMask &&
    !l.vectorMask &&
    !l.effects &&
    !l.blendingRanges &&
    !l.knockout &&
    (l.blendMode || 'normal') === 'normal' &&
    r.left === 0 &&
    r.top === 0 &&
    r.right === d.width &&
    r.bottom === d.height
  )
}
function planes(bytes, encoded, original, out, edited, t) {
  const { width, height, depth } = original
  const before = mergedBytes(bytes, original),
    after = mergedBytes(encoded, out)
  const n = colorCount(original.mode),
    max = maxSample(depth),
    size = width * height
  const unpack = (p) => readPlane(p, depth, width, height)
  const pack = (a) => planeBytes(a, depth, width, height)
  const alpha = out.hasMergedAlpha ? unpack(after[n]) : new (sampleType(depth))(size).fill(max)
  if (!original.hasMergedAlpha)
    check(
      alpha.every((v) => v === max),
      '目标通道不含透明度，请保持区域不透明',
    )
  const ids = t.scalar ? [t.channel] : Array.from({ length: n }, (_, i) => i)
  if (!t.scalar && original.hasMergedAlpha) ids.push(-1)
  const changes = new Map()
  const touched = new Uint8Array(size)
  const direct = !t.scalar && directLayer(edited, out)
  // A merged PSD crop contains normalized 16-bit output. Match Photoshop's
  // working levels when painting display colors over an untouched base.
  // Never re-quantize a high-depth import, an unchanged word or hidden ink.
  const displayPaint =
    depth === 16 &&
    edited.layers.length > 1 &&
    !edited.layers[0].fields.length &&
    edited.layers
      .slice(1)
      .every(
        (l) =>
          l.canvas &&
          !nativeData(l.canvas) &&
          !l.children &&
          !l.mask &&
          !l.effects &&
          ['pixel', 'text'].includes(l.type),
      )
  const inputAlpha = original.hasMergedAlpha ? unpack(before[n]) : null
  for (const id of ids) {
    const source = t.scalar ? before[0] : rawLayer(bytes, original, id)
    let dst
    if (t.scalar) dst = after[0]
    else if (direct) dst = rawLayer(encoded, out, id)
    else if (id === -1) dst = pack(alpha)
    else {
      // Only unmatte changed samples. Even an exact inverse of a rounded
      // white matte cannot recover hidden RGB or very low-alpha colors.
      const current = unpack(source).slice(),
        old = unpack(before[id]),
        next = unpack(after[id])
      const white = original.mode === 9 && id > 0 ? (max + 1) / 2 : max
      for (let i = 0; i < size; i++) {
        if (alpha[i] === 0 || (old[i] === next[i] && (inputAlpha?.[i] ?? max) === alpha[i])) continue
        const v = white + ((next[i] - white) * max) / alpha[i]
        current[i] = depth === 32 ? v : Math.min(max, Math.max(0, Math.round(v)))
      }
      dst = pack(current)
    }
    if (equal(source, dst)) continue
    check(source.length === dst.length, '区域修改后的通道大小不同')
    if (displayPaint) {
      const src = unpack(source),
        values = unpack(dst).slice()
      for (let i = 0; i < values.length; i++) if (values[i] !== src[i]) values[i] = photoshopWord(values[i])
      dst = pack(values)
      if (equal(source, dst)) continue
    }
    for (let j = 0; j < source.length; j++) if (source[j] !== dst[j]) touched[Math.floor((j * 8) / depth)] = 1
    changes.set(id, { before: source, after: dst })
  }
  return { ids, changes, changed: touched.reduce((n, v) => n + v, 0) }
}
export async function returnTarget(s, win, edited, encoded, signal, progress) {
  const { selection, box, bytes, origin } = win
  const { t, alphaLock, hidden, kind } = targetPermission(s, selection)
  check(
    origin.x === t.x + box.x &&
      origin.y === t.y + box.y &&
      box.width + box.x <= t.width &&
      box.height + box.y <= t.height &&
      box.x >= 0 &&
      box.y >= 0,
    '区域超出所选图层或通道的原始边界',
  )
  const original = scanPSD(bytes),
    out = scanPSD(encoded)
  check(
    original.mode === (t.scalar ? 1 : s.mode) &&
      original.depth === s.depth &&
      original.mode === out.mode &&
      original.depth === out.depth &&
      original.width === out.width &&
      original.height === out.height &&
      original.records.length === Number(!t.scalar),
    '区域的图层或通道信息不一致',
  )
  const { ids, changes, changed } = planes(bytes, encoded, original, out, edited, t)
  check(!alphaLock || !changes.has(-1), '图层透明度已锁定')
  let edits = [],
    rows = 0,
    preview,
    cache,
    mergedRows = 0
  const r = t.r,
    window = { ...origin, width: box.width, height: box.height }
  if (r) {
    const replacements = []
    for (const [id, p] of changes) {
      cancelled(signal)
      const channel = r.channels.find((c) => c.id === id)
      check(channel && channel.length > 2, '原始图层未存储此通道')
      const index = replacements.length
      const result = await patchRows(
        s,
        box,
        [p.before],
        [p.after],
        signal,
        (value) => progress?.(((index + value) * 0.3) / changes.size),
        { ...channel, width: t.width, height: t.height },
      )
      replacements.push({ channel, edits: result.edits })
      rows += result.count
    }
    if (changes.has(-3)) {
      cache = await maskFallback(s, r, window, changes.get(-3), signal)
      if (cache) {
        const { channel, width, height } = cache
        const result = await patchRows(s, cache.box, [cache.before], [cache.after], signal, null, {
          ...channel,
          width,
          height,
        })
        replacements.push({ channel, edits: result.edits })
        rows += result.count
      }
    }
    edits = replaceLayerRows(s, r, replacements)
    if (changed)
      preview = await mergedChanges(s, { layer: r.index, hidden, changes, window }, signal, (v) =>
        progress?.(0.3 + 0.35 * v),
      )
    if (preview?.changed) {
      const p = await patchRows(s, preview.box, preview.old, preview.after, signal, (v) =>
        progress?.(0.65 + v * 0.12),
      )
      mergedRows = p.count
      for (const span of p.edits) edits.push(span)
    }
  } else if (changed) {
    const p = changes.get(t.channel)
    const result = await patchRows(s, box, [p.before], [p.after], signal, (v) => progress?.(v * 0.77), null, [
      t.channel,
    ])
    rows = result.count
    edits = result.edits
  }
  const visible = r ? preview?.changed : changed && t.channel < colorCount(s.mode) + Number(s.hasMergedAlpha)
  const { output, index, thumbnail, thumbnailWarning } = await finishLarge(s, edits, visible, signal)
  check(
    index.width === s.width &&
      index.height === s.height &&
      index.mode === s.mode &&
      index.depth === s.depth &&
      index.channels === s.channels &&
      index.psb === s.psb &&
      index.hasMergedAlpha === s.hasMergedAlpha &&
      index.records.length === s.records.length &&
      index.records.every((b, i) => {
        const a = s.records[i]
        return (
          a.id === b.id &&
          a.name === b.name &&
          a.channels.length === b.channels.length &&
          a.channels.every(
            (c, j) =>
              c.id === b.channels[j].id &&
              (c.length === b.channels[j].length ||
                (i === selection.layer && (changes.has(c.id) || (c.id === -2 && cache)))),
          )
        )
      }),
    '回读时大文档图层或通道结构有差异',
  )
  const again = await readWindow(index, { ...selection, region: box }, signal, (v) =>
    progress?.(0.77 + v * 0.13),
  )
  const checkScan = scanPSD(again.bytes)
  for (const id of ids) {
    const now = t.scalar ? mergedBytes(again.bytes, checkScan)[0] : rawLayer(again.bytes, checkScan, id)
    const expected =
      changes.get(id)?.after ?? (t.scalar ? mergedBytes(bytes, original)[0] : rawLayer(bytes, original, id))
    check(equal(now, expected), '存回后目标图层或通道的原始样本读回有差异')
  }
  if (cache) {
    const re = await readWindow(index, { layer: r.index, mask: 'user', region: cache.box }, signal)
    check(equal(mergedBytes(re.bytes, scanPSD(re.bytes))[0], cache.after), '复合蒙版预览读回不一致')
  }
  if (preview?.changed) {
    const re = await readWindow(index, { region: preview.box }, signal, (v) => progress?.(0.9 + v * 0.1))
    const samples = mergedBytes(re.bytes, scanPSD(re.bytes))
    check(
      preview.after.every((v, i) => equal(samples[i], v)),
      '存回后区域合成的样本读回有差异',
    )
  }
  progress?.(1)
  return {
    output,
    index,
    thumbnail,
    thumbnailWarning,
    rows,
    changed,
    kind: changed ? kind : 'copy',
    added: 0,
    layer: selection.layer,
    channel: t.channel,
    mergedRows,
    mergedPixels: preview?.changed || 0,
    maskCachePixels: cache?.changed || 0,
  }
}
