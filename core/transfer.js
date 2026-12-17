// Document-local IDs, caches and animation tracks cannot be pasted verbatim.
// Carry an immutable source record whenever the storage format matches so
// unrecognized layer tags, effects and compressed native channels survive.
import { versionedLayer } from './psd-version.js'
import { check } from './surface.js'
import { patternSampleBudget } from './pattern-native.js'
import { scanPSD, replaceGlobalBlocks } from './preserve.js'
import { putAsset, assetById, linkedRecords } from './linked-data.js'
import { uniqueId } from './smart.js'
import { view } from './resources.js'
import { tagData } from './descriptor-bytes.js'
import { concatBytes as join } from './channel-bytes.js'
import { refreshLocks } from './layer-options.js'
import { translateStack } from './geometry.js'
import { nativeData, maskView, normalizedOutput } from './precision.js'
import { readFrame, writeFrame } from './smart-filter.js'

const scans = new WeakMap()
function scan(bytes) {
  if (!scans.has(bytes)) scans.set(bytes, scanPSD(bytes))
  return scans.get(bytes)
}
function walk(layers, f) {
  for (const l of layers) {
    f(l)
    if (l.children) walk(l.children, f)
  }
}
export function patternTable(doc) {
  return doc.depth === 32 ? 'Pat3' : doc.depth === 16 ? 'Pat2' : 'Patt'
}
export function patternSources(bytes) {
  const records = new Map()
  if (!bytes) return records
  for (const b of scan(bytes).globalBlocks) {
    if (!['Patt', 'Pat2', 'Pat3'].includes(b.key)) continue
    const v = view(bytes)
    for (let i = b.data; i + 20 < b.end; ) {
      const end = i + 4 + Math.ceil(v.getUint32(i) / 4) * 4
      const s = i + 20 + v.getUint32(i + 16) * 2
      check(end <= b.end && s < end && s + 1 + bytes[s] <= end, '嵌入图案记录无效')
      const id = String.fromCharCode(...bytes.subarray(s + 1, s + 1 + bytes[s]))
      records.set(id, { key: b.key, data: bytes.subarray(i, end) })
      i = end
    }
  }
  return records
}
function collectPattern(v, out, depth = 0) {
  if (!v || typeof v !== 'object' || depth > 12 || ArrayBuffer.isView(v)) return
  if (v.type === 'pattern' && v.id) out.add(v.id)
  if (v.pattern?.id) out.add(v.pattern.id)
  for (const item of Object.values(v)) collectPattern(item, out, depth + 1)
}
function copyPatterns(src, d, ids) {
  if (!ids.size) return
  let bytes = (d.patterns || []).reduce((n, p) => n + (p.samples?.byteLength || 0), 0)
  let pixels = (d.patterns || []).reduce((n, p) => n + p.bounds.w * p.bounds.h, 0)
  let records
  for (const id of ids) {
    const p = src.patterns?.find((p) => p.id === id)
    if (!p) continue
    const old = d.patterns?.find((p) => p.id === id)
    if (old) {
      check(
        old === p ||
          (old.bounds.w === p.bounds.w &&
            old.bounds.h === p.bounds.h &&
            old.samples?.constructor === p.samples?.constructor &&
            (old.samples || old.data).every((v, i) => v === (p.samples || p.data)[i])),
        '此图案 ID 已有不同内容，请保留两份原稿并更换图案',
      )
      continue
    }
    const r = src.importedPatterns?.get(id) || (records ??= patternSources(src.original)).get(id)
    check(r, '找不到图案原始记录')
    bytes += p.samples?.byteLength || 0
    pixels += p.bounds.w * p.bounds.h
    check(
      bytes <= patternSampleBudget && pixels <= 32 * 1024 * 1024 && (d.patterns?.length || 0) < 4096,
      '目标文档的图案容量不足，请分批复制到新文档',
    )
    d.patterns = [...(d.patterns || []), p]
    d.importedPatterns = new Map(d.importedPatterns).set(id, { ...r, key: patternTable(d) })
  }
}
export function saveTransferredPatterns(d, bytes) {
  if (!d.importedPatterns?.size) return bytes
  const edits = new Map(),
    blocks = scan(bytes).globalBlocks
  for (const key of new Set([...d.importedPatterns.values()].map((p) => p.key))) {
    const before = blocks.filter((b) => b.key === key)
    check(before.length <= 1, '目标文档含多个同名图案表')
    const parts = before.map((b) => bytes.subarray(b.data, b.end))
    for (const r of d.importedPatterns.values()) if (r.key === key) parts.push(r.data)
    edits.set(key, tagData(key, join(parts), { global: true, large: before[0]?.large || false }))
  }
  return replaceGlobalBlocks(bytes, edits)
}

export function adaptCanvas(canvas, depth, scalar = false) {
  const raw = nativeData(canvas)
  if (!raw || raw.data.BYTES_PER_ELEMENT * 8 === depth) return canvas
  const { width: w, height: h } = canvas
  if (scalar) {
    if (depth <= 8)
      return maskView({
        width: w,
        height: h,
        data: Uint8ClampedArray.from(raw.data, (v) => (raw.data instanceof Float32Array ? v * 255 : v / 257)),
      })
    const p = normalizedOutput(w, h, depth)
    const factor = depth === 32 ? 1 / 65535 : 65535
    for (let i = 0; i < raw.data.length; i++)
      p.data[i] =
        depth === 32 ? raw.data[i] * factor : Math.max(0, Math.min(65535, Math.round(raw.data[i] * factor)))
    return maskView(p)
  }
  const b = { x: 0, y: 0, w, h }
  return writeFrame(readFrame({ canvas }, b), b, depth).canvas
}

function newLinks(d, layers) {
  const counts = new Map(),
    links = new Map(),
    used = new Set()
  walk(d.layers, (l) => used.add(l.linkGroup))
  walk(layers, (l) => {
    if (l.linkGroup) counts.set(l.linkGroup, (counts.get(l.linkGroup) || 0) + 1)
  })
  let next = 1
  for (const [k, n] of counts) {
    if (n < 2) continue
    while (used.has(next)) next++
    check(next < 65536, '图层链接数量超过上限')
    links.set(k, next++)
    d.linksChanged = true
  }
  return links
}
export function transferStack(src, d, layers, dx, dy, ops) {
  const { mark, make, assertText } = ops
  const same = src.compatibility === d.compatibility
  const compatible = src.depth === d.depth && src.mode === d.mode
  const links = newLinks(d, layers),
    placed = new Map(),
    patterns = new Set()
  let records
  function placement(p) {
    if (!placed.has(p.id)) {
      const file = assetById(src, p.id)
      if (same && assetById(d, p.id) === file) placed.set(p.id, p.id)
      else {
        check(file, '缺少智能对象资源，请连同原稿打开或使用合并拷贝')
        const id = uniqueId()
        let carriedAsset = file.carriedAsset
        if (!carriedAsset && src.original && (src.originalAssets?.includes(file) || file.cloneAsset)) {
          records ??= linkedRecords(src.original, scan(src.original))
          carriedAsset = records.byId.get(file.cloneAsset || file.id)
        }
        putAsset(d, { ...file, id, cloneAsset: carriedAsset?.id, carriedAsset })
        placed.set(p.id, id)
      }
    }
    return { ...p, id: placed.get(p.id), placed: uniqueId() }
  }
  function copy(l) {
    check(!l.artboard, '请在画板工具中复制整张画板，或选择画板内的图层')
    if (l.type === 'text') assertText(d, l)
    // Moving layers into a new, empty smart document may retain layer
    // references used by pre-existing editContents operations.
    const id = ops.keepLayerIds ? l.id : make(d, '图层', {}).id
    const a = {
      ...l,
      id,
      nativeId: false,
      source: null,
      divider: null,
      fields: [...l.fields],
      background: false,
      linkGroup: links.get(l.linkGroup) || 0,
    }
    if (!a.linkGroup) a.linkGroupEnabled = true
    const rec = l.source ?? l.cloneSource
    if (compatible && rec != null) {
      a.cloneSource = rec
      if (!same && !l.carried) {
        const record = scan(src.original).records[rec]
        check(record, '找不到源图层记录')
        a.carried = { bytes: src.original, record }
      }
      if (a.carried) {
        const before = a.carried
        a.carried = versionedLayer(before, src.depth, !!d.psb)
        // A PSB/PSD switch changes channel offsets. Resolve any additional
        // planes against the carried copy, including during resampling.
        if (a.extraLayerChannels?.length && a.carried !== before)
          a.extraLayerChannels = a.extraLayerChannels.map((c) =>
            c.samples ? c : a.carried.record.channels.find((v) => v.id === c.id) || c,
          )
      }
      mark(a, 'identity')
      if (l.background) mark(a, 'regularLayer', 'position')
    } else {
      check(!l.extraLayerChannels?.length, '图层附带额外通道，请在相同颜色模式和位深之间粘贴')
      check(!l.placedLayer?.filter?.protected, '滤镜含有未识别数据，请粘贴到同格式文档')
      delete a.carried
      delete a.cloneSource
      delete a.prePaint
      delete a.sampleMap
    }
    if (!same) {
      if (!ops.keepComps) {
        delete a.compStates
        delete a.comps
      }
      for (const k of ['frameStates', 'animationFrames', 'animationFrameFlags', 'timeline']) delete a[k]
      mark(a, 'compData', 'frameData', 'frameFlags', 'timelineData')
      for (const k of ['vectorFill', 'vectorStroke', 'effects']) collectPattern(l[k], patterns)
    }
    if (src.depth !== d.depth) {
      check(!a.filterPixels && !a.filterInput, '跨位深粘贴智能滤镜时请先使用相同位深的文档')
      if (a.canvas) a.canvas = adaptCanvas(a.canvas, d.depth)
      for (const k of ['mask', 'realMask'])
        if (a[k]?.canvas) a[k] = { ...a[k], canvas: adaptCanvas(a[k].canvas, d.depth, true) }
    }
    if (l.placedLayer) {
      a.placedLayer = placement(l.placedLayer)
      mark(a, 'smartId')
    }
    if (l.children) a.children = l.children.map(copy)
    return a
  }
  const stack = layers.map(copy)
  copyPatterns(src, d, patterns)
  translateStack(d, src, stack, dx, dy, mark, ops.placement)
  refreshLocks(stack)
  return stack
}
