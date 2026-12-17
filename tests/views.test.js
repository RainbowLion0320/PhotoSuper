import test from 'node:test'
import assert from 'node:assert/strict'
import {
  arrangement,
  viewPortion,
  scrollToPoint,
  viewState,
  fitView,
  zoomView,
  matchView,
  visiblePose,
  nextDocument,
} from '../app/view-layout.js'

test('tiling uses every cell exactly once and limits ratios away from zero', () => {
  for (const count of [1, 2, 3, 4, 5, 6])
    for (const layout of ['rows', 'columns', 'tile']) {
      const { cells, columns, rows } = arrangement(count, layout, 0.97, 0.03)
      const occupied = new Set()
      for (const tracks of [columns, rows]) {
        assert(tracks.every((n) => n >= 0.219999))
        assert(Math.abs(tracks.reduce((a, b) => a + b) - 1) < 1e-10)
      }
      assert.equal(cells.length, count)
      for (const { col, row, w, h } of cells) {
        for (let j = row; j < row + h; j++)
          for (let i = col; i < col + w; i++) {
            assert(i < columns.length && j < rows.length)
            assert(!occupied.has(i + ',' + j))
            occupied.add(i + ',' + j)
          }
      }
      assert.equal(occupied.size, columns.length * rows.length)
    }
  assert.throws(() => arrangement(7))
})
test('zoom anchor, normalized cross-document pan and matching one property at a time', () => {
  const a = { width: 600, height: 400 },
    b = { width: 300, height: 800 }
  const u = viewState({}),
    v = viewState({})
  fitView(u, a, 686, 482)
  assert.deepEqual(visiblePose(u, a, 686, 482), { x: 43, y: 41, w: 600, h: 400 })
  zoomView(u, 3, 150, -40)
  assert.deepEqual([u.dx, u.dy], [-300, 80])
  v.dx = 12
  v.dy = 24
  matchView(u, a, v, b, 'zoom')
  assert.deepEqual([v.dx, v.dy, v.zoom], [36, 72, 3])
  zoomView(v, 1)
  matchView(u, a, v, b, 'position')
  assert(Math.abs(v.dx + 50) < 1e-9)
  assert(Math.abs(v.dy - 160 / 3) < 1e-9)
  assert.equal(v.zoom, 1)
  matchView(u, a, v, b)
  assert.deepEqual([v.dx, v.dy, v.zoom], [-150, 160, 3])
  assert.equal(nextDocument([1, 2, 3], 1, -1), 3)
  assert.equal(nextDocument([1, 2, 3], 3, 1), 1)
})

test('overview points map to the same document centre at every zoom', () => {
  const doc = { width: 1000, height: 500 },
    thumb = viewState({}),
    p = viewState({})
  const rect = { width: 286, height: 182 },
    stage = { width: 101, height: 62 }
  fitView(thumb, doc, rect.width, rect.height)
  for (const zoom of [0.2, 1, 8, 24]) {
    p.zoom = zoom
    scrollToPoint(p, thumb, doc, rect, 159, 74)
    const frame = viewPortion(p, stage, thumb, doc, rect)
    assert(Math.abs(frame.x + frame.w / 2 - 159) < 1e-6)
    assert(Math.abs(frame.y + frame.h / 2 - 74) < 1e-6)
    assert.equal(p.fitting, false)
  }
})

import { differencePixels } from '../app/view-difference.js'
test('difference is zero over the same translucent pixel and sees alpha over both backgrounds', () => {
  const a = new Uint8ClampedArray([127, 1, 98, 112, 255, 0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 255])
  const b = new Uint8ClampedArray([127, 1, 98, 112, 0, 0, 0, 0, 0, 0, 0, 150, 255, 255, 255, 112])
  assert.deepEqual(differencePixels(a, b), { count: 2, peak: 143 })
  assert.deepEqual(Array.from(a), [0, 0, 0, 255, 0, 0, 0, 0, 105, 105, 105, 255, 143, 143, 143, 255])
})
