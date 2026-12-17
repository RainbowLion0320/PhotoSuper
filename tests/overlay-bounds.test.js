import test from 'node:test'
import assert from 'node:assert/strict'
import { overlayDocument } from './overlay-bounds.js'
import { applyOperation, saveDocument, renderDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { compareCanvases } from '../core/difference.js'

function checkBounds(d, sourcePaintBounds) {
  const [base, layer] = d.layers
  const actual = renderDocument({ ...d, recompose: true })
  const at = (bounds) => renderDocument({
    ...d, layers: [base, { ...layer, sourcePaintBounds: bounds }], recompose: true,
  })
  assert.equal(compareCanvases(actual, at(sourcePaintBounds)).max, 0)
  const fullLayer = { x: layer.left, y: layer.top, w: layer.canvas.width, h: layer.canvas.height }
  assert.ok(compareCanvases(actual, at(fullLayer)).max > 2)
}

test('gradient overlay bounds use the 50 percent contour before clipping or reducing opacity', () => {
  for (const depth of [8, 16, 32])
    for (const kind of ['threshold', 'fringe', 'mask', 'opacity']) {
      const d = overlayDocument({ depth, kind })
      checkBounds(d, { x: 19, y: 23, w: 65, h: depth === 32 ? 49 : 43 })
    }
})

test('faint or unaligned overlays fall back to the page and partial renders retain the full anchor', () => {
  for (const depth of [8, 16, 32])
    for (const settings of [{ kind: 'low' }, { kind: 'lowmask' }, { kind: 'fringe', align: false }]) {
      const d = overlayDocument({ ...settings, depth, style: 'radial' })
      const page = { x: 0, y: 0, w: d.width, h: d.height }
      if (settings.align === false) {
        const full = renderDocument(d)
        const [base, layer] = d.layers
        assert.equal(compareCanvases(full, renderDocument({
          ...d, layers: [base, { ...layer, sourcePaintBounds: { x: 2, y: 3, w: 21, h: 32 } }],
        })).max, 0)
      } else checkBounds(d, page)
    }
})

test('local cached bounds follow moves, preserved layers and PSD to PSB edits', () => {
  const d = overlayDocument({ kind: 'thin', style: 'radial' })
  const id = d.layers[1].id
  checkBounds(d, { x: 19, y: 23, w: 65, h: 43 })
  applyOperation(d, { op: 'move', id, x: 3, y: 21 })
  const box = { x: 9, y: 27, w: 65, h: 43 }
  checkBounds(d, box)
  const first = verifySaved(d, saveDocument(d))
  checkBounds(first, box)
  applyOperation(first, { op: 'effect', id, kind: 'gradientOverlay', scale: 0.83, angle: 25 })
  const next = verifySaved(first, saveDocument(first, { psb: true }))
  checkBounds(next, box)
  assert.equal(next.layers[1].effects.gradientOverlay[0].angle, 25)
})
