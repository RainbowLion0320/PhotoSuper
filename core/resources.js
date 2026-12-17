import { concatBytes } from './channel-bytes.js'
import { check } from './surface.js'
export const be16 = (n) => Uint8Array.of(n >>> 8, n)
export const be32 = (n) => Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n)
export const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength)
export const signature = (code) => Uint8Array.from(code, (x) => x.charCodeAt(0))
export function unicode(str, pad = true) {
  const size = str.length + Number(pad)
  const data = new Uint8Array(4 + 2 * size),
    v = view(data)
  v.setUint32(0, size)
  for (let j = 0; j < str.length; j++) v.setUint16(4 + j * 2, str.charCodeAt(j))
  return data
}
export function resources(bytes, scan) {
  const v = view(bytes),
    rows = []
  for (let pos = scan.resources + 4; pos < scan.layerMask; ) {
    check(pos + 7 <= scan.layerMask, '图像资源头不完整')
    const id = v.getUint16(pos + 4)
    const size = pos + 6 + Math.ceil((bytes[pos + 6] + 1) / 2) * 2
    check(size + 4 <= scan.layerMask, '图像资源名称越界')
    const length = v.getUint32(size)
    const data = size + 4
    const end = data + length + (length % 2)
    check(end <= scan.layerMask, '图像资源越界')
    rows.push({
      standard: v.getUint32(pos) === 0x3842494d,
      start: pos,
      id,
      size,
      length,
      data,
      end,
      payload: bytes.subarray(data, data + length),
    })
    pos = end
  }
  return rows
}
export function resourceSection(bytes, scan, edits) {
  const left = new Map(edits)
  const pieces = []
  function push(head, data) {
    if (data == null) return
    pieces.push(head, be32(data.length), data)
    if (data.length % 2) pieces.push(Uint8Array.of(0))
  }
  for (const r of resources(bytes, scan)) {
    if (!r.standard || !edits.has(r.id)) {
      pieces.push(bytes.subarray(r.start, r.end))
      continue
    }
    check(left.has(r.id), '图像资源重复，不能安全替换 ' + r.id)
    push(bytes.subarray(r.start, r.size), left.get(r.id))
    left.delete(r.id)
  }
  for (const [id, data] of left) push(concatBytes([signature('8BIM'), be16(id), be16(0)]), data)
  return [be32(pieces.reduce((n, p) => n + p.length, 0)), ...pieces]
}
export function replaceResources(bytes, scan, edits) {
  if (!edits?.size) return bytes
  return concatBytes([
    bytes.subarray(0, scan.resources),
    ...resourceSection(bytes, scan, edits),
    bytes.subarray(scan.layerMask),
  ])
}
