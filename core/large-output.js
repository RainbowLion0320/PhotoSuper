// Rebuild only an existing preview on a visible regional edit. An explicit
// preview-copy command may also add one to a PSD that never had a thumbnail.
import { check } from './surface.js'
import { be16, be32, signature } from './resources.js'
import { colorCount } from './merged.js'
import { readThumbnail, thumbnailBytes, thumbnailPixels, thumbIds } from './thumbnail.js'
import { openDocument } from './document.js'
import { largeIndex } from './large-index.js'
import { colorModeBlock } from './hdr-header.js'
import { readWindow } from './large-window.js'
import { growth, replace, fieldLength } from './large-splice.js'
import { cancelled, readRange, spliceSource } from './large-source.js'

async function assembled(s, edits, signal) {
  cancelled(signal)
  const output = spliceSource(
    s.source,
    s.depth === 32 && s.resources === 30 ? [replace(26, 30, colorModeBlock(32)), ...edits] : edits,
  )
  check(s.psb || output.size <= 0x7fffffff, '输出超过 PSD 文件容量，请先转换为 PSB')
  return { output, index: await largeIndex(output, signal) }
}
async function sampled(s, signal) {
  // Bound automatic sampling even for long rows and 32-bit PSB files.
  const perLine =
    ((Math.min(s.width, s.height) * s.depth) / 8) * (colorCount(s.mode) + Number(s.hasMergedAlpha))
  const maxSize = Math.max(1, Math.min(640, Math.floor((96 * 1024 * 1024) / Math.max(perLine, 1))))
  const { bytes } = await readWindow(s, { maxSize, imageOnly: true }, signal)
  const doc = openDocument(bytes)
  const canvas = doc.composite
  check(canvas, '无法生成合成预览')
  return thumbnailPixels(doc, canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height))
}
const previews = (s) => s.assets.filter((a) => a.standard && thumbIds.includes(a.id))
async function revise(s, stored, edits, explicit, signal, display) {
  // Sample from the updated composite, but reference all replacements in
  // original-file coordinates, including expanded layer link tables.
  const source = stored.index,
    entries = previews(s)
  check(!source.noComposite && !source.ambiguous && colorCount(s.mode) > 0, '原稿缺少可用的合成图')
  check(new Set(entries.map((r) => r.id)).size === entries.length, '存在重复缩略图资源')
  const image = display ? thumbnailPixels({}, display) : await sampled(source, signal)
  const resources = []
  const targets = entries.length ? entries : [{ id: 1036 }]
  for (const r of targets) {
    const data = thumbnailBytes(image, r.id)
    const parts = [be32(data.length), data, new Uint8Array(data.length % 2)]
    if (r.size != null) resources.push(replace(r.size, r.end, ...parts))
    else {
      check(explicit, '此稿没有缩略图')
      resources.push(replace(s.layerMask, s.layerMask, signature('8BIM'), be16(r.id), be16(0), ...parts))
    }
  }
  const nextLength = source.layerMask - source.resources - 4 + growth(resources)
  resources.push(replace(s.resources, s.resources + 4, fieldLength(nextLength, false)))
  const other = edits.filter((e) => !(e.start === s.resources && e.end === s.resources + 4))
  const result = await assembled(s, [...resources, ...other], signal)
  const updated = previews(result.index)
  check(
    updated.length === targets.length &&
      result.index.source.size - result.index.layerMask === source.source.size - source.layerMask,
    '缩略图副本的图层结构有差异',
  )
  for (const r of updated) {
    const decoded = readThumbnail(await readRange(result.output, r.data, r.length, signal), r.id)
    check(decoded.width === image.width && decoded.height === image.height, '写入后的缩略图尺寸不一致')
  }
  return { ...result, thumbnail: entries.length ? 'refreshed' : 'added' }
}
export async function previewCopy(s, signal, display) {
  return revise(s, { index: s }, [], true, signal, display)
}
export async function finishLarge(s, edits, visible, signal) {
  const stored = await assembled(s, edits, signal)
  if (!visible || !previews(s).length) return stored
  try {
    return await revise(s, stored, edits, false, signal)
  } catch (e) {
    cancelled(signal)
    // A malformed optional thumbnail must not invalidate a verified edit.
    return { ...stored, thumbnail: 'preserved', thumbnailWarning: e.message }
  }
}
