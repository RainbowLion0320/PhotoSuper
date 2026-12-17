// TIFF 6.0 strips and tiles. The LZW alphabet resets at each segment and
// grows one code earlier than GIF. Never allocate based on a compressed code.
import { check } from './surface.js'
import { view } from './resources.js'
import { inflateBounded } from './channel-bytes.js'
import { encodePlane } from './merged.js'
import { zlibSync } from 'fflate'

export const tiffCompression = { none: 1, lzw: 5, jpeg: 7, zip: 8, packbits: 32773 }
function runDecode(src, n) {
  const dst = new Uint8Array(n)
  let i = 0,
    j = 0
  while (j < n && i < src.length) {
    const code = src[i++]
    if (code === 128) continue
    const count = code < 128 ? code + 1 : 257 - code
    check(j + count <= n, 'TIFF PackBits 段超过预期大小')
    if (code < 128) {
      check(i + count <= src.length, 'TIFF PackBits 字面值截断')
      dst.set(src.subarray(i, i + count), j)
      i += count
    } else {
      check(i < src.length, 'TIFF PackBits 重复段截断')
      dst.fill(src[i++], j, j + count)
    }
    j += count
  }
  check(j === n, 'TIFF PackBits 段长度不足')
  return dst
}
function lzwDecode(src, n) {
  const out = new Uint8Array(n)
  const prefix = new Uint16Array(4096),
    suffix = new Uint8Array(4096),
    sequence = new Uint8Array(4097)
  let at = 0,
    used = 0,
    acc = 0,
    bits = 0,
    next = 258,
    width = 9,
    prev = -1,
    first = 0
  while (at < src.length || bits >= width) {
    while (bits < width && at < src.length) {
      acc = (acc << 8) | src[at++]
      bits += 8
    }
    if (bits < width) break
    const code = (acc >>> (bits -= width)) & ((1 << width) - 1)
    if (code === 257) break
    if (code === 256) {
      next = 258
      width = 9
      prev = -1
      continue
    }
    check(code <= next && !(prev < 0 && code >= 256), 'TIFF LZW 词典索引无效')
    let k = code,
      depth = 0
    if (k === next) {
      sequence[depth++] = first
      k = prev
    }
    while (k >= 258) {
      check(k < next && depth < 4096, 'TIFF LZW 词典链超出范围')
      sequence[depth++] = suffix[k]
      k = prefix[k]
    }
    sequence[depth++] = first = k
    check(used + depth <= n, 'TIFF LZW 解压超过预期')
    while (depth) out[used++] = sequence[--depth]
    if (prev >= 0 && next < 4096) {
      prefix[next] = prev
      suffix[next++] = first
      if (width < 12 && next === (1 << width) - 1) width++
    }
    prev = code
  }
  check(used === n, 'TIFF LZW 数据截断')
  return out
}
function lzwEncode(src) {
  const out = new Uint8Array(Math.ceil(src.length * 1.51) + 16)
  const dict = new Map()
  let acc = 0,
    bits = 0,
    width = 9,
    next = 258,
    size = 0
  const emit = (code) => {
    acc = (acc << width) | code
    bits += width
    while (bits >= 8) out[size++] = acc >>> (bits -= 8)
  }
  emit(256)
  let value = src[0]
  for (let j = 1; j < src.length; j++) {
    const key = (value << 8) | src[j],
      current = dict.get(key)
    if (current != null) {
      value = current
      continue
    }
    emit(value)
    dict.set(key, next++)
    if (next === 4094) {
      emit(256)
      dict.clear()
      width = 9
      next = 258
    } else if (next === 1 << width) width++
    value = src[j]
  }
  emit(value)
  if (next === (1 << width) - 1) width++
  emit(257)
  if (bits) out[size++] = acc << (8 - bits)
  check(size <= out.length, 'TIFF LZW 编码超出容量')
  return out.slice(0, size)
}
export function decodeTiffSegment(input, id, n) {
  check(Number.isSafeInteger(n) && n > 0 && n <= 256 * 1024 * 1024, 'TIFF 分段大小超出范围')
  if (id === 1) {
    check(input.length >= n, 'TIFF 像素数据截断')
    return new Uint8Array(input.subarray(0, n))
  }
  if (id === 5) return lzwDecode(input, n)
  if (id === 8 || id === 32946) return inflateBounded(input, n)
  if (id === 32773) return runDecode(input, n)
  throw new Error('不支持此 TIFF 压缩方式 · ' + id)
}
export function encodeTiffSegment(data, id, rowBytes) {
  if (id === 1) return data
  if (id === 5) return lzwEncode(data)
  if (id === 8 || id === 32946) return zlibSync(data, { level: 6 })
  if (id === 32773) return encodePlane(data, rowBytes, data.length / rowBytes, true, 1).payload
  throw new Error('不支持此 TIFF 压缩方式')
}

// Predictor 3 writes the MSB plane of each row first, independently of the
// sample order of the surrounding TIFF. The delta continues across byte planes.
export function predictTiff(data, predictor, depth, components, width, little, decode) {
  if (predictor === 1) return
  const samples = width * components,
    rowBytes = (samples * depth) / 8
  check(
    (predictor === 2 && (depth === 8 || depth === 16)) || (predictor === 3 && depth === 32),
    'TIFF 预测方式与通道位深不匹配',
  )
  const v = view(data),
    stride = (components * depth) / 8
  const tmp = predictor === 3 ? new Uint8Array(rowBytes) : null
  for (let start = 0; start < data.length; start += rowBytes) {
    const end = start + rowBytes
    if (tmp) {
      const row = data.subarray(start, end)
      if (decode) for (let j = components; j < row.length; j++) row[j] += row[j - components]
      tmp.set(row)
      for (let i = 0; i < samples; i++)
        for (let c = 0; c < 4; c++) {
          const stream = c * samples + i
          const native = 4 * i + (little ? 3 - c : c)
          if (decode) row[native] = tmp[stream]
          else row[stream] = tmp[native]
        }
      if (!decode) for (let j = row.length - 1; j >= components; j--) row[j] -= row[j - components]
    } else if (depth === 8) {
      if (decode) for (let j = start + stride; j < end; j++) data[j] += data[j - stride]
      else for (let j = end - 1; j >= start + stride; j--) data[j] -= data[j - stride]
    } else {
      if (decode)
        for (let j = start + stride; j < end; j += 2)
          v.setUint16(j, v.getUint16(j, little) + v.getUint16(j - stride, little), little)
      else
        for (let j = end - 2; j >= start + stride; j -= 2)
          v.setUint16(j, v.getUint16(j, little) - v.getUint16(j - stride, little), little)
    }
  }
}
