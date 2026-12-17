import writer from 'ag-psd/dist/psdWriter.js'
import handlers from 'ag-psd/dist/imageResources.js'
import { check, number } from './surface.js'
import { transformPaths } from './paths.js'
import { pathName, imageResource } from './path-resources.js'
import { readPhotoshop } from './psd-codec.js'
import { be16, be32, signature } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'

export function jpegPaths(records, width, height, matrix) {
  const data = join(records)
  // Restrict the temporary resource table to vector paths, never feed a
  // JPEG thumbnail, layer stack, URL or an untrusted extension to a host.
  const header = join([
    signature('8BPS'),
    be16(1),
    new Uint8Array(6),
    be16(3),
    be32(height),
    be32(width),
    be16(8),
    be16(3),
    be32(0),
    be32(data.length),
    data,
    be32(0),
    be16(0),
  ])
  const { imageResources: r } = readPhotoshop(header, {
    skipLayerImageData: true,
    skipCompositeImageData: true,
    skipThumbnail: true,
    throwForMissingFeatures: true,
  })
  const result = {}
  const path = (p) => ({ ...p, paths: transformPaths(p.paths, matrix) })
  if (r.workPath) Object.assign(result, { workPath: path(r.workPath), workPathChanged: true })
  if (r.savedPaths?.length)
    Object.assign(result, { savedPaths: r.savedPaths.map(path), savedPathsChanged: true })
  if (r.clippingPath) Object.assign(result, { clippingPath: r.clippingPath, clipChanged: true })
  check(
    records.length === Number(!!r.workPath) + (r.savedPaths?.length || 0) + Number(!!r.clippingPath),
    'JPEG 路径记录不完整',
  )
  result.pathsChanged = true
  return result
}

export function jpegLayout(doc, resolution, paths) {
  const unit = join([be32(Math.round(number(resolution, 1, 32000) * 65536)), be16(1), be16(1)])
  const parts = [imageResource(1005, join([unit, unit]))]
  if (!paths) return parts
  // Photoshop stores knots as fractions. Use original dimensions even
  // when the export is resized, so the normalized path scales with it.
  const knots = (key, index = 0) => {
    const w = writer.createWriter()
    handlers.resourceHandlersMap[key].write(w, doc, index, doc)
    return new Uint8Array(writer.getWriterBuffer(w))
  }
  if (doc.workPath) parts.push(imageResource(1025, knots(1025)))
  const saved = doc.savedPaths || []
  check(saved.length <= 999, 'JPEG 最多保存 999 条路径')
  const names = saved.map((p) => pathName(p.name, true))
  const seen = new Set()
  for (const [i, name] of names.entries()) {
    const value = name.join(',')
    check(!seen.has(value), 'JPEG 路径短名称重复，请先重命名')
    seen.add(value)
    parts.push(imageResource(2000 + i, knots(2000, i), name))
  }
  if (doc.clippingPath) {
    const index = saved.findIndex((p) => p.name === doc.clippingPath.name)
    check(index >= 0, '找不到 JPEG 剪贴路径')
    const name = names[index]
    const flatness = number(doc.clippingPath.flatness ?? 0, 0, 100)
    parts.push(
      imageResource(
        2999,
        join([Uint8Array.of(name.length), name, be32(Math.round(flatness * 65536)), be16(1)]),
      ),
    )
  }
  return parts
}
