// A six-digit UI swatch and an explicit { screen } request describe sRGB.
// Plain operation hex strings keep their existing working-space meaning.
import { check, color } from './surface.js'
import { profileOf, sameProfile } from './color-profile.js'
import { sourceProfile } from './color-view.js'
import { colorTransform } from './color-engine.js'
import { maxSample, sampleType } from './channel-bytes.js'
import { parseHex, hexColor } from './colors.js'

function transform(doc, forward, values) {
  const srgb = profileOf('srgb')
  const profile = sourceProfile(doc)
  if (doc.depth !== 32 && sameProfile(srgb, profile)) return values
  const to = forward ? profile : srgb
  const from = forward ? srgb : profile
  const tx = colorTransform(from, to, {
    bytes: doc.depth / 8,
    linearOut: forward && doc.depth === 32,
    linearIn: !forward && doc.depth === 32,
  })
  return tx.apply(values)
}

export function screenSamples(doc, hex) {
  const { mode, depth } = doc
  check((mode === 'RGB' || mode === 'Grayscale') && !doc.fixedChannels, '此文档不支持 RGB 通道取色')
  const { r, g, b } = parseHex(color(hex))
  const scale = maxSample(depth) / 255
  const data = sampleType(depth).from([r, g, b], (v) => (depth === 32 ? v * scale : Math.round(v * scale)))
  const channels = Array.from(transform(doc, true, data))
  return { mode, depth, channels }
}

export function screenRGB(doc, channels) {
  const rgb = transform(doc, false, sampleType(doc.depth).from(channels))
  const max = maxSample(doc.depth)
  return Array.from(rgb, (v) => Math.max(0, Math.min(255, Math.round((255 * v) / max))))
}

export function screenHex(doc, channels) {
  const [r, g, b] = screenRGB(doc, channels)
  return hexColor({ r, g, b })
}
