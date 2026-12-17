// Row-addressable native PSD channels. RAW and PackBits need only selected
// scan lines. ZIP has no row index, so discard decoded rows incrementally.
import { Inflate } from 'pako'
import { check } from './surface.js'
import { view } from './resources.js'
import { undoPrediction } from './channel-bytes.js'
import { unpackRows } from './merged.js'
import { readRange, pageReader, cancelled } from './large-source.js'

export async function rowStore(s, signal, channel = null) {
  const { source, depth, psb } = s
  const { start = s.composite, end = source.size, width = s.width, height = s.height } = channel || {}
  const rowBytes = Math.ceil((width * depth) / 8),
    rows = channel ? height : s.channels * height
  const codec = channel ? view(await readRange(source, start, 2, signal)).getUint16(0) : s.codec
  check(codec >= 0 && codec <= 3 && start + 2 <= end, '压缩通道头损坏')
  check(width >= 1 && width <= 300000 && height >= 1 && height <= 300000, '通道尺寸无效')
  const data = start + 2,
    stride = psb ? 4 : 2
  const row = { source, depth, psb, data, width, height, rowBytes, codec, stride, rows, end, signal }
  if (codec <= 1) {
    if (codec === 0) {
      check(data + rows * rowBytes <= end, '没有足够的原始像素，无法读取选区')
      row.offset = (i) => data + i * rowBytes
    } else {
      // Prefix sums per 256 rows bound the index even for 56-channel PSBs.
      const counts = await readRange(source, data, rows * stride, signal)
      const v = view(counts),
        n = psb ? (i) => v.getUint32(i * 4) : (i) => v.getUint16(i * 2)
      const index = new Float64Array((rows >>> 8) + 1)
      let pos = data + counts.length
      for (let i = 0; i < rows; i++) {
        if (!(i & 255)) index[i >>> 8] = pos
        pos += n(i)
      }
      check(pos <= end, '压缩行表中的字节总量超过通道')
      row.counts = counts
      row.count = n
      row.offset = (i) => {
        if (i === rows) return pos
        let p = index[i >>> 8]
        for (let j = i & ~255; j < i; j++) p += n(j)
        return p
      }
    }
  }
  return row
}

function stepper(signal, progress, total) {
  let last = Date.now()
  return async (i) => {
    cancelled(signal)
    if (i >= total || Date.now() - last >= 65) {
      progress?.(Math.min(1, i / total))
      if (i < total && (progress || signal)) await new Promise((r) => setTimeout(r, 0))
      last = Date.now()
    }
  }
}

// Slice reads may stop at the last requested line. Rewrites must consume
// and verify the whole stream, including the zlib checksum and final length.
export async function scanZip(row, needs, write, tick) {
  const { source, signal, width, rowBytes, codec, depth, rows, end, data } = row
  const buffer = new Uint8Array(rowBytes)
  const inflater = new Inflate({ chunkSize: 128 * 1024 })
  let y = 0,
    fill = 0
  const stop = Symbol('complete')
  inflater.onData = (chunk) => {
    for (let p = 0; p < chunk.length; ) {
      const n = Math.min(rowBytes - fill, chunk.length - p)
      if (needs(y)) buffer.set(chunk.subarray(p, p + n), fill)
      fill += n
      p += n
      if (fill < rowBytes) continue
      fill = 0
      check(y < rows, 'ZIP 数据超出通道尺寸')
      if (needs(y)) {
        if (codec === 3) undoPrediction(buffer, width, 1, depth)
        if (write(y, buffer) === false) throw stop
      }
      y++
    }
  }
  try {
    // Bound work between cancellation points even on very compressible input.
    for (let p = data; p < end; p += 16384) {
      const n = Math.min(16384, end - p)
      const b = await readRange(source, p, n, signal)
      check(inflater.push(b, p + n === end) && !inflater.err, 'ZIP 通道损坏')
      check(!inflater.ended || (p + n === end && !inflater.strm.avail_in), 'ZIP 通道末尾有额外数据')
      await tick(y)
    }
    check(inflater.ended && !fill && y === rows, 'ZIP 通道长度与文件头不符')
  } catch (e) {
    if (e !== stop) throw e
  }
}

async function zipRows(row, items, tick) {
  let k = 0
  await scanZip(
    row,
    (y) => items[k].i === y,
    (y, b) => {
      items[k++].write(b, 0)
      return k < items.length
    },
    () => tick(k),
  )
  check(k === items.length, 'ZIP 通道缺少所选行')
}

// Items must be sorted and unique. write() consumes the row immediately.
// left/right denote byte offsets, including any partially covered bitmap
// bytes. A raw reader need not touch bytes to either side of this range.
export async function readRows(row, items, left, right, progress) {
  if (!items.length) return
  const { source, codec, rowBytes, counts, stride, rows, signal, psb } = row
  check(left >= 0 && left < right && right <= rowBytes, '通道选区超出边界')
  let last = -1
  for (const { i } of items) {
    check(Number.isInteger(i) && i > last && i < rows, '通道行索引无效')
    last = i
  }
  const tick = stepper(signal, progress, items.length)
  if (codec >= 2) await zipRows(row, items, tick)
  else {
    const get = pageReader(source, signal, rowBytes < 16384 ? 65536 : 0)
    for (let j = 0; j < items.length; j++) {
      const { i, write } = items[j],
        p = row.offset(i)
      if (codec === 0) write(await get(p + left, right - left), left)
      else {
        const n = row.count(i)
        const payload = await get(p, n)
        const span = counts.subarray(i * stride, (i + 1) * stride)
        write(unpackRows({ counts: span, payload }, rowBytes, 1, psb), 0)
      }
      if ((j & 15) === 15) await tick(j)
    }
  }
  await tick(items.length)
}
