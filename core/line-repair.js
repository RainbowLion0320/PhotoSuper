import { descriptorField, readDescriptor, descriptorObjects as objects } from './descriptor-bytes.js'
import { resources, replaceResources, view, be32 } from './resources.js'
import { scanPSD } from './preserve.js'
import { lineBounds } from './paths.js'
import { concatBytes as join } from './channel-bytes.js'

const flags = ['keyOriginLineArrowSt', 'keyOriginLineArrowEnd']

function boundsPatch(data, line) {
  const point = (key) => {
    const field = line.at(key)
    if (field?.type !== 'Objc') return
    const d = readDescriptor(data, field.data, false)
    if (d.at('Hrzn')?.type !== 'doub' || d.at('Vrtc')?.type !== 'doub') return
    return { x: dv.getFloat64(d.at('Hrzn').data), y: dv.getFloat64(d.at('Vrtc').data) }
  }
  const dv = view(data)
  const box = line.at('keyOriginShapeBBox'),
    weight = line.at('keyOriginLineWeight')
  if (box?.type !== 'Objc' || weight?.type !== 'doub') return
  const shape = readDescriptor(data, box.data, false)
  const keys = ['Left', 'Top ', 'Rght', 'Btom']
  const fields = keys.map((k) => shape.at(k))
  if (!fields.every((f) => f?.type === 'UntF' && dv.getUint32(f.data) === 0x2350786c)) return
  const [x, y, u, v] = fields.map((f) => dv.getFloat64(f.data + 4))
  if (x !== u && y !== v) return
  const start = point('keyOriginLineStart'),
    end = point('keyOriginLineEnd')
  let width = dv.getFloat64(weight.data)
  if (!start || !end || !Number.isFinite(width) || width < 0 || width > 4096) return
  // Limit repair to boxes that exactly describe just the two endpoints.
  if (
    x !== Math.min(start.x, end.x) ||
    u !== Math.max(start.x, end.x) ||
    y !== Math.min(start.y, end.y) ||
    v !== Math.max(start.y, end.y)
  )
    return
  if (!Number.isFinite(x + y + u + v) || (x === u && y === v)) return
  const fixed = lineBounds(start, end, width || 1).keyOriginShapeBoundingBox
  const edits = fields.map((f, i) => [f.data + 4, fixed[['left', 'top', 'right', 'bottom'][i]].value])
  if (!width) edits.push([weight.data, 1])
  return edits
}
// Record only incomplete bounds or flags of otherwise recognizable live lines.
// We never reserialize the surrounding descriptor. It can contain keys
// from a newer producer that the in-memory editable model does not know.
function axisLines(path) {
  if (!path) return []
  const d = view(path),
    rows = []
  for (let i = 0; i + 26 <= path.length; i += 26) {
    const type = d.getUint16(i)
    if (type !== 0 && type !== 3) continue
    if (rows.length && d.getInt16(i + 4) === -1) continue
    let axis = false
    if (type === 3 && d.getUint16(i + 2) === 2 && i + 78 <= path.length) {
      const start = i + 26 + 10
      axis = d.getInt32(start) === d.getInt32(start + 26) || d.getInt32(start + 4) === d.getInt32(start + 30)
    }
    rows.push(axis)
  }
  return rows
}
// Photoshop needs both the regular four-corner box and the horizontal
// pixel scale for live polygons and stars. Older PhotoSuper writers kept
// identical corner records in the polygon-specific box. Preserve every
// byte of that descriptor, including keys unknown to this reader.
function polygonFields(entry, dv, aspect) {
  const sides = entry.at('keyOriginPolySides')
  if (sides?.type !== 'long' || dv.getUint32(sides.data) < 3 || dv.getUint32(sides.data) > 1024) return
  const tight = entry.at('keyOriginPolyPreviousTightBoxCorners')
  if (tight?.type !== 'Objc' || entry.at('keyOriginPolyTrueRectCorners')?.type !== 'Objc') return
  const fields = []
  if (!entry.at('keyOriginBoxCorners')) {
    for (const letter of 'ABCD') {
      const point = tight.child?.at('rectangleCorner' + letter)?.child
      for (const coord of ['Hrzn', 'Vrtc']) {
        const v = point?.at(coord)
        if (v?.type !== 'doub' || !Number.isFinite(dv.getFloat64(v.data))) return
      }
    }
    fields.push(descriptorField('keyOriginBoxCorners', 'Objc', tight.payload))
  }
  if (!entry.at('keyOriginPolyPixelHSF')) {
    const value = new Uint8Array(8)
    view(value).setFloat64(0, aspect)
    fields.push(descriptorField('keyOriginPolyPixelHSF', 'doub', value))
  }
  return fields
}
function missing(data, aspect, saved = false, paths = []) {
  const result = []
  if (data.length > 16 * 1024 * 1024) return result
  try {
    const root = readDescriptor(data, saved ? 0 : 4)
    const items = saved ? objects(data, root.at('keyRootDescriptorList')) : [root]
    const dv = view(data)
    for (const [i, obj] of items.entries()) {
      const axes = axisLines(paths[i])
      for (const [j, line] of objects(data, obj.at('keyDescriptorList')).entries()) {
        const type = line.at('keyOriginType')
        if (type?.type !== 'long' || line.at('keyShapeInvalidated')?.payload[0]) continue
        if (dv.getUint32(type.data) === 8) {
          const fields = polygonFields(line, dv, aspect)
          if (fields?.length) result.push({ line, polygon: true, fields, bounds: [], booleanEdits: [] })
          continue
        }
        if (dv.getUint32(type.data) !== 4) continue
        if (!line.at('keyOriginLineStart') || !line.at('keyOriginLineEnd') || !line.at('keyOriginLineWeight'))
          continue
        const fields = flags.filter((k) => !line.at(k))
        const bounds = boundsPatch(data, line) ?? []
        const booleanEdits = []
        // Native lines have a closed silhouette. Retain an older open
        // centerline's two endpoints and stroke but mark it as a path.
        if (axes[j]) {
          const marker = line.at('keyShapeInvalidated')
          if (!marker) fields.push('keyShapeInvalidated')
          else if (marker.type === 'bool') booleanEdits.push(marker.data)
        }
        if (fields.length || bounds.length || booleanEdits.length)
          result.push({
            line, bounds, booleanEdits,
            fields: fields.map((key) => descriptorField(key, 'bool', Uint8Array.of(key === 'keyShapeInvalidated' ? 1 : 0))),
          })
      }
    }
  } catch {
    // Unsupported descriptors remain intact.
    return []
  }
  return result
}
function rewrite(data, missing, pad) {
  let start = 0,
    growth = 0
  const parts = []
  if (missing.some((e) => e.bounds.length || e.booleanEdits.length)) {
    data = new Uint8Array(data)
    const dv = view(data)
    for (const { bounds, booleanEdits } of missing) {
      for (const [at, value] of bounds) dv.setFloat64(at, value)
      for (const at of booleanEdits) data[at] = 1
    }
  }
  for (const { line, fields } of missing) {
    parts.push(
      data.subarray(start, line.countPos),
      be32(line.items.length + fields.length),
      data.subarray(line.countPos + 4, line.end),
    )
    for (const field of fields) {
      parts.push(field)
      growth += field.length
    }
    start = line.end
  }
  parts.push(data.subarray(start))
  // Preserve the existing block alignment and any opaque trailer.
  if (pad && growth % 4) parts.push(new Uint8Array(4 - (growth % 4)))
  return join(parts)
}
function walk(bytes, s, write, aspect) {
  const counts = { lines: 0, polygons: 0 }
  if (!s || s.ambiguous) return write ? bytes : counts
  const add = (edits) => {
    for (const edit of edits) counts[edit.polygon ? 'polygons' : 'lines']++
  }
  const parts = []
  let pos = 0,
    growth = 0
  for (const row of s.records) {
    const tags = row.blocks.filter((b) => b.key === 'vogk')
    if (tags.length !== 1) continue
    const b = tags[0],
      data = bytes.subarray(b.data, b.end)
    const mask = row.blocks.find((b) => b.key === 'vmsk' || b.key === 'vsms')
    const edits = missing(data, aspect, false, mask ? [bytes.subarray(mask.data + 8, mask.end)] : [])
    if (!edits.length) continue
    add(edits)
    if (!write) continue
    const fresh = rewrite(data, edits, true)
    const added = fresh.length - data.length
    parts.push(
      bytes.subarray(pos, row.mask - 4),
      be32(row.end - row.mask + added),
      bytes.subarray(row.mask, b.data - 4),
      be32(fresh.length),
      fresh,
    )
    growth += added
    pos = b.end
  }
  let origins = [],
    paths = []
  try {
    const entries = resources(bytes, s).filter((r) => r.standard)
    origins = entries.filter((r) => r.id === 3000)
    paths = entries.filter((r) => r.id >= 2000 && r.id <= 2998).map((r) => r.payload)
  } catch {
    // An unrelated damaged resource table is not a saved-line signature.
  }
  const data = origins.length === 1 ? origins[0].payload : null
  const edits = data ? missing(data, aspect, true, paths) : []
  if (!write) {
    add(edits)
    return counts
  }
  if (pos) {
    parts.push(bytes.subarray(pos))
    bytes = join(parts)
    const dv = view(bytes)
    dv.setUint32(s.recordStart - 4, s.recordEnd - s.recordStart + growth)
    dv.setUint32(s.layerMask + s.sectionBytes - 4, s.composite - s.info + growth)
  }
  if (edits.length)
    bytes = replaceResources(bytes, scanPSD(bytes), new Map([[3000, rewrite(data, edits, false)]]))
  return bytes
}
export const shapeOriginGaps = (bytes, scan, aspect = 1) => walk(bytes, scan, false, aspect)
export const repairShapeOrigins = (bytes, aspect = 1) => walk(bytes, scanPSD(bytes), true, aspect)
