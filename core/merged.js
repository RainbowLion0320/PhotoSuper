import { inflateBounded, undoPrediction } from './channel-bytes.js'
import helpers from 'ag-psd/dist/helpers.js'

const checked = (ok, detail) => {
  if (!ok) throw new Error('PSD 专色与额外通道 · ' + detail)
}
export function colorCount(mode) {
  return { 0: 1, 1: 1, 2: 1, 3: 3, 4: 4, 8: 1, 9: 3 }[mode] ?? 0
}

// The PackBits scanline table contains all channels before any of their
// payloads. Channel count changes must therefore rebuild the table as well.
export function compositePlanes(bytes, doc) {
  const { height, width, depth, channels, composite, psb } = doc
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const codec = view.getUint16(composite)
  const list = []
  checked(channels > 0 && channels <= 56, '通道数量无效')
  if (codec === 2 || codec === 3) {
    const size = Math.ceil((width * depth) / 8) * height
    const raw = inflateBounded(bytes.subarray(composite + 2), size * channels)
    for (let i = 0; i < channels; i++) {
      const payload = raw.subarray(i * size, (i + 1) * size)
      if (codec === 3) undoPrediction(payload, width, height, depth)
      list.push({ payload, counts: null })
    }
    // Use raw on rewrite. A single ZIP stream may span multiple channels.
    return { list, codec: 0, trailing: new Uint8Array(0) }
  }
  checked(codec === 0 || codec === 1, '未知的合成图压缩方法')
  const stride = psb ? 4 : 2
  let pos = composite + 2 + (codec === 1 ? height * channels * stride : 0)
  checked(pos <= bytes.length, '行表截断')
  for (let ch = 0; ch < channels; ch++) {
    let length = 0,
      counts = null
    if (codec === 1) {
      const start = composite + 2 + ch * height * stride
      counts = bytes.subarray(start, start + height * stride)
      for (let y = 0; y < height; y++)
        length += psb ? view.getUint32(start + y * stride) : view.getUint16(start + y * stride)
    } else length = height * Math.ceil((width * depth) / 8)
    checked(pos + length <= bytes.length, '通道长度超过文件范围')
    list.push({ counts, payload: bytes.subarray(pos, pos + length) })
    pos += length
  }
  return { list, codec, trailing: bytes.subarray(pos) }
}

export function unpackRows(plane, rowBytes, height, psb = false) {
  if (!plane.counts) return plane.payload
  const { payload, counts } = plane
  const view = new DataView(counts.buffer, counts.byteOffset, counts.byteLength)
  const a = new Uint8Array(rowBytes * height)
  let pos = 0,
    i = 0
  for (let y = 0; y < height; y++) {
    const expected = (y + 1) * rowBytes
    const end = pos + (psb ? view.getUint32(y * 4) : view.getUint16(y * 2))
    checked(end <= payload.length, '压缩行越界')
    while (pos < end) {
      const control = payload[pos++]
      if (control === 128) continue
      if (control < 128) {
        const bytes = control + 1
        checked(pos + bytes <= end && i + bytes <= expected, '压缩行字面值越界')
        a.set(payload.subarray(pos, pos + bytes), i)
        pos += bytes
        i += bytes
      } else {
        const bytes = 257 - control
        checked(pos < end && i + bytes <= expected, '压缩行重复段越界')
        a.fill(payload[pos++], i, i + bytes)
        i += bytes
      }
    }
    checked(i === expected, '展开后的像素行长度不正确')
  }
  return a
}
export function encodePlane(payload, rowBytes, height, psb, codec) {
  if (codec === 0) return { payload, counts: null }
  const a = helpers.writeDataRLEBytes(payload, rowBytes, height, psb)
  const n = height * (psb ? 4 : 2)
  return { payload: a.subarray(n), counts: a.subarray(0, n) }
}
export function assembledPlanes(list, codec) {
  return [
    Uint8Array.of(0, codec),
    ...(codec === 1 ? list.map((p) => p.counts) : []),
    ...list.map((p) => p.payload),
  ]
}

// Auxiliary planes are kept byte for byte when possible. The source's
// transparent preview channel is kept even if an edit makes it fully opaque,
// so existing named alpha / spot resources retain their channel indexing.
export function mergeComposite(src, doc, out, fresh, restore = null) {
  const count = colorCount(doc.mode)
  const base = count + Number(doc.hasMergedAlpha)
  const extra = doc.channels - base
  checked(extra >= 0 && fresh.channels === count + Number(fresh.hasMergedAlpha), '颜色通道数量不匹配')
  if (extra === 0 && !restore)
    return { alpha: fresh.hasMergedAlpha, channels: fresh.channels, parts: [out.subarray(fresh.composite)] }
  checked(doc.width === fresh.width && doc.height === fresh.height, '包含专色时需要同步变换所有通道')
  const original = compositePlanes(src, doc)
  const rendered = compositePlanes(out, fresh)
  const { codec } = original
  const rowBytes = Math.ceil((doc.width * doc.depth) / 8)
  const pack = (raw) => encodePlane(raw, rowBytes, doc.height, doc.psb, codec)
  const list = rendered.list.map((p) =>
    codec === rendered.codec ? p : pack(unpackRows(p, rowBytes, doc.height, doc.psb)),
  )
  if (restore) {
    for (let i = 0; i < count + Number(doc.hasMergedAlpha && fresh.hasMergedAlpha); i++) {
      const old = unpackRows(original.list[i], rowBytes, doc.height, doc.psb)
      const next = unpackRows(rendered.list[i], rowBytes, doc.height, doc.psb)
      const merged = restore(old, next)
      list[i] = merged === old ? original.list[i] : pack(merged)
    }
  }
  const alpha = (doc.hasMergedAlpha && extra > 0) || fresh.hasMergedAlpha
  if (alpha && !fresh.hasMergedAlpha) {
    const plane = new Uint8Array(rowBytes * doc.height)
    if (doc.depth === 32) {
      const words = new DataView(plane.buffer)
      for (let i = 0; i < plane.length; i += 4) words.setFloat32(i, 1)
    } else plane.fill(255)
    list.push(pack(plane))
  }
  list.push(...original.list.slice(base))
  checked(list.length <= 56, '新合成图的通道数量超出限制')
  return { alpha, channels: list.length, parts: [...assembledPlanes(list, codec), original.trailing] }
}
