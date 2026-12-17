import { check } from './surface.js'
import { imageFeatures, featurePairs, coarseImage, tiltedImage } from './align-features.js'
import { refinePair } from './align-refine.js'
import { pairFit, fitMatrix, minimumPairs, squaredError, validTransform } from './align-fit.js'

// Exposure-invariant translation search for defocused frames with few
// distinctive corners. Keep several peaks until full proxy resolution.
function correlation(a, b, tx, ty) {
  const dx = b.w / b.width,
    dy = b.h / b.height
  const mx = (dx * a.width) / a.w,
    my = (dy * a.height) / a.h
  const x0 = Math.max(0, Math.ceil(-tx / (a.width / a.w) - 0.5))
  const x1 = Math.min(a.w, Math.ceil((b.width - tx) / (a.width / a.w) - 0.5))
  const step = Math.max(1, Math.floor(Math.max(a.w, a.h) / 105))
  if (x1 - x0 < 5) return
  let n = 0,
    f = 0,
    g = 0,
    fg = 0,
    ff = 0,
    gg = 0
  for (let j = 0; j < a.h; j += step) {
    const y = Math.floor((j + 0.5) * my + ty * dy)
    if (y < 0 || y >= b.h) continue
    for (let i = x0; i < x1; i += step) {
      const x = Math.floor((i + 0.5) * mx + tx * dx)
      if (x < 0 || x >= b.w) continue
      const l = j * a.w + i,
        r = y * b.w + x
      if (a.mask?.[l] || b.mask?.[r]) continue
      const u = a.gray[l],
        v = b.gray[r]
      f += u
      g += v
      fg += u * v
      ff += u * u
      gg += v * v
      n++
    }
  }
  const fraction = Math.min(
    1,
    (n * step * step) / Math.min(a.w * a.h, (b.width * b.height * a.w * a.h) / (a.width * a.height)),
  )
  if (n < 40 || fraction < 0.17) return
  ff -= (f * f) / n
  gg -= (g * g) / n
  fg -= (f * g) / n
  if (ff < 5 * n || gg < 5 * n) return
  const similarity = fg / Math.sqrt(ff * gg)
  if (!(similarity > 0.46)) return
  return { tx, ty, similarity, score: similarity + 0.065 * fraction, fraction }
}
function translation(a, b) {
  const levels = [[a, b]]
  while (Math.max(a.w, a.h, b.w, b.h) > 56 && Math.min(a.w, a.h, b.w, b.h) > 22) {
    a = coarseImage(a)
    b = coarseImage(b)
    levels.unshift([a, b])
  }
  if (Math.max(a.w, a.h, b.w, b.h) > 200) return
  let peaks = []
  for (const [l, r] of levels) {
    const fx = l.width / l.w,
      fy = l.height / l.h
    const options = []
    function candidate(x, y) {
      const p = correlation(l, r, Math.round(x * fx), Math.round(y * fy))
      if (p) options.push(p)
    }
    if (!peaks.length) {
      for (let j = -l.h + 4; j < r.height / fy - 3; j++)
        for (let i = -l.w + 4; i < r.width / fx - 3; i++) candidate(i, j)
    } else
      for (const p of peaks) {
        const x = Math.round(p.tx / fx),
          y = Math.round(p.ty / fy)
        for (let j = y - 3; j <= y + 3; j++) for (let i = x - 3; i <= x + 3; i++) candidate(i, j)
      }
    options.sort((a, b) => b.score - a.score)
    peaks = []
    for (const p of options) {
      if (peaks.some((q) => Math.abs(q.tx - p.tx) < 3 * fx && Math.abs(q.ty - p.ty) < 3 * fy)) continue
      peaks.push(p)
      if (peaks.length === 4) break
    }
    if (!peaks.length) return
  }
  const f = peaks[0]
  if (f.similarity < 0.89 || (peaks[1]?.score > f.score - 0.006 && f.similarity < 0.992)) return
  return {
    model: 'reposition',
    matrix: [1, 0, f.tx, 0, 1, f.ty, 0, 0, 1],
    count: 0,
    points: [],
    score: 8,
    error: 0,
    correlation: f.similarity,
  }
}
function features(a, limit, tilt) {
  a.keys ??= {}
  const tag = [limit, tilt || 'full'].join('/')
  return (a.keys[tag] ??= imageFeatures(tilt ? tiltedImage(a, tilt === 'vertical') : a, limit))
}
function span(points, image, dx, dy) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const p of points) {
    const x = p[dx],
      y = p[dy]
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  return Math.sqrt(((right - left) * (bottom - top)) / (image.width * image.height))
}
function support(p, a, b) {
  return Math.min(span(p, a, 'x', 'y'), span(p, b, 'u', 'v'))
}
function strong(fit) {
  return !!fit && fit.count >= Math.max(8, minimumPairs[fit.model] * 3, fit.tried * 0.2) && fit.support > 0.12
}
export function matchImages(a, b, { model = 'auto', detail = 840, retry = true, threshold = 4 } = {}) {
  const px = Math.max(b.width / b.w, b.height / b.h)
  function attempt(side, dir) {
    const pairs = featurePairs(features(a, detail, side === 1 && dir), features(b, detail, side === 2 && dir))
    const fit = pairFit(pairs, a, model, px * threshold)
    if (fit) {
      fit.support = support(fit.points, a, b)
      fit.tried = pairs.length
      fit.view = dir ? [side, dir] : undefined
    }
    return fit
  }
  let best = attempt()
  if (retry && !strong(best)) {
    if (model === 'reposition' || model === 'auto' || model === 'collage') {
      const move = translation(a, b)
      if (move && (move.correlation > 0.96 || !best || best.count < 9)) {
        const result = refinePair(a, b, move)
        if (result.refined.length > 4 || move.correlation > 0.99) return result
      }
    }
    if (
      (model === 'auto' || model === 'affine' || model === 'perspective') &&
      Math.min(a.w, b.w, a.h, b.h) >= 48
    ) {
      for (const axis of ['horizontal', 'vertical']) {
        for (const side of [1, 2]) {
          const fit = attempt(side, axis)
          if (fit && (!best || fit.score * (0.25 + fit.support) > best.score * (0.25 + best.support)))
            best = fit
          if (strong(best)) break
        }
        if (strong(best)) break
      }
    }
  }
  if (!best || best.support < 0.04) return
  if (!strong(best) && (best.count < best.tried * 0.12 || best.count < minimumPairs[best.model] + 2)) return
  const result = refinePair(a, b, best, model === 'auto')
  if (!strong(best) && result.refined.length < 5 && best.count < 10 && best.error > 0.12 * px) return
  return result
}

export function controlPair(a, b, points, model = 'auto') {
  check(points.length > 0 && points.length <= 200, '需要 1 到 200 组对应点')
  const list = points.map((p) => {
    check(Array.isArray(p) && p.length === 4 && p.every(Number.isFinite), '对应点应为四个坐标')
    const [x, y, u, v] = p
    check(
      x >= 0 && y >= 0 && x <= a.width && y <= a.height && u >= 0 && v >= 0 && u <= b.width && v <= b.height,
      '对应点超出原始图层像素范围',
    )
    return { x, y, u, v }
  })
  const type =
    model === 'auto'
      ? ['', 'reposition', 'collage', 'affine', 'perspective'][Math.min(list.length, 4)]
      : model
  check(list.length >= minimumPairs[type], '该变换至少需要 ' + minimumPairs[type] + ' 组对应点')
  const m = fitMatrix(list, type)
  check(validTransform(m, a.width, a.height), '对应点太近、共线或产生了无效的透视，请换点')
  const error = Math.sqrt(list.reduce((s, p) => s + squaredError(m, p), 0) / list.length)
  return {
    model: type,
    matrix: m,
    points: list,
    refined: [],
    count: list.length,
    score: 1e5,
    error,
    support: support(list, a, b),
    manual: true,
  }
}
