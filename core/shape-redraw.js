import { legacyVectorGrid } from './vector-raster.js'
import { shapeOpacityBounds } from './shape-paint.js'

// An audit renders the vector artwork the user could edit. Drop the
// compatibility bitmaps on the view only. User masks and other artwork,
// including placed-object previews, are still part of the document.
export function shapeView(doc) {
  const shapes = { layers: 0, visible: 0, cached: 0 }
  function visit(layers, shown) {
    return layers.map(l => {
      const visible = shown && !l.hidden
      if (l.children) return { ...l, children: visit(l.children, visible) }
      if (!l.vectorFill) return l
      shapes.layers++
      if (visible) shapes.visible++
      if (l.canvas) shapes.cached++
      // Some PSD writers omit the seed. The verified ramp parameters
      // recovered during import still describe this geometry. Never carry
      // a pixel source, or reuse hints after replacing the paint or bitmap.
      function parameters(source) {
        if (!source || source.canvas !== l.canvas || source.fill !== l.vectorFill) return
        const { canvas, ...settings } = source
        return { ...settings, redraw: true }
      }
      const mask = l.mask?.fromVectorData && l.vectorMask?.paths?.length
        ? { ...l.mask, canvas: undefined } : l.mask
      const shape = {
        ...l, mask, canvas: undefined, forceVector: true,
        pageGrain: parameters(l.pageGrain),
        gradientPhase: parameters(l.gradientPhase),
      }
      if (visible && l.effects?.gradientOverlay && l.vectorMask?.paths?.length && legacyVectorGrid(doc))
        shape.overlayBounds = shapeOpacityBounds(doc, shape)
      return shape
    })
  }
  const layers = visit(doc.layers, true)
  return { view: { ...doc, layers, recompose: true }, shapes }
}
