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
