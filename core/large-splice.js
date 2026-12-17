// Replacement spans use source coordinates throughout, even when the
// output length changes. Keep original row packets outside the edit.
import { check } from './surface.js'
import { be16, be32 } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { encodePlane, unpackRows } from './merged.js'
import { pageReader, rangePart, planSize, cancelled } from './large-source.js'
import { rowStore, scanZip } from './large-rows.js'

export function replace(start, end, ...parts) {
  return { start, end, parts }
}
export const growth = (edits) => edits.reduce((n, r) => n + planSize(r.parts) - (r.end - r.start), 0)
export function fieldLength(n, wide) {
  check(n >= 0 && Number.isSafeInteger(n) && (wide || n <= 0xffffffff), '区段长度超出目标文件版本')
  return wide ? join([be32(Math.floor(n / 2 ** 32)), be32(n)]) : be32(n)
}
function part(b, p, q, n) {
  if (!n) return new Uint8Array()
  const kind = b[p]
  return kind < 128 ? b.subarray(p + 1 + q, p + 1 + q + n) : new Uint8Array(n).fill(b[p + 1])
}
// Split only packets crossed by the replacement boundaries. The old
// prefix and suffix can be multi-megabyte literal streams in a PSB row.
export function replacePackBits(data, start, first, after, bytes, width) {
  let x = 0,
    p = 0,
    begin = -1,
    left,
    right
  while (x < after) {
    check(p < data.length, 'PackBits 行数据不足')
    const k = data[p]
    if (k === 128) {
      p++
      continue
    }
    const n = k < 128 ? k + 1 : 257 - k
    const next = p + (k < 128 ? n + 1 : 2)
    check(next <= data.length && x + n <= width, 'PackBits 数据越界')
    if (begin < 0 && x + n > first) {
      begin = p
      left = part(data, p, 0, first - x)
    }
    if (x + n >= after) right = part(data, p, after - x, x + n - after)
    x += n
    p = next
  }
  const line = join([left, bytes, right])
  const { payload } = encodePlane(line, line.length, 1, true, 1)
  return [rangePart(start, start + begin), payload, rangePart(start + p, start + data.length)]
}

function difference(a, b, off, stride, depth, width, x) {
  let begin = off,
    end = off + stride
  while (begin < end && a[begin] === b[begin]) begin++
  if (begin === end) return
  while (a[end - 1] === b[end - 1]) end--
  if (depth > 1) {
    const first = (x * depth) / 8 + begin - off
    return { first, after: first + end - begin, data: b.subarray(begin, end) }
  }
  // A bitmap selection can straddle a byte at either edge. Replace only
  // bits inside it, even if the source has nonzero final padding bits.
  let p = 0,
    q = width
  const same = (i) => !((a[off + (i >>> 3)] ^ b[off + (i >>> 3)]) & (128 >> i % 8))
  while (p < q && same(p)) p++
  if (p === q) return
  while (same(q - 1)) q--
  return { first: (x + p) >>> 3, after: Math.ceil((x + q) / 8), p, q }
}

export async function patchRows(s, box, old, newer, signal, progress, channel, indices) {
  const row = await rowStore(s, signal, channel)
  const { height, depth } = row
  const planes = indices || old.map((_, i) => i)
  const size = Math.ceil((box.width * depth) / 8) * box.height
  check(
    planes.length === old.length &&
      newer.length === planes.length &&
      new Set(planes).size === planes.length &&
      planes.every(
        (p, i) =>
          Number.isInteger(p) &&
          p >= 0 &&
          p * height < row.rows &&
          old[i].length === size &&
          newer[i].length === size,
      ),
    '待修改通道的样本数量或编号无效',
  )
  check(
    box.x >= 0 && box.y >= 0 && box.width + box.x <= row.width && box.height + box.y <= height,
    '写回位置超出目标通道',
  )
  if (row.codec >= 2) return patchZip(row, box, old, newer, progress, planes)
  const edits = []
  const stride = Math.ceil((box.width * depth) / 8)
  const get = pageReader(s.source, signal, row.rowBytes > 16384 ? 0 : 65536)
  const total = old.length * box.height
  let count = 0,
    last = Date.now(),
    extra = 0
  for (let i = 0; i < old.length; i++)
    for (let y = 0; y < box.height; y++) {
      if (Date.now() - last >= 55) {
        progress?.((i * box.height + y) / total)
        await new Promise((r) => setTimeout(r, 0))
        last = Date.now()
      }
      cancelled(signal)
      const off = y * stride
      const change = difference(old[i], newer[i], off, stride, depth, box.width, box.x)
      if (!change) continue
      const index = planes[i] * height + box.y + y
      const start = row.offset(index)
      const { first, after, p, q } = change
      const end = row.codec === 1 ? start + row.count(index) : start + row.rowBytes
      let payload = change.data
      if (depth === 1) {
        const data = row.codec === 0 ? await get(start + first, after - first) : null
        let source = data
        if (!source) {
          const counts = row.counts.subarray(index * row.stride, (index + 1) * row.stride)
          const packed = await get(start, end - start)
          source = unpackRows({ payload: packed, counts }, row.rowBytes, 1, row.psb).subarray(first, after)
        }
        payload = new Uint8Array(source)
        setBits(payload, first, box.x, newer[i], off, p, q)
      }
      count++
      if (row.codec === 0) edits.push(replace(start + first, start + after, payload))
      else {
        const data = await get(start, end - start)
        const parts = replacePackBits(data, start, first, after, payload, row.rowBytes)
        const n = planSize(parts)
        if (n !== end - start) {
          const at = row.data + index * row.stride
          check(row.psb || n <= 65535, '压缩行过长，无法在原 PSD 内存储')
          edits.push(replace(at, at + row.stride, row.psb ? be32(n) : be16(n)))
        }
        extra += parts[1].length
        check(extra <= 256 * 1024 * 1024, '改动后的压缩区过大，请缩小选区')
        edits.push(replace(start, end, ...parts))
      }
    }
  progress?.(1)
  return { edits, count }
}

function setBits(payload, first, x, input, off, p, q) {
  for (let u = p; u < q; u++) {
    const bit = x + u,
      k = (bit >>> 3) - first,
      mask = 128 >> bit % 8
    if (input[off + (u >>> 3)] & (128 >> u % 8)) payload[k] |= mask
    else payload[k] &= ~mask
  }
}

// A composite ZIP stream has no reusable line boundaries. Convert just
// that stream to addressable rows. Preserve the original if no sample
// changed. Keep the output in bounded blocks, never a full decoded plane.
async function patchZip(row, box, old, newer, progress, planes) {
  const { height, depth, rows, rowBytes, psb, stride, signal } = row
  if (!old.some((p, i) => p.some((v, j) => v !== newer[i][j]))) return { edits: [], count: 0 }
  const rle = psb || rowBytes <= 60000
  const lengths = new Uint8Array(rle ? rows * stride : 0)
  const v = new DataView(lengths.buffer)
  const parts = [be16(rle ? 1 : 0), lengths]
  const local = Math.ceil((box.width * depth) / 8)
  const planeMap = new Map(planes.map((p, i) => [p, i]))
  const budget = 256 * 1024 * 1024
  let block = new Uint8Array(0),
    pos = 0,
    bytes = lengths.length,
    count = 0,
    last = Date.now()
  function store(data) {
    bytes += data.length
    check(bytes <= budget, '重新编码的合成图超过 256 MiB，请单独保存选区')
    for (let p = 0; p < data.length; ) {
      if (pos === block.length) {
        block = new Uint8Array(1024 * 1024)
        parts.push(block)
        pos = 0
      }
      const n = Math.min(data.length - p, block.length - pos)
      block.set(data.subarray(p, p + n), pos)
      p += n
      pos += n
    }
  }
  await scanZip(
    row,
    () => true,
    (index, line) => {
      const i = planeMap.get(Math.floor(index / height)),
        y = (index % height) - box.y
      if (i !== undefined && y >= 0 && y < box.height) {
        const off = y * local
        const patch = difference(old[i], newer[i], off, local, depth, box.width, box.x)
        if (patch) {
          if (depth === 1) setBits(line, 0, box.x, newer[i], off, patch.p, patch.q)
          else line.set(patch.data, patch.first)
          count++
        }
      }
      if (!rle) return store(line)
      const { payload } = encodePlane(line, rowBytes, 1, psb, 1)
      if (psb) v.setUint32(index * stride, payload.length)
      else {
        check(payload.length <= 65535, '压缩行过长，无法在原 PSD 内存储')
        v.setUint16(index * stride, payload.length)
      }
      store(payload)
    },
    async (i) => {
      cancelled(signal)
      if (Date.now() - last > 60) {
        progress?.(i / rows)
        if (signal || progress) await new Promise((r) => setTimeout(r, 0))
        last = Date.now()
      }
    },
  )
  progress?.(1)
  parts[parts.length - 1] = block.subarray(0, pos)
  return { edits: count ? [{ start: row.data - 2, end: row.end, parts }] : [], count }
}
