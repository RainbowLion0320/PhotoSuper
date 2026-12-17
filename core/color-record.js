import helpers from 'ag-psd/dist/helpers.js'
import { genericCmyk } from './generic-cmyk.js'
import { resources, replaceResources } from './resources.js'
import { scanPSD } from './preserve.js'
import { check } from './surface.js'
import { iccFile, profileOf, profileDetails, fallbackProfile, renderProfile } from './color-profile.js'
import { colorTransform } from './color-engine.js'
import { photoshopWord } from './precision-word.js'

export function readColorProfile(doc, bytes, scan, warn) {
  if (!scan) return
  try {
    const all = resources(bytes, scan).filter((x) => x.standard)
    const profiles = all.filter((x) => x.id === 1039),
      untagged = all.filter((x) => x.id === 1041)
    if (profiles.length > 1 || untagged.length > 1) doc.profileProtected = true
    check(!doc.profileProtected, '存在重复的颜色配置记录')
    doc.untagged = !!untagged[0]?.payload[0]
    if (!profiles.length) return
    doc.profile = iccFile(profiles[0].payload)
    const mode = doc.mode === 'Indexed' ? 'RGB' : doc.mode === 'Duotone' ? 'Grayscale' : doc.mode
    check(doc.profile.mode === mode, 'ICC 颜色空间和文档模式不一致')
    check(!doc.untagged, '原稿同时包含 ICC 和无配置标记')
    if (mode === 'CMYK' && doc.profile.canInput) {
      const codec = inkCodec(doc)
      if (!codec?.encode) warn('嵌入的 CMYK 配置只可用于预览。新像素将按通用分色模型写入。')
    }
  } catch (e) {
    doc.profileIssue = e.message
    warn('已保留原始 ICC 资源，当前预览不使用该配置。' + e.message)
  }
}
export function describeProfile(doc) {
  const state = doc.profileIssue
    ? 'preserved'
    : doc.untagged
      ? 'untagged'
      : doc.profile
        ? 'embedded'
        : 'missing'
  return {
    state,
    embedded: profileDetails(doc.profile),
    ...(doc.workingProfile && !doc.profile && doc.mode === 'CMYK'
      ? { working: profileDetails(doc.workingProfile) }
      : {}),
    issue: doc.profileIssue,
    assumed:
      !doc.profile && !doc.profileIssue && doc.mode !== 'CMYK' ? fallbackProfile(doc.mode)?.id : undefined,
  }
}
// Update only an existing, plain Photoshop ICC field. An unfamiliar XMP
// encoding, qualifier or namespace is left untouched.
export function profileXmp(bytes, name) {
  if (!bytes || bytes.length > 8 * 1024 * 1024) return
  let xml
  try {
    xml = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return
  }
  if (!/xmlns:photoshop\s*=\s*["']http:\/\/ns.adobe.com\/photoshop\/1\.0\/["']/.test(xml)) return
  const escaped = name
    ?.replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
  const next = xml
    .replace(/<photoshop:ICCProfile>[^<]*<\/photoshop:ICCProfile>/g, () =>
      escaped ? '<photoshop:ICCProfile>' + escaped + '</photoshop:ICCProfile>' : '',
    )
    .replace(/\sphotoshop:ICCProfile\s*=\s*("[^"]*"|'[^']*')/g, () =>
      escaped ? ' photoshop:ICCProfile="' + escaped + '"' : '',
    )
  if (next !== xml) return new TextEncoder().encode(next)
}
export function saveColorProfile(doc, bytes) {
  if (!doc.profileChanged) return bytes
  const scan = scanPSD(bytes),
    all = resources(bytes, scan)
  const changes = new Map([
    [1039, doc.profile?.bytes],
    [1041, doc.untagged ? Uint8Array.of(1) : null],
  ])
  const xmp = all.filter((r) => r.standard && r.id === 1060)
  if (xmp.length === 1) {
    const value = profileXmp(xmp[0].payload, doc.profile?.name)
    if (value) changes.set(1060, value)
  }
  return replaceResources(bytes, scan, changes)
}

const codecs = new WeakMap()
export function inkCodec(doc) {
  const source = renderProfile(doc)
  if (doc.mode !== 'CMYK' || source?.mode !== 'CMYK' || doc.profileIssue || !source.canInput) return
  const variant = doc.inkOutput || source
  if (codecs.has(variant)) return codecs.get(variant)
  const srgb = profileOf('srgb')
  const options = { bytes: 2, intent: source.canOutput ? 'relative' : 'perceptual' }
  const forward = colorTransform(source, srgb, options)
  const reverse = source.canOutput ? colorTransform(srgb, source, { ...options, ...doc.inkOutput }) : null
  const input = (v) => Math.min(65535, Math.max(0, Math.round(v * 65535)))
  const decode = (c, m, y, k, out) => {
    forward.pixel(input(c), input(m), input(y), input(k), out)
    for (let i = 0; i < 3; i++) out[i] /= 257
  }
  const encode =
    reverse &&
    ((r, g, b, out) => {
      reverse.pixel(input(r), input(g), input(b), 0, out)
      for (let i = 0; i < 4; i++) out[i] /= 65535
    })
  const codec = { decode, encode }
  codecs.set(variant, codec)
  return codec
}
// ag-psd calls these helpers synchronously for the inverted layer and
// composite plates. Restore them in a finally block before any I/O.
export function withInkCodec(doc, fn) {
  const codec = inkCodec(doc)
  if (!codec && doc.mode !== 'CMYK') return fn()
  const { cmykToRgbValues, rgbToCmykValues } = helpers
  try {
    if (codec) helpers.cmykToRgbValues = codec.decode
    const encode = codec?.encode ?? genericCmyk
    // This conversion handles newly encoded RGB paint. Existing device
    // planes are copied by the preservation writer, without this transform.
    helpers.rgbToCmykValues = doc.depth === 16
      ? (r, g, b, out) => {
          encode(r, g, b, out)
          for (let i = 0; i < 4; i++)
            out[i] = 1 - photoshopWord(Math.round((1 - Math.max(0, Math.min(1, out[i]))) * 65535)) / 65535
        }
      : encode
    return fn()
  } finally {
    helpers.cmykToRgbValues = cmykToRgbValues
    helpers.rgbToCmykValues = rgbToCmykValues
  }
}
