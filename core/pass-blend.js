import { clamp01, fill8, makeBlend, processBlend, usesBlendFill } from './blend.js'

// The backdrop is admitted only through the child's share of the
// folder. Compute its contribution before mixing the previous children.
// Rounding the complementary weight would flip half-way comparisons in
// Lighter / Darker Color when the luminosities are close.
function passByte(group, backdrop, src, mask, layer, blend, special, tmp) {
  const shape = layer.transparencyShapesLayer !== false
  const fill = layer.fillOpacity ?? 1, opacity = layer.opacity ?? 1
  const strength = Math.round(255 * fill * opacity)
  const under = [0, 0, 0]
  for (let i = 0, j = 0; i < src.length; i += 4, j++) {
    const m = mask ? mask[j] : 1
    const intrinsic = src[i + 3]
    const s = special
      ? Math.round(255 * fill * (shape ? 1 : intrinsic))
      : Math.round(strength * intrinsic * m)
    if (!s) continue
    const fade = special ? Math.round(255 * opacity * m * (shape ? intrinsic : 1)) : 255
    if (!fade) continue
    const d = Math.round(group[i + 3] * 255)
    const alpha = d + Math.round(((255 - d) * s) / 255)
    const admitted = Math.round(((255 - d) * Math.round(s * backdrop[i + 3])) / 255)
    const visible = d + admitted
    const weight = visible ? Math.round((255 * admitted) / visible) : 0
    for (let k = 0; k < 3; k++)
      under[k] = Math.round(group[i + k] * (255 - weight) + backdrop[i + k] * weight) / 255
    if (!special) blend(tmp, under[0], under[1], under[2], src[i], src[i + 1], src[i + 2], 1)

    const total = visible + Math.round(((255 - visible) * s) / 255)
    const exposed = Math.round((255 * (total - visible)) / total)
    const overlap = Math.round((255 * s) / alpha)
    const added = Math.round((fade * alpha) / 255)
    const result = Math.round(((255 - fade) * d) / 255) + added
    const t = result ? Math.round((255 * added) / result) : 0
    for (let k = 0; k < 3; k++) {
      // Fill-sensitive modes scale their source by the new share of
      // the group, then fade the completed state by shape and opacity.
      const paint = special
        ? fill8(layer.blendMode, Math.round(255 * under[k]), Math.round(255 * src[i + k]), overlap)
        : Math.round(under[k] * (255 - overlap) + tmp[k] * overlap)
      const color = Math.round((paint * (255 - exposed)) / 255 + src[i + k] * exposed) / 255
      group[i + k] = Math.round(group[i + k] * (255 - t) + color * t) / 255
    }
    group[i + 3] = result / 255
  }
}

// A clipped pass-through folder or one with reduced Fill has its own
// coverage. A child's blend sees the folder plus the part of the parent
// backdrop exposed by this child. Normal source-over needs no correction.
export function passBlend(group, backdrop, src, layer, box, mask) {
  const mode = layer.blendMode
  const blend = (box.ink ? processBlend : makeBlend)(mode, 1, true, box.depth)
  if (!blend) return false
  const special = usesBlendFill(mode)
  const shape = special && layer.transparencyShapesLayer !== false
  const fill = layer.fillOpacity ?? 1,
    opacity = layer.opacity ?? 1
  const tmp = [0, 0, 0, 0]
  if (box.depth === 8 && !box.ink) {
    passByte(group, backdrop, src, mask, layer, blend, special, tmp)
    return true
  }
  const clip = box.linear ? (n) => n : clamp01
  for (let i = 0, j = 0; i < src.length; i += 4, j++) {
    const coverage = src[i + 3] * (mask ? mask[j] : 1)
    if (!coverage || !fill || !opacity) continue
    const amount = special ? fill * (shape ? 1 : coverage) : fill * coverage * opacity
    const mix = special ? opacity * (shape ? coverage : 1) : 1
    const saved = group[i + 3]
    const alpha = saved + (1 - saved) * amount
    const under = (1 - saved) * amount * backdrop[i + 3]
    const visible = saved + under
    const total = visible + (1 - visible) * amount
    if (!total) continue
    const old = 1 - mix
    const resultAlpha = saved * old + alpha * mix
    if (!resultAlpha) continue
    const u = visible ? saved / visible : 0
    const v = visible ? under / visible : 0
    const r = group[i] * u + backdrop[i] * v
    const g = group[i + 1] * u + backdrop[i + 1] * v
    const b = group[i + 2] * u + backdrop[i + 2] * v
    const black = box.ink ? group.black[j] * u + backdrop.black[j] * v : 0
    blend(tmp, r, g, b, src[i], src[i + 1], src[i + 2], 1, black, box.ink ? src.black[j] : 0)

    const f = mix / (resultAlpha * total)
    const w0 = (saved * old) / resultAlpha
    const w1 = f * visible * saved * (1 - amount)
    const w2 = f * amount * alpha * (1 - visible)
    const w3 = f * amount * visible
    group[i] = clip(group[i] * w0 + r * w1 + src[i] * w2 + tmp[0] * w3)
    group[i + 1] = clip(group[i + 1] * w0 + g * w1 + src[i + 1] * w2 + tmp[1] * w3)
    group[i + 2] = clip(group[i + 2] * w0 + b * w1 + src[i + 2] * w2 + tmp[2] * w3)
    if (box.ink) group.black[j] = clip(group.black[j] * w0 + black * w1 + src.black[j] * w2 + tmp[3] * w3)
    group[i + 3] = resultAlpha
  }
  return true
}
