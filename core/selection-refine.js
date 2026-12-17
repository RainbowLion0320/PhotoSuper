// Edge-aware matting. A local linear regression on the guide retains fine
// transitions without leaking a blurred matte across strong boundaries.
// Two box passes have a finite 2r dependency, so tiles need no overlap blend.
import { check, number } from './surface.js'
import {
  coverageBytes,
  paddedBox,
  packedSelection,
  modifySelection,
  featherSelection,
} from './selection-mask.js'

export function meanPlane(a, w, h, r, scratch = new Float32Array(a.length)) {
  function pass(src, dst, n, lines, step, stride) {
    for (let line = 0, start = 0; line < lines; line++, start += stride) {
      let sum = 0
      for (let i = 0; i <= Math.min(n - 1, r); i++) sum += src[start + i * step]
      for (let i = 0; i < n; i++) {
        const before = i - r,
          after = i + r
        dst[start + i * step] = sum / (Math.min(after, n - 1) - Math.max(0, before) + 1)
        if (before >= 0) sum -= src[start + before * step]
        if (after + 1 < n) sum += src[start + (after + 1) * step]
      }
    }
  }
  pass(a, scratch, w, h, 1, w)
  pass(scratch, a, h, w, w, 1)
  return a
}
function guideTile(image, box, alpha, r, regularizer) {
  const { x, y, width: w, height: h } = box
  const { width: stride, data } = image
  const plane = () => new Float32Array(w * h)
  const temp = plane(),
    mean = (v) => meanPlane(v, w, h, r, temp)
  const R = plane(),
    G = plane(),
    B = plane(),
    A = plane(),
    ra = plane(),
    ga = plane(),
    ba = plane()
  const rr = plane(),
    rg = plane(),
    rb = plane(),
    gg = plane(),
    gb = plane(),
    bb = plane()
  for (let dy = 0, k = 0; dy < h; dy++)
    for (let dx = 0, i = 4 * ((dy + y) * stride + x); dx < w; dx++, i += 4, k++) {
      const t = data[i + 3] / 65025
      const red = (R[k] = data[i] * t),
        green = (G[k] = data[i + 1] * t),
        blue = (B[k] = data[i + 2] * t),
        a = (A[k] = alpha[k] / 255)
      ra[k] = red * a
      ga[k] = green * a
      ba[k] = blue * a
      rr[k] = red * red
      rg[k] = red * green
      rb[k] = red * blue
      gg[k] = green * green
      gb[k] = green * blue
      bb[k] = blue * blue
    }
  for (const v of [R, G, B, A, ra, ga, ba, rr, rg, rb, gg, gb, bb]) mean(v)
  // Solve the 3 x 3 symmetric covariance system separately for every window.
  // RGB guidance can see edges on two surfaces of the same luminance.
  for (let i = 0; i < A.length; i++) {
    const x = R[i],
      y = G[i],
      z = B[i],
      t = A[i]
    const a = rr[i] - x * x + regularizer,
      b = rg[i] - x * y,
      c = rb[i] - x * z
    const d = gg[i] - y * y + regularizer,
      e = gb[i] - y * z,
      f = bb[i] - z * z + regularizer
    const u = ra[i] - x * t,
      v = ga[i] - y * t,
      w = ba[i] - z * t
    const aa = d * f - e * e,
      ab = c * e - b * f,
      ac = b * e - c * d,
      bc = b * c - a * e
    const det = a * aa + b * ab + c * ac
    const X = (ra[i] = (aa * u + ab * v + ac * w) / det)
    const Y = (ga[i] = (ab * u + (a * f - c * c) * v + bc * w) / det)
    const Z = (ba[i] = (ac * u + bc * v + (a * d - b * b) * w) / det)
    A[i] = t - X * x - Y * y - Z * z
  }
  for (const v of [ra, ga, ba, A]) mean(v)
  for (let dy = 0, k = 0; dy < h; dy++)
    for (let dx = 0, i = 4 * ((dy + y) * stride + x); dx < w; dx++, i += 4, k++) {
      const t = data[i + 3] / 65025
      alpha[k] = 255 * ((ra[k] * data[i] + ga[k] * data[i + 1] + ba[k] * data[i + 2]) * t + A[k])
    }
}
export function edgeAware(doc, image, s, r, smart = true, region, crop = false) {
  if (!s || !r) return s
  r = Math.max(1, Math.round(number(r, 0, 250)))
  const all = paddedBox(doc, s, 2 * r)
  const out = coverageBytes(s, all)
  const target = region || all
  const x0 = Math.max(target.x, all.x),
    y0 = Math.max(target.y, all.y)
  const end = Math.min(target.x + target.width, all.x + all.width),
    bottom = Math.min(target.y + target.height, all.y + all.height)
  for (let y = y0; y < bottom; y += 512)
    for (let x = x0; x < end; x += 512) {
      const tile = { x, y, width: Math.min(512, end - x), height: Math.min(512, bottom - y) }
      const box = paddedBox(doc, tile, 2 * r)
      // A rectangular inference crop has no observations outside its
      // source area. Do not treat unseen pixels as known background.
      if (crop && region) {
        const right = Math.min(box.x + box.width, region.x + region.width)
        const lower = Math.min(box.y + box.height, region.y + region.height)
        box.x = Math.max(box.x, region.x)
        box.y = Math.max(box.y, region.y)
        box.width = right - box.x
        box.height = lower - box.y
      }
      const alpha = coverageBytes(s, box)
      if (!alpha.some((v) => v) || !alpha.some((v) => v !== 255)) continue
      guideTile(image, box, alpha, r, smart ? 0.0008 : 0.009)
      for (let v = 0; v < tile.height; v++) {
        const dst = (v + y - all.y) * all.width + x - all.x,
          src = (v + y - box.y) * box.width + x - box.x
        for (let u = 0; u < tile.width; u++) {
          let value = alpha[src + u]
          if (smart) value = Math.round((value - 127.5) * 1.13 + 127.5)
          if (region?.mask) {
            const weight = region.mask[(v + y - region.y) * region.width + x + u - region.x] / 255
            value = value * weight + out[dst + u] * (1 - weight)
          }
          out[dst + u] = value
        }
      }
    }
  return packedSelection(doc, { ...all, mask: out })
}
export function refineSelection(doc, s, o, image) {
  check(s, '请先建立选区')
  let result = s
  const shift = number(o.shift ?? 0, -100, 100),
    contrast = number(o.contrast ?? 0, 0, 100)
  if (o.smooth) result = modifySelection(doc, result, 'smooth', number(o.smooth, 1, 100, true), o.edges)
  if (result && o.radius) result = edgeAware(doc, image, result, o.radius, o.smartRadius !== false, o.region)
  if (o.feather) result = featherSelection(doc, result, o.feather, o.edges)
  if (!result || (!contrast && !shift)) return result
  // Shift the soft transition. On binary input also provide at least one
  // pixel of movement for nonzero shifts.
  const width = number(o.radius ?? 0, 0, 250) + number(o.feather ?? 0, 0, 1000)
  if (!result.mask && shift) {
    return modifySelection(
      doc,
      result,
      shift > 0 ? 'expand' : 'contract',
      Math.max(1, Math.round(Math.abs(shift) / 10)),
      o.edges,
    )
  }
  if (shift && !width) {
    const expanded = modifySelection(
      doc,
      result,
      shift > 0 ? 'expand' : 'contract',
      Math.max(1, Math.round(Math.abs(shift) / 10)),
      o.edges,
    )
    if (!expanded) return null
    result = expanded
  }
  const mask = coverageBytes(result, result)
  const gain = 1 / (1 - (0.999 * contrast) / 100)
  for (let i = 0; i < mask.length; i++) {
    const a = mask[i] / 255
    mask[i] = 255 * (0.5 + gain * (a - 0.5 + (width ? shift / 100 : 0) * Math.min(a, 1 - a)))
  }
  return packedSelection(doc, { ...result, mask })
}
