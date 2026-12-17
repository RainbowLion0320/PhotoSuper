import { check, surface } from './surface.js'
import { pixelsIn, enclosingBounds } from './geometry-plan.js'

export const contentFits = ['keep', 'stretch', 'contain', 'cover', 'adaptive']
function hasInk(l, b, board) {
  if (!l.canvas) return !l.children
  // Check coarse coverage inside the board, not just the bounds of a
  // transparent paint layer which may include a few small corner marks.
  const side = 48,
    ctx = surface(side, side).getContext('2d')
  ctx.drawImage(l.canvas, board.x - b.left, board.y - b.top, board.width, board.height, 0, 0, side, side)
  const data = ctx.getImageData(0, 0, side, side).data
  let count = 0
  for (let i = 3; i < data.length; i += 4) if (data[i] > 48) count++
  return count > side * side * 0.65
}

export function layoutMapping(d, l, b, r, mode, focusPoint = [0.5, 0.5]) {
  check(
    Array.isArray(focusPoint) &&
      focusPoint.length === 2 &&
      focusPoint.every((n) => Number.isFinite(n) && n >= 0 && n <= 1),
    '请指定 0 到 1 之间的取景焦点',
  )
  check(contentFits.includes(mode), '未知画板内容适配方式')
  const w = r.width / b.width,
    h = r.height / b.height
  const contain = Math.min(w, h),
    cover = Math.max(w, h)
  const matrix = (sx, sy, ax = 0.5, ay = 0.5) => [
    sx,
    0,
    r.x - b.x * sx + (r.width - b.width * sx) * ax,
    0,
    sy,
    r.y - b.y * sy + (r.height - b.height * sy) * ay,
    0,
    0,
    1,
  ]
  const edges = matrix(w, h)
  const guideMatrix = mode === 'keep' ? matrix(1, 1, 0, 0) : edges
  if (mode === 'keep' || mode === 'stretch') return { m: guideMatrix, guideMatrix }
  const scaled = mode === 'cover' ? cover : contain
  if (mode !== 'adaptive') return { m: matrix(scaled, scaled, ...focusPoint), guideMatrix }

  // For adaptive layout move clipped runs and linked siblings as a unit.
  // Leave a group with an overall effect or mask intact under one matrix.
  const overrides = new Map()
  const edge = (a, b) => (a >= 0.54 ? 1 : b <= 0.46 ? 0 : 0.5)
  function children(ls) {
    const byLink = new Map()
    const runs = new Set()
    let previous
    for (const item of ls) {
      let run = item.clipping ? previous : undefined
      if (item.linkGroup && item.linkGroupEnabled !== false) {
        const linked = byLink.get(item.linkGroup)
        if (linked && run && linked !== run) {
          linked.push(...run)
          for (const [id, list] of byLink) if (list === run) byLink.set(id, linked)
          runs.delete(run)
        }
        run = linked || run || []
        byLink.set(item.linkGroup, run)
      }
      run ||= []
      runs.add(run)
      run.push(item)
      previous = run
    }
    for (const run of runs) {
      const base = run[0]
      if (
        run.length === 1 &&
        base.children &&
        !base.mask &&
        !base.realMask &&
        !base.effects &&
        !base.vectorMask &&
        !base.frameStates &&
        !base.timeline &&
        !base.compStates
      ) {
        children(base.children)
        continue
      }
      const box = enclosingBounds(run.filter((a) => !a.clipping).map((i) => pixelsIn(i, d)))
      const large =
        box &&
        box.left <= b.x + 1 &&
        box.right >= b.x + b.width - 1 &&
        box.top <= b.y + 1 &&
        box.bottom >= b.y + b.height - 1
      let m
      if (!box || base.type === 'adjustment') m = edges
      else if (large && !base.text && hasInk(base, box, b)) m = matrix(cover, cover, ...focusPoint)
      else {
        let focus = box
        if (large && base.canvas && !base.children && !base.text) {
          const c = surface(96, 96),
            g = c.getContext('2d')
          g.drawImage(base.canvas, 0, 0, 96, 96)
          const data = g.getImageData(0, 0, 96, 96).data
          let x = 96,
            y = 96,
            u = 0,
            v = 0
          for (let j = 0; j < 96; j++)
            for (let i = 0; i < 96; i++)
              if (data[(j * 96 + i) * 4 + 3] > 10) {
                x = Math.min(x, i)
                y = Math.min(y, j)
                u = Math.max(u, i + 1)
                v = Math.max(v, j + 1)
              }
          if (u > x && v > y) {
            const p = (t) => box.left + ((box.right - box.left) * t) / 96,
              q = (t) => box.top + ((box.bottom - box.top) * t) / 96
            focus = { left: p(x), top: q(y), right: p(u), bottom: q(v) }
          }
        }
        m = matrix(
          contain,
          contain,
          edge((focus.left - b.x) / b.width, (focus.right - b.x) / b.width),
          edge((focus.top - b.y) / b.height, (focus.bottom - b.y) / b.height),
        )
      }
      for (const row of run) overrides.set(row, m)
    }
  }
  if (!l.mask && !l.vectorMask && !l.realMask) children(l.children)
  return {
    m: l.mask || l.vectorMask || l.realMask ? matrix(contain, contain) : edges,
    guideMatrix,
    overrides,
  }
}
