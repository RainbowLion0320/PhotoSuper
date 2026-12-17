import { check } from './surface.js'
import { be16, be32, resources, resourceSection } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { serializeMetadata } from './channels.js'
import { fields, reorientField, readTiffIndex, assembleTiff, isTiff } from './tiff-ifd.js'
import { tiffResourceStream } from './tiff-layers.js'
const subdirs = new Set([34665, 34853, 40965])
const plain = new Set([
  269, 270, 271, 272, 285, 305, 306, 315, 316, 33432, 33434, 33437, 36867, 36868, 42032, 42036,
])
// Rebuild the EXIF, GPS and interoperability directories after relocation.
// Thumbnails and file-relative offsets must not point into a different file.
function exifFields(index, page, dir, root = true, visited = new Set()) {
  check(!visited.has(page.offset) && visited.size < 8, 'EXIF 目录循环或嵌套过深')
  visited.add(page.offset)
  for (const [id, tag] of page.tags) {
    if (subdirs.has(id)) {
      const offset = page.num(id)
      if (!offset) continue
      const child = fields(dir.little)
      exifFields(index, index.directory(offset), child, false, visited)
      dir.add(id, child)
    } else if (plain.has(id) || !root) {
      if ([273, 279, 288, 289, 324, 325, 330, 513, 514].includes(id) || [13, 16, 17, 18].includes(tag.type))
        continue
      dir.field(id, tag.type, reorientField(tag, dir.little))
    }
  }
}
function collectExif(index, page) {
  const result = fields(index.little)
  exifFields(index, page, result)
  // Page labels and our TIFF encoder tag are container properties.
  // Do not turn them into a new EXIF resource after explicit removal.
  if (page.text(305) === 'PhotoSuper' && [...result.tags.keys()].every((k) => k === 305 || k === 285)) return
  if (result.tags.size) return assembleTiff([result], index.little)
}
function resolution(page) {
  const p = page.num(296, 2) === 3 ? 2.54 : 1
  const x = page.num(282, 0) * p,
    y = page.num(283, x / p) * p
  if (!(x >= 1 && x <= 65535 && y >= 1 && y <= 65535)) return
  return join([be32(Math.round(x * 65536)), be16(1), be16(1), be32(Math.round(y * 65536)), be16(1), be16(1)])
}
export function importTiffResources(index, page, src, warnings) {
  const raw = tiffResourceStream(page.raw(34377))
  const bytes = join([be32(raw.length), raw]),
    s = { resources: 0, layerMask: bytes.length }
  const records = resources(bytes, s)
  const current = new Map(records.filter((x) => x.standard).map((x) => [x.id, x.payload]))
  const edits = new Map()
  function add(id, data) {
    if (!data?.length) return
    const existing = current.get(id)
    if (existing) {
      if (existing.length !== data.length || existing.some((v, i) => v !== data[i]))
        warnings.push('TIFF 标签和内嵌图像资源不一致，保留 Photoshop 记录 · ' + id)
      return
    }
    edits.set(id, data)
  }
  add(1039, page.raw(34675))
  add(1060, page.raw(700))
  add(1028, page.raw(33723))
  if (!current.has(1005)) add(1005, resolution(page))
  if (!current.has(1058) && !current.has(1059)) {
    try {
      add(1058, collectExif(index, page))
    } catch (e) {
      warnings.push('EXIF 索引无法转入 PSD · ' + e.message)
    }
  }
  if (src.mode === 2 && !current.has(1046)) add(1046, be16(1 << src.bits))
  if ((src.extras.length || src.inks) && !current.has(1006) && !current.has(1045)) {
    const inks = src.inks ?? []
    const plates = inks.map((name, i) => ({
      id: i + 1,
      kind: 'spot',
      color: '#000000',
      opacity: 1,
      name: name || 'Ink ' + (i + 1),
    }))
    plates.push(
      ...src.extras.map((_, i) => ({
        id: inks.length + i + 1,
        kind: 'protected',
        color: '#ff0000',
        opacity: 0.5,
        name: 'Alpha ' + (i + 1),
      })),
    )
    for (const [id, v] of serializeMetadata({ plates }, !!src.opacity))
      if (v && !current.has(id)) edits.set(id, v)
  }
  return resourceSection(bytes, s, edits)
}
export function exportTiffResources(dir, bytes, s, { flatten = false, resolution = 72 } = {}) {
  const all = resources(bytes, s)
  const records = new Map(all.filter((x) => x.standard).map((x) => [x.id, x.payload]))
  const hidden = new Set([1024, 1026, 1065, 1069, 1072, 1075, 1076, 1078, 4000])
  const raw = flatten
    ? join(all.filter((x) => !hidden.has(x.id)).map((x) => bytes.subarray(x.start, x.end)))
    : bytes.subarray(s.resources + 4, s.layerMask)
  if (raw.length) dir.field(34377, 1, raw)
  const exif = records.get(1058) ?? records.get(1059)
  if (exif && isTiff(exif)) {
    try {
      const index = readTiffIndex(exif),
        copy = fields(dir.little)
      exifFields(index, index.pages[0], copy)
      for (const [id, tag] of copy.tags) dir.tags.set(id, tag)
    } catch {
      /* Original resource is retained in 34377. */
    }
  }
  if (records.has(1039)) dir.field(34675, 7, records.get(1039))
  if (records.has(1060)) dir.field(700, 1, records.get(1060))
  if (records.has(1028)) dir.field(33723, 7, records.get(1028))
  dir.ints(296, 2)
  dir.ratio(282, resolution)
  dir.ratio(283, resolution)
  dir.ascii(305, 'PhotoSuper')
}
