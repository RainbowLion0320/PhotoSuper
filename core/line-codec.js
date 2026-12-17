// ag-psd exposes line dimensions but does not declare their arrow units.
// Patch the just-written descriptor before padding and length calculation.
// Imported blocks are still spliced in by preservePSD for unchanged paths.
import info from 'ag-psd/dist/additionalInfo.js'
import imageResources from 'ag-psd/dist/imageResources.js'
import { writeBytes } from 'ag-psd/dist/psdWriter.js'
import { descriptorObjects, descriptorField, readDescriptor } from './descriptor-bytes.js'
import { concatBytes } from './channel-bytes.js'
import { be32 } from './resources.js'
import { check } from './surface.js'

const units = ['keyOriginLineWidthArrowUnitPixels', 'keyOriginLineLengthArrowUnitPixels']
const list = (l) => l?.vectorOrigination?.keyDescriptorList ?? []
const has = (e) => e?.keyOriginType === 4 && units.some((k) => e[k] != null)
function withUnits(bytes, rows, saved) {
  const root = readDescriptor(bytes, saved ? 0 : 4)
  const data = saved ? descriptorObjects(bytes, root.at('keyRootDescriptorList')) : [root]
  const chunks = []
  let prev = 0
  for (const [i, entries] of rows.entries()) {
    if (!entries.some(has)) continue
    const tags = descriptorObjects(bytes, data[i]?.at('keyDescriptorList'))
    for (const [j, item] of entries.entries()) {
      if (!has(item)) continue
      const tag = tags[j]
      check(tag?.at('keyOriginLineStart'), '缺少直线形状参数')
      const keys = units.filter((k) => item[k] != null && !tag.at(k))
      if (!keys.length) continue
      chunks.push(
        bytes.subarray(prev, tag.countPos),
        be32(tag.items.length + keys.length),
        bytes.subarray(tag.countPos + 4, tag.end),
      )
      for (const k of keys) chunks.push(descriptorField(k, 'bool', Uint8Array.of(item[k] ? 1 : 0)))
      prev = tag.end
    }
  }
  return prev ? concatBytes([...chunks, bytes.subarray(prev)]) : null
}
export function lineWriter(run) {
  const handlers = [info.infoHandlersMap.vogk, imageResources.resourceHandlersMap[3000]]
  const writes = handlers.map((h) => h.write)
  try {
    handlers.forEach((h, i) => {
      h.write = (w, target, ...args) => {
        const start = w.offset
        writes[i](w, target, ...args)
        const rows = i ? (target.savedPaths ?? []).map(list) : [list(target)]
        if (!rows.some((row) => row.some(has))) return
        const bytes = new Uint8Array(w.buffer, start, w.offset - start)
        const next = withUnits(bytes, rows, !!i)
        if (next) {
          w.offset = start
          writeBytes(w, next)
        }
      }
    })
    return run()
  } finally {
    handlers.forEach((h, i) => (h.write = writes[i]))
  }
}

export function lineReader(run) {
  const handlers = [info.infoHandlersMap.vogk, imageResources.resourceHandlersMap[3000]]
  const reads = handlers.map((h) => h.read)
  try {
    handlers.forEach((handler, i) => {
      handler.read = (r, target, ...args) => {
        const start = r.offset
        reads[i](r, target, ...args)
        const rows = i ? (target.savedPaths ?? []).map(list) : [list(target)]
        if (i && target.savedPathsOrigination)
          target.savedPathsOrigination.forEach((v, j) => {
            if (v) rows[j] = v
          })
        if (!rows.some((entries) => entries?.some((e) => e.keyOriginType === 4))) return
        try {
          const data = new Uint8Array(r.view.buffer, r.view.byteOffset + start, r.offset - start)
          const desc = readDescriptor(data, i ? 0 : 4)
          const roots = i ? descriptorObjects(data, desc.at('keyRootDescriptorList')) : [desc]
          for (const [a, root] of roots.entries()) {
            for (const [b, item] of descriptorObjects(data, root.at('keyDescriptorList')).entries()) {
              const line = rows[a]?.[b]
              if (line?.keyOriginType !== 4) continue
              for (const k of units) {
                const f = item.at(k)
                if (f?.type === 'bool') line[k] = !!f.payload[0]
              }
            }
          }
        } catch {
          // The original descriptor is retained when its units are unknown.
        }
      }
    })
    return run()
  } finally {
    handlers.forEach((handler, i) => (handler.read = reads[i]))
  }
}
