// Photoshop preserves strokeStyleOpacity as a number but paints solid
// vector strokes at full strength. A constant editable gradient carries
// the actual opacity in both the layer cache and the native live shape.
const solidName = 'PhotoSuper · Solid stroke'
export function strokeForWriter(stroke) {
  if (!stroke) return stroke
  if (stroke.descriptorOpacity != null) return { ...stroke, opacity: stroke.descriptorOpacity }
  const { opacity = 1, content } = stroke
  if (opacity === 1 || content?.type !== 'color') return stroke
  return {
    ...stroke,
    opacity: 1,
    content: {
      type: 'solid',
      name: solidName,
      smoothness: 0,
      style: 'linear',
      interpolationMethod: 'classic',
      angle: 90,
      scale: 1,
      colorStops: [0, 1].map((location) => ({ location, midpoint: 0.5, color: content.color })),
      opacityStops: [0, 1].map((location) => ({ location, midpoint: 0.5, opacity })),
    },
  }
}

function sameStops(stops) {
  return stops?.length === 2 && stops[0].location === 0 && stops[1].location === 1
}

export function strokeFromFile(stroke) {
  const g = stroke.content
  if (
    g?.type === 'solid' &&
    g.name === solidName &&
    (stroke.opacity ?? 1) === 1 &&
    sameStops(g.colorStops) &&
    sameStops(g.opacityStops) &&
    g.opacityStops[0].opacity === g.opacityStops[1].opacity &&
    JSON.stringify(g.colorStops[0].color) === JSON.stringify(g.colorStops[1].color)
  ) {
    return {
      ...stroke,
      opacity: g.opacityStops[0].opacity,
      content: { type: 'color', color: g.colorStops[0].color },
    }
  }
  // Preserve unrelated incoming descriptor values on a geometry edit.
  if (g?.type === 'color' && stroke.opacity < 1)
    return { ...stroke, descriptorOpacity: stroke.opacity, opacity: 1 }
  return stroke
}
