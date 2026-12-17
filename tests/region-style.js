// Small enough for a separate full-frame reference render at all depths.
import '../cli/engine.js'
import {
  createDocument as create,
  openDocument as open,
  saveDocument as save,
  applyOperation as edit,
} from '../core/document.js'
import { maskCache } from '../core/shape-paint.js'
import { largeIndex } from '../core/large-index.js'
import { byteSource } from '../core/large-source.js'
import { readWindow, windowTarget } from '../core/large-window.js'
import { returnWindow } from '../core/large-edit.js'
import { addPatterns } from '../core/pattern-tool.js'
import { makePattern } from '../core/pattern-library.js'
export const styleDocument = (what, depth = 8, psb = false) => {
  let d = create(310, 214, '#202836', { depth, psb })
  const id = edit(d, { op: 'rect', name: 'Card', color: '#fc886d', x: 22, y: 18, width: 260, height: 164 })
  let l = d.layers.at(-1)
  if (what.includes('dual') || what.includes('vector')) {
    edit(d, { op: 'vectorMask', id, kind: 'ellipse', x: 22, y: 18, width: 260, height: 164, feather: 1.5 })
    if (what.includes('dual')) {
      l = d.layers.at(-1)
      l.mask = { fromVectorData: true, ...maskCache(d, l) }
      d = open(save(d))
    }
  }
  edit(d, { op: 'mask', id, x: 28, y: 20, width: 231, height: 142 })
  if (what.includes('soft') || what.includes('dual'))
    edit(d, { op: 'maskOptions', id, feather: 2.25, density: 0.85 })
  if (what.includes('fx')) {
    edit(d, { op: 'effect', id, kind: 'dropShadow', size: 5, distance: 19, angle: 145, opacity: 0.8 })
    edit(d, { op: 'effect', id, kind: 'stroke', size: 3, color: '#b0ef57' })
    if (what.includes('group')) {
      let g = edit(d, { op: 'group', ids: [id] })
      edit(d, { op: 'effect', id: g, kind: 'dropShadow', size: 6, distance: 11, opacity: 0.9 })
    }
  }

  if (what.includes('hidden')) edit(d, { op: 'set', id, visible: false })
  if (what.includes('gradient'))
    edit(d, { op: 'effect', id, kind: 'gradientOverlay', angle: 32, opacity: 0.75 })
  if (what.includes('pattern')) {
    addPatterns(d, [
      makePattern(3, 1, new Uint8Array([255, 16, 0, 255, 0, 0, 255, 255, 224, 224, 224, 255]), 'Pattern'),
    ])
    edit(d, {
      op: 'effect',
      id,
      kind: 'patternOverlay',
      patternId: d.patterns[0].id,
      phaseX: 1,
      phaseY: 2,
      opacity: 0.73,
    })
  }
  if (what.includes('board'))
    edit(d, {
      op: 'artboard',
      action: 'fromLayers',
      ids: d.layers.map((l) => l.id),
      name: 'Master',
      x: 0,
      y: 0,
      width: d.width,
      height: d.height,
      background: 'white',
    })
  return save(d)
}
export async function modifyWindow(bytes, channel, x = 80, y = 72) {
  const s = await largeIndex(byteSource(bytes))
  const rec = s.records.find((r) => r.name === 'Card')
  const select = {
    layer: rec.index,
    ...(typeof channel === 'string' ? { mask: channel } : channel != null ? { channel } : {}),
  }
  const t = windowTarget(s, select)
  const w = await readWindow(s, { ...select, region: { x: x - t.x, y: y - t.y, width: 12, height: 10 } })
  const d = open(w.bytes)
  edit(d, { op: 'rect', color: '#000000', x: 0, y: 0, width: 12, height: 10 })
  const result = await returnWindow(s, w, d)
  const b = await result.output.read(0, result.output.size)
  return { s, select, b, result }
}
