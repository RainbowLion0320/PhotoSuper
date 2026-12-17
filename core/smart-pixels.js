// A smart object can be rendered at the same native depth as its child.
// Never round-trip this path through an 8-bit premultiplied display canvas.
import { separatedMode } from './process-pixels.js'
import { deviceComposite } from './component-edit.js'
import { renderPrecise, eachComponentTile } from './compositor.js'
import { pixelsToCanvas } from './field-pixels.js'
import { attachData } from './precision.js'

export function smartCanvas(doc) {
  if (separatedMode(doc)) return deviceComposite(doc)
  if (doc.depth === 16 || doc.depth === 32) return pixelsToCanvas(renderPrecise(doc))
  const { width, height } = doc
  const data = new Uint8ClampedArray(width * height * 4)
  eachComponentTile(
    doc,
    (rgba, b) => {
      for (let y = 0, i = 0; y < b.h; y++) {
        let j = 4 * ((y + b.y) * width + b.x)
        const end = i + 4 * b.w
        for (; i < end; i++, j++) data[j] = Math.round(rgba[i] * 255)
      }
    },
    false,
  )
  const image = { width, height, data }
  return attachData(pixelsToCanvas(image), image)
}
