import '../cli/engine.js'
import { createDocument, applyOperation, saveDocument, openDocument } from '../core/document.js'

function ramp(d, color, axis, blendMode) {
  const id = applyOperation(d, { op: 'rect', x: 0, y: 0, width: d.width, height: d.height, color })
  const layer = d.layers.find((l) => l.id === id)
  layer.blendMode = blendMode
  const ctx = layer.canvas.getContext('2d'),
    im = ctx.getImageData(0, 0, d.width, d.height)
  for (let i = 0, j = 3; j < im.data.length; i++, j += 4)
    im.data[j] = axis === 'x' ? i % d.width : Math.floor(i / d.width)
  ctx.putImageData(im, 0, 0)
  return id
}

export function grouped(first = 'normal', second = 'screen', amount = 254) {
  const d = createDocument(256, 256, '#ff0000')
  const a = ramp(d, '#00ff00', 'x', first),
    b = ramp(d, '#0000ff', 'y', second)
  const id = applyOperation(d, { op: 'group', ids: [a, b], name: 'Pass' })
  applyOperation(d, { op: 'set', id, blendMode: 'pass through', fillOpacity: amount / 255 })
  return d
}

export function opacityLayer(mode, existing = false, explicit) {
  let d = createDocument(256, 256, '#ff0000')
  const id = ramp(d, '#00ffff', 'x', 'normal')
  if (existing) d = openDocument(saveDocument(d))
  applyOperation(d, { op: 'set', id, blendMode: mode, opacity: 88 / 255 })
  if (explicit != null) applyOperation(d, { op: 'blending', id, transparencyShapesLayer: explicit })
  return d
}

export function ties(mode) {
  const d = createDocument(256, 256, '#000000')
  for (let k = 0; k < 2; k++) {
    const id = applyOperation(d, { op: 'rect', x: 0, y: 0, width: 256, height: 256, color: '#ffffff' })
    const l = d.layers.find((l) => l.id === id)
    if (k) l.blendMode = mode
    const ctx = l.canvas.getContext('2d'),
      im = ctx.getImageData(0, 0, 256, 256)
    for (let i = 0; i < 65536; i++) {
      const r = i % 256,
        g = i >> 8,
        b = (7 * r + 79 * g) % 256
      const c = Math.round(0.3 * r + 0.59 * g + 0.11 * b)
      im.data.set(k ? [r, g, b] : [c, c, c], i * 4)
    }
    ctx.putImageData(im, 0, 0)
  }
  return d
}

export function clippedGroup({
  first = 'normal',
  second = 'screen',
  fill = 255,
  mask = false,
  opacity = 255,
  hidden = false,
  clipOpacity = 112,
  blendMode = 'normal',
  adjustment = false,
} = {}) {
  const d = grouped(first, second, fill)
  const id = d.layers.at(-1).id
  if (mask) applyOperation(d, { op: 'mask', id, x: 8, y: 9, width: 235, height: 210 })
  applyOperation(d, { op: 'set', id, opacity: opacity / 255 })
  const clip = applyOperation(d, { op: 'rect', x: 128, y: 0, width: 128, height: 256, color: '#ffcc40' })
  applyOperation(d, {
    op: 'set',
    id: clip,
    clipping: true,
    visible: !hidden,
    opacity: clipOpacity / 255,
    blendMode,
  })
  if (adjustment) {
    applyOperation(d, { op: 'adjustment', kind: 'invert' })
    d.layers.find((l) => l.id === id).children.push(d.layers.pop())
  }
  return d
}
