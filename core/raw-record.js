import { imageDocument, locate, saveDocument } from './document.js'
import { colorModeBlock } from './hdr-header.js'
import { cleanFilename, placeSmart } from './smart.js'
import { extractAsset } from './linked-data.js'
import { hydratePhotoshopPixels } from './precision.js'
import { check, dimensions } from './surface.js'
import { profileOf, sameProfile, sceneProfile } from './color-profile.js'
import { rawProfileId, rawSettings } from './raw-options.js'
import { writeRawXmp } from './raw-xmp.js'
import { originalParts, originalSource } from './raw-source.js'
import { be16, be32, view, signature } from './resources.js'
import { maxSample } from './channel-bytes.js'
import { scanPSD } from './preserve.js'

const stem = (name) =>
  cleanFilename(name)
    .replace(/\.[^.]*$/, '')
    .trim()
    .slice(0, 245) || 'Camera'
function developedPixels(frame, o) {
  const { data, width, height } = frame
  dimensions(width, height)
  check(
    frame.depth === o.depth &&
      o.profile === frame.profile &&
      data.length === width * height * 4 &&
      (o.depth === 8
        ? data instanceof Uint8ClampedArray
        : o.depth === 16
          ? data instanceof Uint16Array
          : data instanceof Float32Array),
    '显影结果与当前参数不匹配',
  )
  const layer = {
    imageData: {
      width,
      height,
      data: o.depth === 8 ? new Uint8Array(data.buffer, data.byteOffset, data.length) : data,
    },
  }
  hydratePhotoshopPixels(layer)
  return layer.canvas
}
const developedProfile = (o) => sceneProfile(profileOf(rawProfileId(o.profile)), o.depth)
function pixelDocument(o, source, canvas) {
  const doc = imageDocument(canvas, stem(source.filename))
  doc.depth = o.depth
  doc.resolution = o.resolution
  doc.profile = developedProfile(o)
  doc.profileChanged = true
  doc.xmpPacket = new TextDecoder().decode(writeRawXmp(o, true))
  return doc
}
const record = (id, data) => [
  signature('8BIM'),
  be16(id),
  be16(0),
  be32(data.length),
  data,
  ...(data.length % 2 ? [Uint8Array.of(0)] : []),
]
const total = (parts) => parts.reduce((n, v) => n + v.length, 0)
function write(target, parts) {
  let offset = 0
  for (const p of parts) {
    target.set(p, offset)
    offset += p.length
  }
  return offset
}
function innerFile(frame, doc, source, o) {
  const { data, width, height, depth } = frame
  const limit = 512 * 1024 * 1024
  const checkSize = (size) => check(size <= limit, '显影对象超过 512 MiB，请缩小输出或降低位深')
  const tag = originalParts(source, o),
    extra = total(tag.parts)
  const count = width * height,
    bytes = count * 3 * (depth / 8)
  checkSize(bytes + extra)
  const max = maxSample(depth)
  let opaque = true
  for (let i = 3; i < data.length; i += 4)
    if (data[i] !== max) {
      opaque = false
      break
    }
  // Rotations and warps may yield transparent borders. Give those a
  // proper layer and transparency channel instead of a fourth colourant.
  if (!opaque) {
    const base = saveDocument({ ...doc, psb: true })
    const { resources, layerMask } = scanPSD(base)
    checkSize(base.length + extra)
    const out = new Uint8Array(base.length + extra)
    write(out, [base.subarray(0, layerMask), ...tag.parts, base.subarray(layerMask)])
    view(out).setUint32(resources, layerMask - resources - 4 + extra)
    tag.seal(out, layerMask + extra, layerMask)
    return out
  }
  // A flat, opaque RGB PSB needs just one planar copy. Build the
  // high-depth planes directly in the destination to bound peak memory.
  const ppi = be32(Math.round(doc.resolution * 65536))
  const resolution = new Uint8Array(16)
  write(resolution, [ppi, be16(1), be16(1), ppi, be16(1), be16(1)])
  const fields = [
    ...record(1005, resolution),
    ...record(1039, doc.profile.bytes),
    ...record(1060, new TextEncoder().encode(doc.xmpPacket)),
  ]
  const resourceLength = total(fields) + extra
  const header = [
    signature('8BPS'),
    be16(2),
    new Uint8Array(6),
    be16(3),
    be32(height),
    be32(width),
    be16(depth),
    be16(3),
    colorModeBlock(depth),
    be32(resourceLength),
  ]
  const layerMask = total(header) + resourceLength
  checkSize(layerMask + 10 + bytes)
  const out = new Uint8Array(layerMask + 10 + bytes),
    v = view(out)
  let offset = write(out, [...header, ...fields, ...tag.parts, be32(0), be32(0), be16(0)])
  for (let c = 0; c < 3; c++) {
    if (depth === 8) for (let i = c; i < data.length; i += 4) out[offset++] = data[i]
    else if (depth === 16) for (let i = c; i < data.length; i += 4, offset += 2) v.setUint16(offset, data[i])
    else for (let i = c; i < data.length; i += 4, offset += 4) v.setFloat32(offset, data[i])
  }
  tag.seal(out, layerMask, layerMask - extra)
  return out
}
export function rawMaterial(frame, settings, source) {
  const o = rawSettings({ ...settings, embedOriginal: true })
  const canvas = developedPixels(frame, o)
  const name = cleanFilename(source.filename)
  const doc = pixelDocument(o, source, canvas)
  const data = innerFile(frame, doc, { ...source, filename: name }, o)
  return { data, filename: stem(name) + '.psb', canvas, resolution: o.resolution }
}
export function developedDocument(frame, settings, source) {
  const o = rawSettings(settings)
  if (!o.embedOriginal) return pixelDocument(o, source, developedPixels(frame, o))
  const material = rawMaterial(frame, o, source)
  const doc = imageDocument(material.canvas, stem(source.filename))
  Object.assign(doc, {
    depth: o.depth,
    resolution: o.resolution,
    profile: developedProfile(o),
    profileChanged: true,
  })
  Object.assign(doc.layers[0], placeSmart(doc, { ...material, op: 'placeSmart', fit: false }))
  return doc
}
export function rawSourceAt(d, id) {
  const source = originalSource(extractAsset(d, locate(d, id).l))
  check(source, '此图层不含可重新显影的 PhotoSuper RAW 原稿')
  return source
}
export function updateDeveloped(d, id, frame, settings, source, scope = 'all', overwrite = false) {
  const old = rawSourceAt(d, id)
  check(old.bytes === source.bytes, '显影期间原稿已改变，请重新打开')
  check(
    !old.modified || overwrite,
    '智能对象的 PSB 已在显影后修改。请提取原稿另开，或确认用显影结果覆盖这些修改',
  )
  check(
    d.mode === 'RGB' &&
      d.depth === frame.depth &&
      (!d.profile ||
        sameProfile(d.profile, developedProfile(frame)) ||
        sameProfile(d.profile, profileOf(rawProfileId(frame.profile)))),
    '请保持智能对象与当前 RGB 文档的位深和颜色配置一致，或另开文档',
  )
  const material = rawMaterial(frame, settings, source)
  return { op: 'replaceSmart', id, scope, ...material }
}
