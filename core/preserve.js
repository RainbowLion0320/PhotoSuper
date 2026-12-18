// PSD v1 and PSB v2 splice writer. Byte offsets are relative to the provided view (including
// Node Buffer slices). Record order is bottom to top, including section dividers.
// https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/
import { patchMetadata } from './layer-metadata.js'
import { patchSmartTags } from './smart-record.js'
import { mergeTypeBlock, patchTypeHeader } from './type-record.js'
import { permuteLayer, remapComposite } from './raw-transform.js'
import { patchBoard } from './artboard-record.js'
import { tagData } from './descriptor-bytes.js'
import { planeBytes } from './channel-bytes.js'
import {
  layerBytes,
  layerChannelData,
  restoreLayerChannel,
  unchangedPixels,
  patchSamples,
} from './pixel-preservation.js'
import { colorCount, mergeComposite } from './merged.js'
const fields = new Set([
  'name',
  'opened',
  'identity',
  'smartId',
  'smartSize',
  'smartStack',
  'smartTransform',
  'smartWarp',
  'smartFilter',
  'smartExternal',
  'smartConvert',
  'compData',
  'frameData',
  'timelineData',
  'frameFlags',
  'smartComp',
  'opacity',
  'fillOpacity',
  'clipping',
  'artboardBounds',
  'boardData',
  'boardGuides',
  'regularLayer',
  'label',
  'protection',
  'lockAlpha',
  'knko',
  'tsly',
  'clbl',
  'infx',
  'lmgm',
  'vmgm',
  'fxrp',
  'brst',
  'blendingRanges',
  'hidden',
  'blendMode',
  'position',
  'pixels',
  'mask',
  'removeUserMask',
  'text',
  'textPosition',
  'textIndex',
  'vectorFill',
  'vectorMask',
  'vectorStroke',
  'vectorAlignment',
  'vectorOrigin',
  'adjustment',
  'effects',
])
const utf16 = new TextDecoder('utf-16be', { ignoreBOM: true })
const round = (n, alignment) => Math.ceil(n / alignment) * alignment
const dataView = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
const copy = (bytes) => new Uint8Array(bytes) // Buffer.slice() would alias the input
const span = (bytes, block) => bytes.subarray(block.start, block.end)
const isGroup = (type) => type === 1 || type === 2
const fourCC = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3])

function check(condition, message) {
  if (!condition) throw new Error('PSD 结构保护 · ' + message)
}
function join(parts) {
  const size = sizeOf(parts)
  check(size <= 0x7fffffff, '文件过大，请保留原件')
  const bytes = new Uint8Array(size)
  let i = 0
  for (const part of parts) {
    bytes.set(part, i)
    i += part.length
  }
  return bytes
}
function u16(n) {
  return Uint8Array.of(n >>> 8, n)
}
function u32(n) {
  return Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n)
}
function sectionLength(n, large) {
  check(Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff, '区段长度溢出')
  return large ? Uint8Array.of(0, 0, 0, 0, n >>> 24, n >>> 16, n >>> 8, n) : u32(n)
}
function lengthAt(v, pos, end, large = false) {
  const size = large ? 8 : 4
  check(pos + size <= end, '区段长度缺失')
  if (large) check(v.getUint32(pos) === 0, 'PSB 区段长度超过本机可处理范围')
  return v.getUint32(pos + size - 4)
}
const largeKeys = new Set([
  'LMsk',
  'Lr16',
  'Lr32',
  'Layr',
  'Mt16',
  'Mt32',
  'Mtrn',
  'Alph',
  'FMsk',
  'lnk2',
  'FEid',
  'FXid',
  'PxSD',
  'cinf',
])
const optionalLargeKeys = new Set(['lnk3', 'lnkE', 'pths', 'extd', 'extn', 'FELS', 'artd'])
function sizeOf(parts) {
  return parts.reduce((s, p) => s + p.byteLength, 0)
}

// Advance strictly by declared lengths. A marker appearing inside a descriptor,
// pixel channel or embedded file must never be treated as a block delimiter.
export function taggedBlocks(b, v, pos, end, psb = false) {
  const blocks = []
  while (pos < end) {
    while (pos < end && b[pos] === 0) pos++
    if (pos === end) break
    const sig = fourCC(b, pos)
    check(pos + 12 <= end && (sig === '8BIM' || sig === '8B64'), '附加数据块边界异常')
    const key = fourCC(b, pos + 4)
    const optional =
      psb &&
      optionalLargeKeys.has(key) &&
      pos + 16 <= end &&
      v.getUint32(pos + 8) === 0 &&
      !['8BIM', '8B64'].includes(fourCC(b, pos + 12))
    const large = sig === '8B64' || (psb && largeKeys.has(key)) || optional
    const data = pos + (large ? 16 : 12)
    const length = lengthAt(v, pos + 8, end, large)
    check(data + length <= end, key + ' 超出所属区段')
    check(blocks.length < 65536, '附加数据块数量过多')
    blocks.push({ start: pos, key, data, length, large, end: data + length })
    pos = data + length
  }
  return blocks
}

function layerRecord(b, v, start, limit, psb, streamed = false) {
  check(start + 18 <= limit, '图层记录不完整')
  const count = v.getUint16(start + 16)
  const stride = psb ? 10 : 6
  const blend = start + 18 + count * stride
  check(count <= 56 && blend + 16 <= limit && fourCC(b, blend) === '8BIM', '图层通道或签名异常')
  const channels = []
  for (let i = start + 18; i < blend; i += stride) {
    const length = streamed && psb ? Number(v.getBigUint64(i + 2)) : lengthAt(v, i + 2, blend, psb)
    check(Number.isSafeInteger(length), '通道长度超出可定位范围')
    channels.push({ id: v.getInt16(i), length })
  }
  const mask = blend + 16
  const end = mask + v.getUint32(blend + 12)
  check(end <= limit && mask + 4 <= end, '图层附加数据越界')
  const ranges = mask + 4 + v.getUint32(mask)
  check(ranges + 4 <= end, '图层蒙版越界')
  const pascal = ranges + 4 + v.getUint32(ranges)
  check(pascal < end && pascal + 1 + b[pascal] <= end, '图层名称越界')
  const nameEnd = pascal + 1 + b[pascal]
  let name = String.fromCharCode(...b.subarray(pascal + 1, nameEnd))
  // A few writers omit the nominal four-byte Pascal padding.
  const unpadded = nameEnd === end || ['8BIM', '8B64'].includes(fourCC(b, nameEnd))
  const tags = unpadded ? nameEnd : pascal + round(nameEnd - pascal, 4)
  check(tags <= end, '图层名称填充越界')
  const blocks = taggedBlocks(b, v, tags, end, psb)
  let id = null
  let divider = 0
  let blendMode = fourCC(b, blend + 4)
  for (const { key, data, length } of blocks) {
    if (key === 'luni' && length >= 4) {
      const n = v.getUint32(data)
      check(n <= 65535 && n * 2 <= length - 4, 'Unicode 图层名称越界')
      name = utf16.decode(b.subarray(data + 4, data + 4 + n * 2)).replace(/\0$/, '')
    } else if (key === 'lyid' && length >= 4) {
      id = v.getUint32(data)
    } else if ((key === 'lsct' || key === 'lsdk') && length >= 4) {
      divider = v.getUint32(data)
      if (length >= 12 && isGroup(divider)) blendMode = fourCC(b, data + 8)
    }
  }
  return {
    name,
    id,
    psb,
    keys: blocks.map((t) => t.key),
    divider,
    blendMode,
    opacity: b[blend + 8],
    clipping: !!b[blend + 9],
    flags: b[blend + 10],
    hidden: !!(b[blend + 10] & 2),
    top: v.getInt32(start),
    left: v.getInt32(start + 4),
    bottom: v.getInt32(start + 8),
    right: v.getInt32(start + 12),
    start,
    blend,
    mask,
    ranges,
    pascal,
    tags,
    end,
    blocks,
    channels,
  }
}

// For a random-access file the header fits in a view while its channel
// offsets and sizes may be beyond the end of an addressable Uint8Array.
export function streamedLayerHeader(bytes, psb) {
  return layerRecord(bytes, dataView(bytes), 0, bytes.length, psb, true)
}
export function channelSize(bytes, r, id) {
  if (id === -2 || id === -3) {
    const v = dataView(bytes),
      offset = r.mask + (id === -2 ? 4 : 24)
    check(offset + 16 <= r.ranges, '蒙版通道缺少边界')
    return [v.getInt32(offset + 12) - v.getInt32(offset + 4), v.getInt32(offset + 8) - v.getInt32(offset)]
  }
  return [r.right - r.left, r.bottom - r.top]
}
export const requiredWideBlock = (key) => largeKeys.has(key)
export function wideBlock(key) {
  return largeKeys.has(key) || optionalLargeKeys.has(key)
}
export function scanLayerStream(b, v, recordStart, recordEnd, psb) {
  const records = []
  let count = 0
  if (recordEnd > recordStart) {
    check(recordStart + 2 <= recordEnd, '缺少图层数量')
    count = v.getInt16(recordStart)
    let pos = recordStart + 2
    for (let i = 0; i < Math.abs(count); i++) {
      const layer = layerRecord(b, v, pos, recordEnd, psb)
      pos = layer.end
      records.push(layer)
    }
    for (const layer of records) {
      layer.dataStart = pos
      for (const channel of layer.channels) {
        channel.start = pos
        pos += channel.length
        check(pos <= recordEnd, '通道像素数据越界')
        channel.end = pos
      }
      layer.dataEnd = pos
    }
    check(recordEnd - pos <= 3, '图层尾部存在未知数据')
  }
  return { count, records }
}

/** Scan layer records, including those stored in Layr/Lr16/Lr32 blocks,
 * without decoding any color or pixel channel. */
export function scanPSD(b) {
  if (b instanceof ArrayBuffer) b = new Uint8Array(b)
  check(b instanceof Uint8Array && b.length >= 26 && fourCC(b, 0) === '8BPS', '无法识别 PSD 文件头')
  const v = dataView(b)
  const version = v.getUint16(4)
  check(version === 1 || version === 2, '无法识别 PSD / PSB 版本')
  const psb = version === 2
  const sectionBytes = psb ? 8 : 4
  const channels = v.getUint16(12)
  const height = v.getUint32(14),
    width = v.getUint32(18)
  const depth = v.getUint16(22),
    mode = v.getUint16(24)
  function endOf(pos, limit, large = false) {
    const end = pos + (large ? 8 : 4) + lengthAt(v, pos, limit, large)
    check(end <= limit, '文件截断或区段越界')
    return end
  }
  const resources = endOf(26, b.length)
  const layerMask = endOf(resources, b.length)
  const composite = endOf(layerMask, b.length, psb)
  check(composite + 2 <= b.length, '缺少合成图数据')
  const info = layerMask + sectionBytes
  const infoEnd = info === composite ? info : endOf(info, composite, psb)
  const global = infoEnd === composite ? infoEnd : infoEnd + ((infoEnd - info) % 2)
  const paddingOnly =
    global < composite && composite - global < 4 && b.subarray(global, composite).every((c) => c === 0)
  const globalTags = paddingOnly ? composite : global < composite ? endOf(global, composite) : global
  const globalBlocks = taggedBlocks(b, v, globalTags, composite, psb)
  const globalKeys = globalBlocks.map((block) => block.key)
  const streams = globalBlocks.filter((t) => ['Layr', 'Lr16', 'Lr32'].includes(t.key) && t.length >= 2)
  const active =
    streams.find((t) => t.key === (depth === 32 ? 'Lr32' : depth === 16 ? 'Lr16' : 'Layr')) || streams[0]
  const primary = infoEnd > info + sectionBytes && lengthAt(v, info, infoEnd, psb) > 0
  const ambiguous =
    streams.length > 1 ||
    !!(primary && active && info + sectionBytes + 2 <= infoEnd && v.getInt16(info + sectionBytes))
  const recordStart = active?.data ?? info + sectionBytes
  const recordEnd = active?.end ?? infoEnd
  const { count, records } = scanLayerStream(b, v, recordStart, recordEnd, psb)
  return {
    width,
    height,
    channels,
    depth,
    mode,
    psb,
    version,
    sectionBytes,
    active,
    ambiguous,
    recordStart,
    recordEnd,
    globalTags,
    negativeCount: count < 0,
    hasMergedAlpha:
      count < 0 ||
      (globalKeys.some((k) => ['Mtrn', 'Mt16', 'Mt32'].includes(k)) && channels > colorCount(mode)),
    records,
    resources,
    layerMask,
    info,
    infoEnd,
    global,
    globalKeys,
    globalBlocks,
    composite,
  }
}

// On visual saves set the real-merged-data flag. On structural saves also
// remap resource tables that reference layer indexes and selected layer IDs.
function updatedResources(bytes, doc, plan, result, structural) {
  const v = dataView(bytes)
  const ids = new Set(result.map((r) => r.id))
  const newIndex = new Map(plan.map((p, i) => [p.source, i]))
  const parts = []
  for (let pos = doc.resources + 4; pos < doc.layerMask; ) {
    check(pos + 7 <= doc.layerMask, '图像资源头不完整')
    const id = v.getUint16(pos + 4)
    const size = pos + 6 + round(bytes[pos + 6] + 1, 2)
    check(size + 4 <= doc.layerMask, '图像资源名称越界')
    const length = v.getUint32(size)
    const data = size + 4
    const end = data + round(length, 2)
    check(end <= doc.layerMask, '图像资源越界')
    let edited
    const standard = fourCC(bytes, pos) === '8BIM'
    if (standard && id === 1057 && length >= 5 && v.getUint32(data) === 1 && bytes[data + 4] === 0) {
      // Preserve resource name, writer/version strings and original padding.
      parts.push(bytes.subarray(pos, data + 4), Uint8Array.of(1), bytes.subarray(data + 5, end))
      pos = end
      continue
    }
    if (structural && standard) {
      if (id === 1026 || id === 1072) {
        const stride = id === 1026 ? 2 : 1
        const implicitBackground = doc.records.length === 0 && length === stride
        check(length === stride * doc.records.length || implicitBackground, '原图层链接表与图层数量不一致')
        edited = new Uint8Array(plan.length * stride)
        for (let i = 0; i < plan.length; i++) {
          const source = implicitBackground && i === 0 ? 0 : plan[i].source
          if (source !== null) {
            const offset = data + source * stride
            edited.set(bytes.subarray(offset, offset + stride), i * stride)
          } else if (id === 1072) edited[i] = 1
        }
      } else if (id === 1024 && length === 2) {
        edited = u16(newIndex.get(v.getUint16(data)) ?? result.length - 1)
      } else if (id === 1069) {
        check(length >= 2 && length === 2 + v.getUint16(data) * 4, '图层选择表异常')
        const selected = []
        for (let i = data + 2; i < data + length; i += 4) {
          const selectedId = v.getUint32(i)
          if (ids.has(selectedId)) selected.push(u32(selectedId))
        }
        edited = join([u16(selected.length), ...selected])
      }
    }
    if (edited) {
      parts.push(bytes.subarray(pos, size), u32(edited.length), edited)
      if (edited.length % 2) parts.push(Uint8Array.of(0))
    } else parts.push(bytes.subarray(pos, end))
    pos = end
  }
  return [u32(sizeOf(parts)), ...parts]
}

// Only explicitly named tagged blocks may be replaced. Retain their neighbours,
// including unrecognised blocks and inter-block padding in their original order.
function rewriteTags(original, old, fresh, next, changes, entry) {
  const replacements = new Map()
  function replace(key) {
    const src = next.blocks.filter((t) => t.key === key)
    check(src.length === 1 && old.blocks.filter((t) => t.key === key).length <= 1, key + ' 缺失或重复')
    const block = src[0]
    replacements.set(key, span(fresh, block))
  }
  function replaceFamily(keys) {
    for (const key of keys) {
      if (next.keys.includes(key)) replace(key)
      else if (old.keys.includes(key)) {
        check(old.keys.filter((t) => t === key).length === 1, key + ' 重复')
        replacements.set(key, new Uint8Array())
      }
    }
  }
  patchBoard(original, old, fresh, next, changes, entry, replacements)
  // Preserve reserved bits and trailing fields in existing lock/color/boolean blocks.
  function scalarTag(key, size, mask) {
    const prior = old.blocks.filter((t) => t.key === key)
    if (!prior.length) return replace(key)
    const updated = next.blocks.find((t) => t.key === key)
    check(prior.length === 1 && prior[0].length >= size && updated?.length >= size, key + ' 数据无效或重复')
    const tag = prior[0],
      block = copy(span(original, tag))
    const offset = tag.data - tag.start
    if (size === 4) {
      const prev = dataView(block).getUint32(offset),
        value = dataView(fresh).getUint32(updated.data)
      dataView(block).setUint32(offset, (prev & ~mask) | (value & mask))
    } else block.set(fresh.subarray(updated.data, updated.data + size), offset)
    replacements.set(key, block)
  }
  if (changes.has('fxrp')) scalarTag('fxrp', 16)
  if (changes.has('label')) scalarTag('lclr', 2)
  if (changes.has('protection')) scalarTag('lspf', 4, 0x8000000f)
  for (const k of ['knko', 'tsly', 'clbl', 'infx', 'lmgm', 'vmgm']) if (changes.has(k)) scalarTag(k, 1)
  if (changes.has('brst')) replaceFamily(['brst'])
  if (
    changes.has('identity') ||
    (((changes.has('timelineData') && entry.timeline) ||
      (changes.has('compData') && entry.compRows) ||
      (changes.has('frameData') && entry.frameRows)) &&
      !old.id)
  )
    replace('lyid')
  patchMetadata(original, old, fresh, next, changes, entry, replacements)
  if ([...changes].some((k) => k.startsWith('smart')))
    patchSmartTags(original, old, fresh, next, changes, entry.placedLayer, replacements)
  if (changes.has('vectorMask')) replaceFamily(['vmsk', 'vsms'])
  if (changes.has('vectorOrigin')) replaceFamily(['vogk'])
  if (changes.has('vectorFill')) replaceFamily(['vscg', 'SoCo', 'GdFl', 'PtFl'])
  if (changes.has('vectorStroke')) replaceFamily(['vstk'])
  if (changes.has('vectorAlignment')) replaceFamily(['sn2P'])
  if (changes.has('effects')) replaceFamily(['lrFX', 'lfx2', 'lmfx', 'lfxs'])
  if (changes.has('name')) replace('luni')
  if (changes.has('fillOpacity')) replace('iOpa')
  if (changes.has('adjustment')) {
    const keys = [
      'brit',
      'levl',
      'curv',
      'expA',
      'vibA',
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
    ]
    const active = keys.filter((k) => next.keys.includes(k))
    if (active.length === 1 && active[0] === 'hue2' && old.keys.includes('hue ')) {
      // Some producers use the older spelling for the version-2 record.
      // Retain that spelling and all bytes outside the edited body.
      const prev = old.blocks.filter((t) => t.key === 'hue '),
        after = next.blocks.filter((t) => t.key === 'hue2')
      check(!old.keys.includes('hue2') && prev.length === 1 && after.length === 1, '色相调整块重复')
      const from = prev[0],
        to = after[0]
      check(
        from.length === to.length && from.length >= 100 && dataView(original).getUint16(from.data) === 2,
        '旧版色相记录不支持原位写入',
      )
      const block = copy(span(original, from))
      block.set(fresh.subarray(to.data, to.data + to.length), from.data - from.start)
      replacements.set('hue ', block)
    } else {
      check(active.length === 1 && old.keys.includes(active[0]), '调整类型不一致，无法原位替换')
      replace(active[0])
    }
    if (active[0] === 'brit' || next.keys.includes('CgEd')) replaceFamily(['CgEd'])
  }
  if (changes.has('text')) {
    check(old.keys.includes('TySh') && !old.keys.includes('tySh'), '仅支持修改现有 TySh 文字图层')
    const prior = old.blocks.find((t) => t.key === 'TySh')
    const tag = next.blocks.find((t) => t.key === 'TySh')
    check(tag && old.blocks.filter((t) => t.key === 'TySh').length === 1, '缺少文字数据或文字记录重复')
    replacements.set('TySh', mergeTypeBlock(original, prior, fresh, tag, entry.sourceUnits, entry.needsTypeStory))
  } else if (changes.has('textPosition') || changes.has('textIndex')) {
    const prior = old.blocks.find((t) => t.key === 'TySh')
    check(prior, '不能修改旧版文字记录')
    replacements.set(
      'TySh',
      patchTypeHeader(
        original,
        prior,
        changes.has('textPosition') ? entry.transform : null,
        changes.has('textIndex') ? entry.textIndex : null,
      ),
    )
  }
  if ((changes.has('blendMode') || changes.has('opened')) && isGroup(old.divider)) {
    const folder = old.blocks.find((t) => t.key === 'lsct' || t.key === 'lsdk')
    const nextFolder = next.blocks.find((t) => t.key === 'lsct' || t.key === 'lsdk')
    check(folder?.length >= 4 && isGroup(next.divider), '无法定位图层组展开状态')
    const block = copy(span(original, folder))
    if (changes.has('opened')) dataView(block).setUint32(folder.data - folder.start, next.divider)
    if (changes.has('blendMode')) {
      check(folder.length >= 12 && nextFolder?.length >= 12, '无法定位图层组混合模式')
      block.set(fresh.subarray(nextFolder.data + 8, nextFolder.data + 12), folder.data + 8 - folder.start)
    }
    replacements.set(folder.key, block)
  }
  const parts = []
  let pos = old.tags
  for (const block of old.blocks) {
    if (!replacements.has(block.key)) continue
    parts.push(original.subarray(pos, block.start), replacements.get(block.key))
    replacements.delete(block.key)
    pos = block.end
  }
  parts.push(original.subarray(pos, old.end), ...replacements.values())
  return parts
}

function updateLayer(original, old, fresh, next, changes, mode, depth, entry) {
  const edit = entry.edit
  const pixels = changes.has('pixels') || changes.has('text')
  const mask = changes.has('mask')
  const moved = changes.has('position')
  if (moved && !pixels) {
    check(
      old.right - old.left === next.right - next.left && old.bottom - old.top === next.bottom - next.top,
      '移动时图层尺寸发生变化，请使用像素编辑',
    )
  }
  if (pixels) {
    check(
      old.channels.every(
        (c) =>
          c.id >= -3 && (c.id < colorCount(mode) || entry.extraLayerChannels?.some((v) => v.id === c.id)),
      ),
      '图层包含未支持的额外通道',
    )
    check(
      !old.keys.includes('TySh') || changes.has('text') || changes.has('textPosition'),
      '文字图层需要同步更新文字描述',
    )
  }
  if (mask) {
    check(
      !old.channels.some((c) => c.id === -3) ||
        next.channels.some((c) => c.id === -3) ||
        changes.has('vectorMask') ||
        changes.has('removeUserMask'),
      '原有双重蒙版缺失，无法安全写入',
    )
  }
  const bounds =
    moved || pixels
      ? fresh.subarray(next.start, next.start + 16)
      : original.subarray(old.start, old.start + 16)
  const channelBytes = []
  const channelHeaders = []
  const patch = edit?.before && pixels ? unchangedPixels(edit.before, edit.after, edit.dx, edit.dy) : null
  function addChannel(bytes, c) {
    if (pixels && bytes === fresh && entry.device?.[c.id]) {
      const width = next.right - next.left,
        height = next.bottom - next.top
      const values = entry.device[c.id]
      check(
        values.length === width * height && values.BYTES_PER_ELEMENT * 8 === depth,
        '分量像素与图层尺寸或位深不一致',
      )
      const raw = planeBytes(values, depth, width, height)
      const prior = old.channels.find((v) => v.id === c.id)
      let data
      if (prior?.length > 2 && old.right - old.left === width && old.bottom - old.top === height) {
        const prev = layerBytes(original, prior, width, height, depth, old.psb)
        let i = 0
        while (i < raw.length && prev[i] === raw[i]) i++
        if (i === raw.length) data = span(original, prior)
      }
      data ??= layerChannelData(raw, width, height, depth, old.psb)
      channelHeaders.push(u16(c.id), sectionLength(data.length, old.psb))
      channelBytes.push(data)
      return
    }
    const preserved =
      patch && bytes === fresh && c.id >= -1
        ? restoreLayerChannel(original, old, c, fresh, depth, patch)
        : null
    const permuted =
      entry.sampleMap && bytes === fresh && pixels && c.id >= -1
        ? permuteLayer(original, old, c.id, depth, entry.sampleMap)
        : null
    const data = permuted || preserved || span(bytes, c)
    channelHeaders.push(u16(c.id), sectionLength(data.length, old.psb))
    channelBytes.push(data)
  }
  if (changes.has('regularLayer') && !pixels && !old.channels.some((c) => c.id === -1)) {
    const alpha = next.channels.find((c) => c.id === -1)
    check(alpha, '无法为普通图层写入透明度通道')
    addChannel(fresh, alpha)
  }
  if (pixels || mask) {
    // Color and mask channels have separate rectangles, compression and payloads.
    for (const c of (pixels ? next : old).channels) if (c.id >= -1) addChannel(pixels ? fresh : original, c)
    if (pixels)
      for (const c of entry.extraLayerChannels || []) {
        const w = next.right - next.left,
          h = next.bottom - next.top
        if (c.samples) {
          check(c.samples.length === w * h, '额外图层通道坐标与变换尺寸不一致')
          const payload = layerChannelData(planeBytes(c.samples, depth, w, h), w, h, depth, old.psb)
          channelHeaders.push(u16(c.id), sectionLength(payload.length, old.psb))
          channelBytes.push(payload)
        } else {
          check(
            (w === old.right - old.left && h === old.bottom - old.top) || c.length <= 2,
            '无法改变未识别的图层色版面积',
          )
          addChannel(original, c)
        }
      }
    for (const c of (mask ? next : old).channels)
      if (c.id < -1) {
        const prior = mask && old.channels.find((p) => p.id === entry.savedMasks?.[-2 - c.id])
        if (prior) addChannel(original, { ...prior, id: c.id })
        else addChannel(mask ? fresh : original, c)
      }
  } else {
    for (const c of old.channels) addChannel(original, c)
  }
  const blend = copy(original.subarray(old.blend, old.blend + 12))
  if (changes.has('lockAlpha')) blend[10] = (blend[10] & ~1) | (next.flags & 1)
  if (changes.has('hidden')) blend[10] = (blend[10] & ~2) | (next.flags & 2)
  if (changes.has('opacity')) blend[8] = next.opacity
  if (changes.has('clipping')) blend[9] = Number(next.clipping)
  if (changes.has('blendMode')) blend.set(fresh.subarray(next.blend + 4, next.blend + 8), 4)
  const extra = [
    mask ? fresh.subarray(next.mask, next.ranges) : original.subarray(old.mask, old.ranges),
    changes.has('blendingRanges')
      ? fresh.subarray(next.ranges, next.pascal)
      : original.subarray(old.ranges, old.pascal),
    changes.has('name') ? fresh.subarray(next.pascal, next.tags) : original.subarray(old.pascal, old.tags),
    ...rewriteTags(original, old, fresh, next, changes, entry),
  ]
  return {
    record: join([bounds, u16(channelBytes.length), ...channelHeaders, blend, u32(sizeOf(extra)), ...extra]),
    data: channelBytes,
  }
}

/**
 * Combine untouched bytes from the original with the explicitly edited fields
 * from a fresh encoding. plan[i] describes fresh raw record i, not UI layer i.
 * source=null adds a layer. Omitting an original record explicitly removes it.
 */
export function preservePSD(original, fresh, plan, options = {}) {
  if (original instanceof ArrayBuffer) original = new Uint8Array(original)
  if (fresh instanceof ArrayBuffer) fresh = new Uint8Array(fresh)
  const doc = scanPSD(original),
    rendered = scanPSD(fresh)
  check(
    [1, 3, 4, 8, 9].includes(doc.mode) &&
      doc.mode === rendered.mode &&
      [8, 16, 32].includes(doc.depth) &&
      doc.depth === rendered.depth &&
      doc.psb === rendered.psb,
    '原件和写入副本的 PSD / PSB 格式、颜色模式或 RGB 位深不一致',
  )
  check(
    options.geometry || (doc.width === rendered.width && doc.height === rendered.height),
    '画布尺寸不一致',
  )
  check(!doc.ambiguous && !rendered.ambiguous, '存在相互冲突的图层数据，已阻止重写')
  check(
    Array.isArray(plan) && plan.length === rendered.records.length && plan.length > 0 && plan.length < 32768,
    '保存计划与输出图层数量不一致',
  )

  const structural = plan.length !== doc.records.length || plan.some((p, i) => p.source !== i)
  const oldIds = new Set(doc.records.map((r) => r.id))
  const used = new Set()
  const records = [],
    data = [],
    result = []
  let visual = structural || !!options.geometry || !!options.forceComposite
  let textChanged = false
  const hasText = (r) => r.keys.includes('TySh') || r.keys.includes('tySh')
  let nesting = 0
  for (let i = 0; i < plan.length; i++) {
    const { source, fields: edits } = plan[i]
    const next = rendered.records[i]
    check(Array.isArray(edits) && edits.every((f) => fields.has(f)), '出现未支持的图层修改')
    if (next.divider === 3) nesting++
    if (isGroup(next.divider)) check(--nesting >= 0, '图层组结构不匹配')
    if (source === null) {
      if (next.id !== null) {
        check(!oldIds.has(next.id), '新增图层 ID 重复')
        oldIds.add(next.id)
      }
      const copied = plan[i].cloneSource
      if (copied != null) {
        const carried = plan[i].carried
        const old = carried ? carried.record : doc.records[copied]
        check(
          old &&
            (old.divider === next.divider || (isGroup(old.divider) && isGroup(next.divider))) &&
            edits.includes('identity') &&
            next.id != null,
          '无法复制原图层数据',
        )
        const layer = updateLayer(
          carried?.bytes || original,
          old,
          fresh,
          next,
          new Set(edits),
          doc.mode,
          doc.depth,
          plan[i],
        )
        records.push(layer.record)
        data.push(...layer.data)
      } else if (plan[i].device) {
        const layer = updateLayer(fresh, next, fresh, next, new Set(['pixels']), doc.mode, doc.depth, plan[i])
        records.push(layer.record)
        data.push(...layer.data)
      } else {
        records.push(span(fresh, next))
        data.push(fresh.subarray(next.dataStart, next.dataEnd))
      }
      result.push(next)
      if (hasText(next) || (copied != null && hasText(plan[i].carried?.record || doc.records[copied])))
        textChanged = true
      continue
    }
    check(Number.isInteger(source) && doc.records[source] && !used.has(source), '原图层索引重复或越界')
    used.add(source)
    // A new document can itself be the template. Replace only the matching
    // placeholders in that case. All other records are already complete.
    const carried = plan[i].carried
    if (carried) {
      check(original === fresh && edits.includes('identity') && next.id != null, '外部图层占位记录不匹配')
      const previous = carried.record
      check(
        previous.divider === next.divider || (isGroup(previous.divider) && isGroup(next.divider)),
        '外部图层组结构不匹配',
      )
      const layer = updateLayer(
        carried.bytes,
        previous,
        fresh,
        next,
        new Set(edits),
        doc.mode,
        doc.depth,
        plan[i],
      )
      records.push(layer.record)
      data.push(...layer.data)
      result.push(next)
      continue
    }
    const old = doc.records[source]
    check(
      old.divider === next.divider || (isGroup(old.divider) && isGroup(next.divider)),
      '图层和组标记不匹配',
    )
    result.push(old)
    if (edits.length === 0) {
      records.push(span(original, old))
      data.push(original.subarray(old.dataStart, old.dataEnd))
    } else {
      const layer = updateLayer(original, old, fresh, next, new Set(edits), doc.mode, doc.depth, plan[i])
      records.push(layer.record)
      data.push(...layer.data)
      if (
        edits.some(
          (e) =>
            ![
              'name',
              'opened',
              'label',
              'protection',
              'lockAlpha',
              'compData',
              'frameData',
              'frameFlags',
              'timelineData',
              'boardGuides',
              'smartExternal',
              'smartFilter', // separate masks request forceComposite, other changes also carry 'pixels'
            ].includes(e),
        )
      )
        visual = true
      if (edits.includes('text')) textChanged = true
    }
  }
  check(nesting === 0, '图层组缺少结束标记')
  if (doc.globalKeys.includes('Txt2') && options.textData === undefined) {
    check(
      !textChanged && !doc.records.some((r, i) => !used.has(i) && hasText(r)),
      '原文件含全局文字数据 Txt2，已阻止增删或改写文字以保护文本路径和排版',
    )
  }
  if (!visual && plan.every((p) => p.fields.length === 0)) return copy(original)
  const compositePatch =
    !options.geometry && visual && options.before
      ? unchangedPixels(options.before, options.after, 0, 0, true)
      : null
  const composite = options.geometry
    ? remapComposite(original, doc, fresh, rendered, options.geometry)
    : visual
      ? mergeComposite(
          original,
          doc,
          fresh,
          rendered,
          compositePatch ? (a, b) => patchSamples(a, b, compositePatch, doc.depth) : null,
        )
      : {
          alpha: doc.hasMergedAlpha,
          channels: doc.channels,
          parts: [original.subarray(doc.composite)],
        }
  const negative = visual ? composite.alpha : doc.negativeCount
  const content = [u16(negative ? -plan.length : plan.length), ...records, ...data]
  const size = sizeOf(content),
    aligned = round(size, 4)
  const resources = visual
    ? updatedResources(original, doc, plan, result, structural)
    : [original.subarray(doc.resources, doc.layerMask)]
  const length = (n) => sectionLength(n, doc.psb)
  const secondary = doc.active || (!doc.records.length && rendered.active)
  const head = secondary ? [length(0)] : [length(aligned), ...content, new Uint8Array(aligned - size)]
  const global =
    doc.globalTags - doc.global >= 4
      ? [original.subarray(doc.global, doc.globalTags)]
      : secondary || options.textData
        ? [u32(0)]
        : [original.subarray(doc.global, doc.composite)]
  const marker = doc.depth === 32 ? 'Mt32' : doc.depth === 16 ? 'Mt16' : 'Mtrn'
  const globalParts = []
  function addStream(block, bytes) {
    const wide = block.data - block.start === 16
    const header = bytes.subarray(block.start, block.start + 8)
    globalParts.push(header, sectionLength(size, wide), ...content, new Uint8Array(aligned - size))
  }
  if (secondary && visual && composite.alpha && !doc.globalKeys.includes(marker)) {
    const m = rendered.globalBlocks.find((t) => t.key === marker)
    if (m) globalParts.push(span(fresh, m))
  }
  if (secondary && !doc.active) addStream(secondary, fresh)
  if (options.textData && !doc.globalKeys.includes('Txt2'))
    globalParts.push(tagData('Txt2', options.textData, { global: true }))
  for (let i = 0; i < doc.globalBlocks.length; i++) {
    const block = doc.globalBlocks[i]
    const stop = doc.globalBlocks[i + 1]?.start ?? doc.composite
    if (block.key === 'Txt2' && options.textData !== undefined) {
      if (options.textData) globalParts.push(tagData('Txt2', options.textData, { global: true }))
      continue
    }
    if (block === doc.active) {
      addStream(block, original)
      continue
    }
    if (block.key === marker && visual && !composite.alpha) continue
    globalParts.push(original.subarray(block.start, stop))
  }
  const layerSection = [...head, ...global, ...globalParts]
  const output = join([
    original.subarray(0, 12),
    u16(composite.channels),
    fresh.subarray(14, 22),
    original.subarray(22, doc.resources),
    ...resources,
    length(sizeOf(layerSection)),
    ...layerSection,
    ...composite.parts,
  ])
  const checked = scanPSD(output)
  check(
    checked.width === rendered.width &&
      checked.height === rendered.height &&
      checked.records.length === plan.length &&
      checked.hasMergedAlpha === composite.alpha,
    '无法验证写入后的图层记录',
  )
  return output
}

// Replace a specific document-level tag (header and padding included).
// Some flattened files omit both the empty layer-info and global-mask lengths.
export function replaceGlobalBlocks(bytes, edits) {
  if (!edits.size) return bytes
  const d = scanPSD(bytes),
    pending = new Map(edits)
  const section = []
  if (d.info === d.composite) section.push(sectionLength(0, d.psb))
  else if ((d.infoEnd - d.info) % 2) {
    // Some older flat-tail writers omit padding on an odd-sized layer
    // section. Once a document-level block follows, count the pad in the
    // declared layer length so readers land on the global mask length.
    const start = d.info + d.sectionBytes
    section.push(
      sectionLength(d.infoEnd - start + 1, d.psb),
      bytes.subarray(start, d.infoEnd),
      Uint8Array.of(0),
    )
  } else section.push(bytes.subarray(d.info, d.infoEnd))
  section.push(d.globalTags - d.global >= 4 ? bytes.subarray(d.global, d.globalTags) : u32(0))
  for (let i = 0; i < d.globalBlocks.length; i++) {
    const b = d.globalBlocks[i]
    if (!edits.has(b.key)) section.push(bytes.subarray(b.start, d.globalBlocks[i + 1]?.start ?? d.composite))
    else {
      check(pending.has(b.key), '同名文档数据重复 ' + b.key)
      const value = pending.get(b.key)
      if (value) section.push(value)
      pending.delete(b.key)
    }
  }
  for (const value of pending.values()) if (value) section.push(value)
  return join([
    bytes.subarray(0, d.layerMask),
    sectionLength(sizeOf(section), d.psb),
    ...section,
    bytes.subarray(d.composite),
  ])
}
