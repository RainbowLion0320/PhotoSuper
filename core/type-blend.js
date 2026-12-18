import { profileTags } from './color-profile.js'
import { curveTables, trc } from './color-trc.js'
import { toLinear } from './colors.js'
import { needsTypeStory } from './type-kern.js'
import { mixTypeLevel, nativeTypeLight } from './type-light.js'

// A few writers unpremultiply an 8-bit type stencil with a float32
// reciprocal and then truncate. Even fully saturated ink can come back
// as 254 on an edge. Require the complete channel to follow that rule,
// including an opaque reference and at least two distinct affected alphas.
const stencilMasks = new WeakMap()
function saturatedChannels(data) {
  let possible = 7, opaque = false
  const affected = new Set()
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]
    if (!a) continue
    if (a === 255) opaque = true
    const v = Math.floor(Math.fround(Math.fround(255 / a) * a))
    if (v === 254) affected.add(a)
    for (let k = 0; k < 3; k++) if (data[i + k] !== v) possible &= ~(1 << k)
    if (!possible) return 0
  }
  return opaque && affected.size >= 2 ? possible : 0
}
export function restoreTextPrimaries(text, raw, src) {
  const data = raw?.data
  if (!src || data?.BYTES_PER_ELEMENT !== 1) return
  if (!stencilMasks.has(data)) stencilMasks.set(data, saturatedChannels(data))
  const mask = stencilMasks.get(data)
  if (!mask) return
  const ink = text.style?.fillColor || text.styleRuns?.[0]?.style?.fillColor
  for (const [k, key] of ['r', 'g', 'b'].entries()) {
    if (!(mask & (1 << k)) || ink?.[key] !== 255) continue
    for (let i = 0; i < src.length; i += 4) if (src[i + 3]) src[i + k] = 1
  }
}

// Text anti-alias coverage is interpolated on a 1.45 power scale in
// 8/16-bit RGB documents with a live document text engine. The layer's
// actual pixels are never rewritten. Interpret v2/v4 matrix profile curves
// (ICC.1:2022 curv and para), including nonuniform per-channel tables.
const max = 32768
const tables = new Map([
  [1.45, { 8: new WeakMap(), 16: new WeakMap() }],
  [1.1, { 8: new WeakMap(), 16: new WeakMap() }],
])
const fallback = {}
function getTables(profile, gamma = 1.45, depth = 8) {
  const cache = tables.get(gamma)?.[depth]
  if (!cache) return
  const key = profile?.bytes || fallback
  if (cache.has(key)) return cache.get(key)
  let table
  const transfer = (bytes) => {
    const measured = gamma === 1.45 && nativeTypeLight(bytes, depth)
    return measured || curveTables(bytes ? trc(bytes) : toLinear, gamma)
  }
  if (!profile) {
    table = new Array(3).fill(transfer())
  } else if (profile.matrix && profile.bytes) {
    const tags = profileTags(profile.bytes)
    const channels = new Map()
    const lut = ['rTRC', 'gTRC', 'bTRC'].map((name) => {
      const bytes = tags.get(name)
      if (!bytes) return
      if (!channels.has(bytes.byteOffset)) channels.set(bytes.byteOffset, transfer(bytes))
      return channels.get(bytes.byteOffset)
    })
    if (lut.every(Boolean)) table = lut
  }
  cache.set(key, table)
  return table
}
function storyIn(layers) {
  return layers?.some((l) => needsTypeStory(l.text) || storyIn(l.children))
}
const edges = ['left', 'top', 'right', 'bottom']
function liveType(layer) {
  const t = layer.text
  if (!t || t.antiAlias === 'platform') return false
  if (!needsTypeStory(t) && (layer.legacyType || t.index === -1)) return false
  if (!t.warp?.style || t.warp.style === 'none') return true
  if (t.composedWarpBounds && (!t.bounds || !t.boundingBox)) {
    // TySh stores single precision. Txt2 serializes decimal strings.
    return edges.every((k) => Math.abs(t[k] - Math.fround(t.composedWarpBounds[k])) <= 1)
  }
  // Native warped text retains separate layout and ink rectangles.
  // Photoshop uses ordinary blending for a synthesized warp cache or
  // when its trailing TySh rectangle no longer matches the layout.
  return (
    edges.every((k) => Math.abs(t[k] - t.bounds?.[k]?.value) <= 1) &&
    edges.some((k) => Math.abs(t[k] - t.boundingBox?.[k]?.value) > 0.01)
  )
}
export function textColors(doc, layer) {
  if (doc.mode !== 'RGB' || doc.depth === 32 || !liveType(layer)) return
  // New files receive a modern shared text engine at save time. Use
  // its blend rule on their first render as well as after reopening.
  if (doc.localTextOnly && doc.textGamma == null && !doc.txtCache && !doc.textDocument && !storyIn(doc.layers)) return
  return getTables(doc.profile, doc.textGamma ?? (doc.textDocument?.modern === false ? 0 : 1.45), doc.depth)
}
function at(table, sample) {
  const index = Math.min(max, Math.max(0, sample * max))
  const i = index | 0
  return i === max ? table[max] : table[i] + (index - i) * (table[i + 1] - table[i])
}
export function textMix(curves, channel, bg, fg, t) {
  if (t >= 1) return fg
  if (t <= 0) return bg
  if (curves[channel].scale) return mixTypeLevel(curves[channel], bg, fg, t)
  if (bg === fg) return fg
  const { input, output } = curves[channel]
  const a = at(input, bg)
  return at(output, a + (at(input, fg) - a) * t)
}

// A user's Photoshop text blending preference isn't reliably carried in
// the file. Infer only a document setting from high-contrast, flat, opaque
// patches in the original image. A subsequent edit always uses its own
// pixels and background. Never fit individual colors or copy the preview.
export function readTextGamma(doc, layers, refresh = []) {
  if (
    doc.mode !== 'RGB' ||
    (doc.depth !== 8 && doc.depth !== 16) ||
    !doc.composite ||
    (!doc.textDocument && !doc.localTextOnly) ||
    doc.versionInfo?.hasRealMergedData === false
  )
    return
  const gamma = [0, 1.1, 1.45],
    regular = [0, 0, 0],
    special = []
  const curves = gamma.map((x) => getTables(doc.profile, x, doc.depth))
  if (!curves[1] || !curves[2]) return
  let budget = 8
  const context = doc.composite.getContext('2d')
  for (const l of layers) {
    if (!budget && special.length >= 8) break
    if (
      !l.canvas ||
      l.hidden ||
      l.clipping ||
      l.mask ||
      l.effects ||
      l.vectorMask ||
      l.opacity !== 1 ||
      (l.fillOpacity ?? 1) !== 1 ||
      l.blendMode !== 'normal' ||
      !l.text ||
      l.text.index === -1 ||
      l.text.antiAlias === 'platform'
    )
      continue
    // A merged image can reflect a transient Photoshop edit that changes
    // blending at the next open. Neither oldText nor warped type should
    // decide the document preference used by other layers.
    const separate = l.legacyType || (l.text.warp?.style && l.text.warp.style !== 'none')
    if (
      separate
        ? special.length >= 8
        : doc.depth !== 8 || !budget || regular[0] + regular[1] + regular[2] >= 256
    )
      continue
    const x = Math.max(0, l.left),
      y = Math.max(0, l.top)
    const w = Math.min(256, l.canvas.width + l.left - x, doc.width - x),
      h = Math.min(160, l.canvas.height + l.top - y, doc.height - y)
    if (!(w >= 5 && h >= 5)) continue
    const votes = separate ? [0, 0, 0] : regular
    if (separate) special.push({ layer: l, votes })
    else budget--
    const fg = l.canvas.getContext('2d').getImageData(x - l.left, y - l.top, w, h).data
    const page = context.getImageData(x, y, w, h).data
    for (let row = 1; row < h - 1; row++) {
      for (let col = 1; col < w - 1; col++) {
        const p = 4 * (row * w + col),
          a = fg[p + 3]
        if (a < 35 || a > 220 || page[p + 3] !== 255) continue
        let bg = -1,
          match = false
        for (let j = -1; j <= 1 && !match; j++)
          for (let i = -1; i <= 1; i++) {
            const q = p + 4 * (j * w + i)
            if (fg[q + 3] !== 0 || page[q + 3] !== 255) continue
            if (bg < 0) bg = q
            else if (page[bg] === page[q] && page[bg + 1] === page[q + 1] && page[bg + 2] === page[q + 2]) {
              match = true
              break
            }
          }
        if (!match) continue
        let c = 0
        for (let k = 1; k < 3; k++)
          if (Math.abs(fg[p + k] - page[bg + k]) > Math.abs(fg[p + c] - page[bg + c])) c = k
        const start = page[bg + c],
          end = fg[p + c]
        if (Math.abs(end - start) < 90) continue
        let hit = -1
        for (let k = 0; k < 3; k++) {
          const value = k
            ? textMix(curves[k], c, start / 255, end / 255, a / 255) * 255
            : start + ((end - start) * a) / 255
          const delta = Math.abs(value - page[p + c])
          if (delta > 2) continue
          if (hit >= 0) {
            hit = -1
            break
          }
          hit = k
        }
        if (hit >= 0) votes[hit]++
      }
    }
  }
  function decision(votes) {
    const best = Math.max(...votes)
    const total = votes[0] + votes[1] + votes[2]
    if (best >= 24 && best >= total * 0.92) return gamma[votes.indexOf(best)]
  }
  const setting = decision(regular)
  for (const { layer, votes } of special) {
    const stored = decision(votes)
    const expected = liveType(layer) ? (setting ?? (doc.textDocument?.modern ? 1.45 : 0)) : 0
    if (stored != null && stored !== expected) refresh.push(layer.id)
  }
  return setting
}
