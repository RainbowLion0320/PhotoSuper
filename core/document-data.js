// Photoshop 27 may discard private image resources when saving a copy.
// Retain a second copy as binary data in our own document-level Generator
// namespace, without writing source images or logs to shareable XMP.
import { check } from './surface.js'
import { signature, unicode, view, be32 } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { readDescriptor, descriptorField, patchDescriptor, replaceField, tagData } from './descriptor-bytes.js'
import { scanPSD, replaceGlobalBlocks } from './preserve.js'

const namespace = 'photosuper'
// Avoid Adobe string IDs such as "lightSource", which the host rewrites
// to the four-character action key LghS on save.
const keyFor = (name) => 'photoSuper_' + name
const settingsKey = 'generatorSettings'
const cap = 16 * 1024 * 1024
const object = (id, fields) =>
  join([unicode(''), be32(id.length === 4 ? 0 : id.length), signature(id), be32(fields.length), ...fields])
const header = () => join([be32(16), object('null', [])])

function inspect(bytes, scan) {
  const blocks = scan.globalBlocks.filter((t) => t.key === 'extn')
  check(blocks.length <= 1, '文档扩展记录重复')
  const [block] = blocks
  const raw = block ? bytes.subarray(block.data, block.end) : header()
  const root = readDescriptor(raw)
  const settings = root.at(settingsKey)
  const owner = settings?.child?.at(namespace)
  return { block, raw, root, settings, owner }
}
function binary(field) {
  if (!field) return
  check(field.type === 'tdta' && view(field.payload).getUint32(0) === field.payload.length - 4,
    'PhotoSuper 文档扩展数据格式不符')
  return field.payload.subarray(4)
}
export function documentData(bytes, scan, name) {
  if (!scan?.globalKeys.includes('extn')) return
  const { owner } = inspect(bytes, scan)
  return binary(owner?.child?.at(keyFor(name)))
}

function nested(field, key, classId, name, value) {
  if (!field) return value ? descriptorField(key, 'Objc', object(classId, [value])) : null
  check(field.child, '已有文档设置格式不符，无法写入 ' + key)
  if (!value && field.child.items.length === 1 && field.child.at(name)) return null
  return replaceField(field, patchDescriptor(field.child, new Map([[name, value]])))
}

export function storeDocumentData(bytes, name, value) {
  name = keyFor(name)
  const scan = scanPSD(bytes)
  const { block, raw, root, settings, owner } = inspect(bytes, scan)
  const prior = binary(owner?.child?.at(name))
  // Keep the original standalone resource for large embedded files.
  if (value && (value.length > cap || bytes.length + value.length + 512 > 512 * 1024 * 1024)) value = null
  if (!value && !prior) return bytes
  if (prior && value && prior.length === value.length && prior.every((v, i) => v === value[i])) return bytes
  const item = value ? descriptorField(name, 'tdta', join([be32(value.length), value])) : null
  const own = nested(owner, namespace, settingsKey, name, item)
  const next = nested(settings, settingsKey, 'null', namespace, own)
  const body = patchDescriptor(root, new Map([[settingsKey, next]]))
  const tail = raw.subarray(root.end)
  const empty = !next && !readDescriptor(body).items.length && !tail.some(Boolean)
  const tag = empty ? null : tagData('extn', join([body, tail]), { global: true, large: !!block?.large })
  return replaceGlobalBlocks(bytes, new Map([['extn', tag]]))
}
