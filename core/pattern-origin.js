// Photoshop uses Algn plus the layer's fxrp for pattern content.
// Lnkd is also present in older PhotoSuper files. A missing reference
// point means canvas origin, even when a vector path starts elsewhere.
export const patternLinked = (paint) => paint?.align ?? paint?.linked ?? true
const zero = Object.freeze({ x: 0, y: 0 })
export const patternOrigin = (layer, paint) => (patternLinked(paint) ? layer.referencePoint || zero : zero)
export const hasPattern = (layer) =>
  layer.vectorFill?.type === 'pattern' || layer.vectorStroke?.content?.type === 'pattern'
export const fixedPattern = (paint) => paint?.type === 'pattern' && !patternLinked(paint)

// A layer shares fxrp between content and effects. Adding a style must
// preserve the old (implicit zero) anchor of an existing pattern fill.
export const firstEffectOrigin = (layer) =>
  hasPattern(layer) ? { ...zero } : { x: layer.left || 0, y: layer.top || 0 }

// Preview evidence belongs to one placement, never the shared PAT. A
// deliberate change of scale, angle or asset restores normal sampling.
export function legacySampling(doc, layer, paint) {
  const hint = layer.patternSampling
  if (!hint || doc.mode !== 'RGB' || doc.depth !== 8) return
  const current = hint.target === 'fill' ? layer.vectorFill : layer.effects?.patternOverlay
  if (!current || (paint && current !== paint) || current.angle != null) return
  if (hint.target === 'overlay' && (layer.effects?.disabled || current.enabled === false || current.present === false))
    return
  if (hint.target === 'fill' && (current.type !== 'pattern' || layer.vectorMask || layer.vectorStroke?.strokeEnabled))
    return
  if ((current.pattern || current).id === hint.patternId &&
      Math.round(100 * (current.scale ?? 1)) === hint.percent) return hint
}
