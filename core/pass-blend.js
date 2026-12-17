import { clamp01, makeBlend, processBlend, usesBlendFill } from './blend.js'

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
