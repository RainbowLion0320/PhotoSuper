export function unitPixels(v, doc) {
  if (!v) return 0
  const dpi = doc.resolution || 72
  return (
    v.value *
    ({
      Points: dpi / 72,
      Picas: dpi / 6,
      Millimeters: dpi / 25.4,
      Centimeters: dpi / 2.54,
      Inches: dpi,
      Distance: dpi / 72,
    }[v.units] ?? 1)
  )
}

// A unitless entry in strokeStyleLineDashSet is a multiplier of the
// physical stroke width. The phase offset is independent of that list.
export function dashPixels(stroke, doc) {
  const width = unitPixels(stroke?.lineWidth, doc)
  return stroke?.lineDashSet?.map(v => v.units === 'None' ? v.value * width : unitPixels(v, doc))
}
