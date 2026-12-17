import { check } from './surface.js'
import { view } from './resources.js'
import { dcsFiles } from './eps-archive.js'
import { putAsset } from './linked-data.js'

// Vendor extra field on the main PSD's ZIP header. Extraction with common
// system tools needs no special support. An unmarked DCS ZIP stays a DCS ZIP.
const marker = new TextEncoder().encode('PhotoSuper-project-1')
const field = 0x5350
export function projectStamp() {
  return { extra: { [field]: marker } }
}
export function projectInZip(bytes) {
  if (bytes.length < 34) return
  const v = view(bytes)
  const word = (i) => v.getUint16(i, true)
  const nameEnd = 30 + word(26)
  const end = nameEnd + word(28)
  if (end > bytes.length) return
  let i = nameEnd
  while (i + 4 <= end) {
    const tag = word(i), size = word(i + 2)
    i += 4
    if (i + size > end) return
    if (tag === field && size === marker.length && marker.every((b, j) => b === bytes[i + j])) {
      const name = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(30, nameEnd))
      check(/\.ps[bd]$/i.test(name) && !/[\\/:]/.test(name), '素材包主文件名无效')
      return name
    }
    i += size
  }
}

// The same placement can appear multiple times. Record the original
// source once and keep every instance's own transform and pixel cache.
export function embedSource(doc, file, data) {
  const embedded = { ...file, data }
  delete embedded.linkedFile
  delete embedded.time
  putAsset(doc, embedded)
}
export function embedPlacement(layer) {
  layer.placedLayer = { ...layer.placedLayer, external: false }
  if (!layer.fields.includes('smartExternal')) layer.fields.push('smartExternal')
}
export function importProject(bytes, project, openDocument) {
  const files = dcsFiles(bytes, true)
  const main = files.get(project)
  check(main && main.length >= 26 && view(main).getUint32(0) === 0x38425053, '素材包缺少 PSD / PSB 主文档')
  const doc = openDocument(main)
  const bound = new Set()
  const sources = new Map(doc.assets.map((f) => [f.id, f]))
  const contents = []
  const walk = (layers) => {
    for (const layer of layers) {
      if (layer.children) walk(layer.children)
      const p = layer.placedLayer
      if (!p?.external) continue
      const file = sources.get(p.id), link = file?.linkedFile
      const name = link?.relativePath
      // Accept only siblings explicitly recorded in the package. Never
      // resolve originalPath, fullPath, aliases or external URIs.
      const data = files.get(name)
      check(link && data && name !== project && name === file.name && !/[\\/:]/.test(name) &&
        data.length === link.fileSize, '素材包缺少对应原件或大小不符，请核对图层「' + layer.name + '」')
      if (!bound.has(file.id)) {
        embedSource(doc, file, data)
        bound.add(file.id)
        contents.push({ name, bytes: data.length })
      }
      // Only the placement's external flag and the asset record change.
      // Retain original cached pixels, transform, filters and shared ID.
      embedPlacement(layer)
    }
  }
  walk(doc.layers)
  check(new Set(contents.map((c) => c.name)).size === files.size - 1, '素材包中存在未关联的文件')
  if (bound.size) {
    check(doc.compatibility.editable, '文档只读。请在本机解压素材包，按相对链接打开主文档。')
    doc.dirty = true
    doc.layersChanged = true
  }
  doc.packageImport = { project, contents }
  return doc
}
