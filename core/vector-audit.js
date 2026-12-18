import { rgb } from './colors.js'
import { patternLinked } from './pattern-origin.js'

// Path coordinates use signed 8.24 fixed point in document-relative units.
const near = (a, b, epsilon = 1e-6) => a === b || Math.abs(a - b) <= epsilon
function sameColor(a, b) {
  if (!a || !b) return !a && !b
  // A monitor swatch can hide a changed separation or a clipped Lab
  // coordinate. Verify the actual descriptor in these spaces.
  for (const axes of ['cmyk', 'lab']) {
    const key = axes[0]
    if (a[key] != null || b[key] != null)
      return Array.from(axes).every((k) => near(a[k], b[k], 1e-8))
  }
  return rgb(a).every((v, i) => near(v, rgb(b)[i], 1 / 255 + 0.000001))
}
const count = (a) => a?.length || 0
// Equal knots alone do not prove the line remains parametric.
function lineDifference(before, after) {
  const a = before.vectorOrigination?.keyDescriptorList ?? []
  const b = after.vectorOrigination?.keyDescriptorList ?? []
  for (const [i, left] of a.entries()) {
    if (left.keyOriginType !== 4 || !left.keyOriginLineStart || !left.keyOriginLineEnd) continue
    const right = b[i]
    if (right?.keyOriginType !== 4) return 'line.' + i
    for (const end of ['Start', 'End']) {
      const key = 'keyOriginLine' + end
      if (!['x', 'y'].every((k) => near(left[key][k], right[key]?.[k]))) return 'line.' + i + '.' + end
      const arrow = 'keyOriginLineArrow' + end
      if (!!left[arrow] !== !!right[arrow]) return 'line.' + i + '.arrow' + end
    }
    for (const field of [
      'Weight',
      'ArrowWidth',
      'ArrowLength',
      'ArrowConcavity',
      'WidthArrowUnitPixels',
      'LengthArrowUnitPixels',
    ]) {
      const key = 'keyOriginLine' + field
      if (
        left[key] != null &&
        !near(left[key], right[key]) &&
        !(field === 'Weight' && !left[key] && right[key] === 1)
      )
        return 'line.' + i + '.' + field
    }
  }
}
export function pathDifference(d, a, b) {
  if (!a || !b) return a === b ? null : 'presence'
  if (!!a.fillStartsWithAllPixels !== !!b.fillStartsWithAllPixels) return 'initialFill'
  if (count(a.paths) !== count(b.paths)) return 'paths'
  const line = lineDifference(a, b)
  if (line) return line
  const limits = [d.width, d.height].map((v) => v / 16777216 + 0.00000001)
  for (const [i, p] of a.paths.entries()) {
    const q = b.paths[i]
    if (
      p.operation !== q.operation ||
      !!p.open !== !!q.open ||
      (p.fillRule || 'even-odd') !== (q.fillRule || 'even-odd')
    )
      return i + '.operation'
    if (p.knots.length !== q.knots.length) return i + '.knots'
    for (const [j, k] of p.knots.entries()) {
      const n = q.knots[j]
      if (!!k.linked !== !!n.linked || k.points.some((v, t) => !near(v, n.points[t], limits[t % 2])))
        return i + '.knots.' + j
    }
  }
  return null
}
function paintDifference(a, b) {
  if (a?.type !== b?.type) return 'type'
  if (!a) return null
  if (a.type === 'color' && !sameColor(a.color, b.color)) return 'color'
  if (a.type === 'pattern') {
    if (a.id !== b.id) return 'patternId'
    if (patternLinked(a) !== patternLinked(b)) return 'patternLinked'
    if (!near(a.phase?.x ?? 0, b.phase?.x ?? 0) || !near(a.phase?.y ?? 0, b.phase?.y ?? 0))
      return 'patternPhase'
  }
  if (a.type === 'solid') {
    for (const k of ['colorStops', 'opacityStops']) {
      if (count(a[k]) !== count(b[k])) return k
      for (const [i, s] of a[k].entries()) {
        const t = b[k][i]
        if (
          !near(s.location, t.location, 1 / 4096) ||
          !near(s.midpoint, t.midpoint, 0.00501) ||
          !near(s.opacity, t.opacity, 0.00501) ||
          (s.type || 'user') !== (t.type || 'user') ||
          !sameColor(s.color, t.color)
        )
          return k + '.' + i
      }
    }
    if ((a.interpolationMethod || 'classic') !== (b.interpolationMethod || 'classic') || a.style !== b.style)
      return 'gradient'
    if (
      !!a.reverse !== !!b.reverse ||
      !!a.dither !== !!b.dither ||
      (a.align !== false) !== (b.align !== false)
    )
      return 'options'
  }
  if (a.type === 'noise') {
    for (const k of ['colorModel', 'randomSeed', 'restrictColors', 'addTransparency'])
      if (a[k] !== b[k]) return k
    if (!near(a.roughness, b.roughness, 1 / 4096)) return 'roughness'
    for (const k of ['min', 'max']) if (a[k].some((v, i) => !near(v, b[k][i], 0.00501))) return k
  }
  if (['solid', 'noise'].includes(a.type)) {
    if (!near(a.offset?.x ?? 0, b.offset?.x ?? 0) || !near(a.offset?.y ?? 0, b.offset?.y ?? 0))
      return 'offset'
    if (!near(a.aspectRatio ?? 1, b.aspectRatio ?? 1)) return 'aspectRatio'
    if (a.type === 'solid' && !near(a.smoothness ?? 1, b.smoothness ?? 1, 1 / 4096)) return 'smoothness'
  }
  if (!near(a.angle ?? 0, b.angle ?? 0) || !near(a.scale ?? 1, b.scale ?? 1, 0.00501)) return 'scale'
  return null
}
export function vectorDifference(d, l, r) {
  if (!l.vectorMask && !r.vectorMask && !l.vectorFill && !r.vectorFill && !l.vectorStroke && !r.vectorStroke)
    return
  const path = pathDifference(d, l.vectorMask, r.vectorMask) || lineDifference(l, r)
  if (path) return 'mask.' + path
  if (!!l.usingAlignedRendering !== !!r.usingAlignedRendering) return 'mask.alignment'
  for (const k of ['invert', 'notLink', 'disable'])
    if (!!l.vectorMask?.[k] !== !!r.vectorMask?.[k]) return 'mask.' + k
  if (
    !near(l.mask?.vectorMaskDensity ?? 1, r.mask?.vectorMaskDensity ?? 1, 1 / 255 + 0.000001) ||
    !near(l.mask?.vectorMaskFeather ?? 0, r.mask?.vectorMaskFeather ?? 0)
  )
    return 'mask.settings'
  const fill = paintDifference(l.vectorFill, r.vectorFill)
  if (fill) return 'fill.' + fill
  const a = l.vectorStroke,
    b = r.vectorStroke
  if (!a || !b) return a === b ? null : 'stroke'
  for (const k of [
    'strokeEnabled',
    'fillEnabled',
    'lineCapType',
    'lineJoinType',
    'lineAlignment',
    'blendMode',
  ])
    if (a[k] !== b[k]) return 'stroke.' + k
  const unit = (s, t) => s?.units === t?.units && near(s?.value, t?.value)
  if (
    !unit(a.lineWidth, b.lineWidth) ||
    !unit(a.lineDashOffset, b.lineDashOffset) ||
    !near(a.opacity ?? 1, b.opacity ?? 1, 0.00501)
  )
    return 'stroke.widthOrOpacity'
  if (
    count(a.lineDashSet) !== count(b.lineDashSet) ||
    a.lineDashSet?.some((v, i) => !unit(v, b.lineDashSet[i]))
  )
    return 'stroke.dashes'
  const paint = paintDifference(a.content, b.content)
  return paint ? 'stroke.' + paint : null
}
