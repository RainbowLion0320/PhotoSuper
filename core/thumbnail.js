import { decodeJpeg, encodeJpeg } from './jpeg-codec.js'
import { be16, be32, view, replaceResources, resources } from './resources.js'
import { check, surface } from './surface.js'
import { concatBytes } from './channel-bytes.js'
import { processCodec } from './process-pixels.js'
import { displayCanvas } from './color-view.js'
import { encodeLinear } from './precision.js'

// Adobe image resources 1036 (RGB) and 1033 (legacy BGR).
// A malformed optional preview must never prevent opening the document.
export const thumbIds = [1036, 1033]
const swap = (data) => {
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]
    data[i] = data[i + 2]
    data[i + 2] = r
  }
}
export function readThumbnail(bytes, id = 1036) {
  check(thumbIds.includes(id) && bytes.length >= 28, '缩略图记录不完整')
  const v = view(bytes),
    width = v.getUint32(4),
    height = v.getUint32(8),
    size = v.getUint32(20)
  check(
    width &&
      height &&
      width * height <= 1024 * 1024 &&
      Math.max(width, height) <= 4096 &&
      v.getUint32(0) === 1 &&
      v.getUint16(24) === 24 &&
      v.getUint16(26) === 1 &&
      size &&
      size <= 4 * 1024 * 1024 &&
      28 + size <= bytes.length,
    '缩略图格式或大小无效',
  )
  const image = decodeJpeg(bytes.subarray(28, 28 + size), -1, { width, height })
  check(image.channels === 1 || image.channels === 3, '缩略图颜色通道无效')
  const data = new Uint8Array(width * height * 4)
  for (let k = 0, j = 0; k < data.length; k += 4) {
    if (image.channels === 1) data[k] = data[k + 1] = data[k + 2] = image.data[j++]
    else {
      data[k] = image.data[j++]
      data[k + 1] = image.data[j++]
      data[k + 2] = image.data[j++]
    }
    data[k + 3] = 255
  }
  if (id === 1033) swap(data)
  return { data, width, height }
}
export function thumbnailBytes({ data, width, height }, id = 1036) {
  const stride = (width * 3 + 3) & ~3
  if (id === 1033) swap((data = data.slice()))
  const rgb = new Uint8Array(width * height * 3)
  for (let i = 0, j = 0; j < rgb.length; i += 4) {
    rgb[j++] = data[i]
    rgb[j++] = data[i + 1]
    rgb[j++] = data[i + 2]
  }
  const result = encodeJpeg({ data: rgb, width, height }, { quality: 86 })
  return concatBytes([
    be32(1),
    be32(width),
    be32(height),
    be32(stride),
    be32(stride * height),
    be32(result.length),
    be16(24),
    be16(1),
    result,
  ])
}

// Only sample the rendered composite. Transparent RGB must never leak
// through the JPEG. Process plates arrive already matted on paper.
export function thumbnailPixels(doc, pixels, limit = 160) {
  const { data, width: w, height: h, process } = pixels
  const scale = Math.min(1, limit / Math.max(w, h))
  const width = Math.max(1, Math.round(w * scale)),
    height = Math.max(1, Math.round(h * scale))
  const canvas = surface(width, height),
    ctx = canvas.getContext('2d')
  const result = ctx.createImageData(width, height)
  const sx = w / width,
    sy = h / height
  const nx = Math.min(8, Math.ceil(sx)),
    ny = Math.min(8, Math.ceil(sy))
  const codec = process && processCodec(doc)
  const max = data.BYTES_PER_ELEMENT === 4 ? 1 : data.BYTES_PER_ELEMENT === 2 ? 65535 : 255
  const rgb = [0, 0, 0],
    v = new Float64Array(4)
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      v.fill(0)
      for (let j = 0; j < ny; j++) {
        const offset = Math.floor((y + (j + 0.5) / ny) * sy) * w
        for (let k = 0; k < nx; k++) {
          const n = offset + Math.floor((x + (k + 0.5) / nx) * sx)
          if (process) {
            for (let c = 0; c < process.length; c++) v[c] += 1 - process[c][n] / max
          } else {
            const alpha = Math.min(1, Math.max(0, data[n * 4 + 3] / max))
            for (let c = 0; c < 3; c++) v[c] += 1 - alpha + (alpha * data[n * 4 + c]) / max
          }
        }
      }
      for (let c = 0; c < 4; c++) v[c] /= nx * ny
      if (codec) codec.decode(v[0], v[1], v[2], v[3], rgb)
      for (let c = 0; c < 3; c++) {
        result.data[i + c] = codec ? rgb[c] : (max === 1 ? encodeLinear(v[c]) : v[c]) * 255
      }
      result.data[i + 3] = 255
    }
  }
  if (codec) return result
  ctx.putImageData(result, 0, 0)
  try {
    return displayCanvas(doc, canvas).getContext('2d').getImageData(0, 0, width, height)
  } catch {
    // An unsupported display profile need not prevent saving the layers.
    return result
  }
}

// Do not add a preview to a document that never included one. Respect
// explicit metadata removal, non-Adobe records and unchanged composites.
export function refreshThumbnail(doc, bytes, pixels, scanPSD) {
  if (!doc.original || !doc.layersChanged || doc.metadataSource?.size) return bytes
  const v = view(bytes)
  const pos = 30 + v.getUint32(26)
  const scope = { resources: pos, layerMask: pos + 4 + v.getUint32(pos) }
  const found = resources(bytes, scope).filter((r) => r.standard && thumbIds.includes(r.id))
  if (!found.length || new Set(found.map((r) => r.id)).size < found.length) return bytes
  if (!doc.pageTransformed && !doc.profileChanged) {
    const before = doc.original.subarray(scanPSD(doc.original).composite)
    const after = bytes.subarray(scanPSD(bytes).composite)
    if (before.length === after.length && before.every((n, i) => n === after[i])) return bytes
  }
  const image = thumbnailPixels(doc, pixels)
  return replaceResources(bytes, scope, new Map(found.map(({ id }) => [id, thumbnailBytes(image, id)])))
}
