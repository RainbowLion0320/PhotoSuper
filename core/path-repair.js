// Earlier mixed path exports used an empty keyDescriptorList for a
// non-parametric saved path when another path was a live shape. Photoshop
// rejects the whole PSD. Touch only those count words and preserve every
// unrelated field, including unrecognized origination descriptors.
import { readDescriptor, descriptorField } from './descriptor-bytes.js'
import { resources, replaceResources, view, be32, signature } from './resources.js'
import { scanPSD } from './preserve.js'
import { concatBytes as join } from './channel-bytes.js'

function gaps(bytes, scan) {
  if (!scan) return
  try {
    const records = resources(bytes, scan).filter((r) => r.standard)
    const roots = records.filter((r) => r.id === 3000)
    if (roots.length !== 1) return
    const data = roots[0].payload
    const saved = records.filter((r) => r.id >= 2000 && r.id <= 2998)
    if (!saved.length || saved.length > 999 || data.length > 16 * 1024 * 1024) return
    const root = readDescriptor(data).at('keyRootDescriptorList')
    const dv = view(data)
    if (root?.type !== 'VlLs' || dv.getUint32(root.data) !== saved.length) return
    let pos = root.data + 4
    const offsets = []
    for (const r of saved) {
      if (dv.getUint32(pos) !== 0x4f626a63 || !r.length) return
      const child = readDescriptor(data, pos + 4, false)
      const list = child.at('keyDescriptorList')
      if (list?.type !== 'VlLs') return
      if (list.payload.length === 4 && dv.getUint32(list.data) === 0) offsets.push(list.data)
      pos = child.end
    }
    if (pos === root.end && offsets.length) return { data, offsets }
  } catch {
    // An unknown schema is not evidence of this specific defect.
  }
}
export const missingPathOrigins = (bytes, scan) => gaps(bytes, scan)?.offsets.length || 0
export function repairPathOrigins(bytes) {
  const scan = scanPSD(bytes)
  const fix = gaps(bytes, scan)
  if (!fix) return bytes
  const item = join([
    be32(1),
    signature('Objc'),
    be32(1),
    new Uint8Array(2),
    be32(0),
    signature('null'),
    be32(2),
    descriptorField('keyShapeInvalidated', 'bool', Uint8Array.of(1)),
    descriptorField('keyOriginIndex', 'long', be32(0)),
  ])
  let prev = 0
  const parts = []
  for (const at of fix.offsets) {
    parts.push(fix.data.subarray(prev, at), item)
    prev = at + 4
  }
  parts.push(fix.data.subarray(prev))
  return replaceResources(bytes, scan, new Map([[3000, join(parts)]]))
}
