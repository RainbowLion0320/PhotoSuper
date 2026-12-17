import '../cli/engine.js'
import { createDocument, applyOperation as edit } from '../core/document.js'

export function outlineSample({
  position = 'inside',
  strokeOpacity = 1,
  opacity = 1,
  fillOpacity = 1,
  clip = true,
  overlay = true,
  frame = false,
  depth = 8,
  width = 8,
  kind = 'rectangle',
  blendMode = 'normal',
} = {}) {
  const doc = createDocument(128, 128, '#808080', { depth })
  const id = edit(doc, {
    op: 'shape',
    kind,
    x: 24,
    y: 24,
    width: 80,
    height: 80,
    name: 'Shape',
    color: '#cccccc',
    strokeWidth: width,
    strokeColor: '#ff0000',
    position,
    strokeOpacity,
  })
  edit(doc, { op: 'set', id, opacity, fillOpacity, blendMode })
  if (frame) edit(doc, { op: 'effect', id, kind: 'stroke', size: 2, position: 'inside', color: '#ffff00' })
  if (overlay) edit(doc, { op: 'effect', id, kind: 'solidFill', color: '#00ff00', opacity: 0.75 })
  if (clip) {
    const cap = edit(doc, { op: 'rect', x: 64, y: 0, width: 64, height: 128, color: '#0000ff' })
    edit(doc, { op: 'set', id: cap, clipping: true })
  }
  return { doc, id }
}
