import { check } from './surface.js'
import { scanPSD } from './preserve.js'
import { colorCount, compositePlanes, unpackRows } from './merged.js'
import { readPlane, planeBytes, sampleType, maxSample } from './channel-bytes.js'
import { openDocument, saveDocument, renderDocument } from './document.js'
import { verifySaved } from './audit.js'
import { describePlates } from './channels.js'
import { sameProfile } from './color-profile.js'
import { finishLarge } from './large-output.js'
import { readWindow } from './large-window.js'
import { appendLayer } from './large-records.js'
import { patchRows } from './large-splice.js'
import { returnTarget } from './large-target.js'

function samples(bytes, s) {
  const step = Math.ceil((s.width * s.depth) / 8)
  return compositePlanes(bytes, s).list.map((p) => unpackRows(p, step, s.height, s.psb))
}
const maxPlane = (depth, size) => new (sampleType(depth))(size).fill(maxSample(depth))
function matchedPlanes(base, result, sa, sb) {
  check(sa.mode === sb.mode && sa.depth === sb.depth, '请保持原色彩模式和位深')
  check(sa.width === sb.width && sa.height === sb.height, '请保持原区域尺寸')
  const old = samples(base, sa),
    after = samples(result, sb)
  const n = colorCount(sa.mode),
    size = sa.width * sa.height
  if (sa.hasMergedAlpha && !sb.hasMergedAlpha)
    after.splice(n, 0, planeBytes(maxPlane(sa.depth, size), sa.depth, sa.width, sa.height))
  else if (!sa.hasMergedAlpha && sb.hasMergedAlpha) {
    const alpha = readPlane(after[n], sa.depth, sa.width, sa.height)
    check(
      alpha.every((v) => v === maxSample(sa.depth)),
      '原稿没有合成透明通道，请保持区域不透明',
    )
    after.splice(n, 1)
  }
  check(old.length === after.length, '请保持原始通道数量')
  return { old, after }
}

function pixels(doc) {
  return renderDocument(doc).getContext('2d').getImageData(0, 0, doc.width, doc.height).data
}
// A PSD composite is matted toward white. A new masked layer has straight
// color samples instead. Its mask exposes precisely the changed pixels.
function patchFor(s, box, old, after, base, edited, settings, encoded) {
  const { depth } = s,
    n = colorCount(s.mode)
  const { x, y, width, height } = box
  const total = width * height,
    max = maxSample(depth)
  const sameDisplay = depth === 8 && [1, 3].includes(s.mode) && total <= 12000000
  const a = sameDisplay ? pixels(base) : null,
    b = sameDisplay ? pixels(edited) : null
  const read = (p) => readPlane(p, depth, width, height)
  const before = old.slice(0, n + Number(s.hasMergedAlpha)).map(read)
  const values = after.slice(0, n + Number(s.hasMergedAlpha)).map(read)
  const alpha = values[n] || maxPlane(depth, total)
  const coverage = new (sampleType(depth))(total)
  let wrap = false,
    changed = 0
  for (let i = 0; i < total; i++) {
    let same = true
    for (let j = 0; j < before.length; j++)
      if (!Object.is(before[j][i], values[j][i])) {
        same = false
        break
      }
    if (same) continue
    // The preview in 8-bit RGB may quantize partial alpha during a
    // rerender. Restore untouched pixels instead of locking the rounding
    // change into an opaque patch. Keep native ink and HDR comparisons.
    const p = i * 4
    if (a && a[p] === b[p] && a[p + 1] === b[p + 1] && a[p + 2] === b[p + 2] && a[p + 3] === b[p + 3]) {
      for (let j = 0; j < before.length; j++) values[j][i] = before[j][i]
      continue
    }
    changed++
    if (before[n]?.[i] > 0 && alpha[i] < max) wrap = true
    coverage[i] = max
  }
  if (!changed || !s.records.length) return { changed }
  check(n > 0 && [8, 16, 32].includes(depth), '此分层模式请单独保存区域副本')
  check(!wrap || settings.wrap, '半透明区域需要用互补蒙版隔开原图层。启用原稿编组后再存储，或单独保存区域')
  const smart = settings.kind !== 'pixel'
  const pack = (p) => planeBytes(p, depth, width, height)
  const planes = values.slice(0, n).map((p, j) => {
    const color = new (sampleType(depth))(p)
    const white = s.mode === 9 && j > 0 ? (max + 1) / 2 : max
    for (let i = 0; i < total; i++)
      if (alpha[i] > 0 && alpha[i] < max) {
        const c = white + ((color[i] - white) * max) / alpha[i]
        color[i] = depth === 32 ? c : Math.min(max, Math.max(0, Math.round(c)))
      }
    return pack(color)
  })
  const inverse = wrap ? pack(coverage.map((v) => max - v)) : null
  const patch = {
    x,
    y,
    width,
    height,
    planes,
    wrap,
    inverse,
    resolution: base.resolution,
    alpha: pack(smart ? alpha : alpha.map((v, i) => (coverage[i] ? v : 0))),
    embedded: smart ? encoded : null,
    mask: smart ? pack(coverage) : null,
    name: settings.name || '区域 ' + x + ' · ' + y,
  }
  return { changed, patch }
}

function checkBase(s, box, base, edited, targeted) {
  check(
    !box.scaled && base.width === box.width && base.height === box.height,
    '只有原分辨率区域可以写回大文档',
  )
  check(base.width === edited.width && base.height === edited.height, '请恢复到原区域尺寸')
  check(
    sameProfile(base.profile, edited.profile) && !!base.untagged === !!edited.untagged,
    '请保持区域的原始颜色配置',
  )
  check(base.mode === edited.mode && base.depth === edited.depth, '请保持原色彩模式和位深')
  check(base.resolution === edited.resolution && base.resolutionY === edited.resolutionY, '请保持原分辨率')
  check(
    JSON.stringify(describePlates(base)) === JSON.stringify(describePlates(edited)),
    '请保持原始通道顺序和属性',
  )
  if (targeted) return
  check(!s.noComposite && !s.ambiguous, '原稿缺少有效合成图或包含多个图层区')
  check(
    box.x >= 0 && box.y >= 0 && box.width + box.x <= s.width && box.height + box.y <= s.height,
    '写回位置超出画布',
  )
}

export async function returnWindow(s, window, edited, settings = {}, signal, progress) {
  const targeted = window.targetOf === s
  check(window.compositeOf === s || targeted, '请选择同一文件的区域')
  const { box, bytes } = window
  const base = openDocument(bytes)
  checkBase(s, box, base, edited, targeted)
  if (targeted) {
    check(edited.original === bytes, '请选择同一完整合成图、图层或通道区域的编辑文档')
    const encoded = saveDocument(edited)
    verifySaved(edited, encoded)
    return returnTarget(s, window, edited, encoded, signal, progress)
  }
  const original = scanPSD(bytes)
  check(
    !original.records.length &&
      original.mode === s.mode &&
      original.depth === s.depth &&
      original.channels === s.channels,
    '请选择完整合成通道的区域',
  )
  const encoded = saveDocument(edited)
  verifySaved(edited, encoded)
  const out = scanPSD(encoded)
  const { old, after } = matchedPlanes(bytes, encoded, original, out)
  const { patch, changed } = patchFor(s, box, old, after, base, edited, settings, encoded)
  const { edits, count } = await patchRows(s, box, old, after, signal, (v) => progress?.(v * 0.72))
  let added = 0,
    layerId
  if (patch) {
    const inserted = await appendLayer(s, patch, signal)
    for (const e of inserted.edits) edits.push(e)
    ;({ added, layerId } = inserted)
  }
  const { output, index, thumbnail, thumbnailWarning } = await finishLarge(s, edits, changed, signal)
  check(
    index.records.length === s.records.length + added &&
      index.width === s.width &&
      index.height === s.height &&
      index.depth === s.depth &&
      index.channels === s.channels,
    '原尺寸副本回读时文档结构有差异',
  )
  if (patch) {
    const top = index.records.at(-1)
    check(
      top.id === layerId &&
        top.name === patch.name &&
        top.left === box.x &&
        top.top === box.y &&
        top.right === box.x + box.width &&
        top.bottom === box.y + box.height,
      '区域图层的位置或名称读回有差异',
    )
    if (patch.embedded)
      check(
        top.keys.includes('SoLd') && index.globalBlocks.some((b) => b.key === 'lnk2'),
        '嵌入的区域信息缺失',
      )
  }
  const region = await readWindow(index, { region: box }, signal, (v) => progress?.(0.72 + 0.28 * v))
  const again = samples(region.bytes, scanPSD(region.bytes))
  check(
    again.length === after.length && after.every((p, i) => p.every((v, j) => v === again[i][j])),
    '大文档副本区域内的像素回读有差异',
  )
  return {
    output,
    index,
    thumbnail,
    thumbnailWarning,
    layerId,
    changed,
    added,
    rows: count,
    wrapped: !!patch?.wrap,
    kind: patch ? (patch.embedded ? 'smart' : 'pixel') : count ? 'merged' : 'copy',
  }
}
