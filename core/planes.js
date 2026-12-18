import { nativeData } from './precision.js'
import { surface } from './surface.js'
import { legacyVectorGrid, vectorCoverage } from './vector-raster.js'
import { alignContour, pixelAlignment } from './vector-align.js'
import { clamp01 } from './blend.js'
import { convolveMask, featherKernel } from './mask-feather.js'
import { throughCC2017 } from './render-version.js'

export const boxFor = (x, y, w, h) => ({ x, y, w, h })
export const inset = (b, i) => boxFor(b.x + i, b.y + i, b.w - i * 2, b.h - i * 2)
export function intersection(a, b) {
  const x = Math.max(a.x, b.x),
    y = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.w, b.x + b.w),
    bottom = Math.min(a.y + a.h, b.y + b.h)
  return right > x && bottom > y ? boxFor(x, y, right - x, bottom - y) : null
}
export function readPixels(canvas, x, y, box) {
  if (!canvas) return null
  const r = intersection(box, boxFor(x, y, canvas.width, canvas.height))
  if (!r) return null
  const data = canvas.getContext('2d').getImageData(r.x - x, r.y - y, r.w, r.h).data
  return { ...r, data }
}
export function readChannel(canvas, x, y, box, index = 0, outside = 0) {
  const p = new Float32Array(box.w * box.h)
  if (outside) p.fill(outside)
  const precise = nativeData(canvas)
  if (precise) {
    const { width, height, data } = precise
    const r = intersection(box, boxFor(x, y, width, height))
    if (!r) return p
    const scale = data instanceof Float32Array ? 1 : 1 / 65535
    for (let j = 0; j < r.h; j++) {
      let start = 4 * ((r.y - y + j) * width + r.x - x) + index
      let dest = (r.y - box.y + j) * box.w + r.x - box.x
      for (let i = 0; i < r.w; i++, start += 4, dest++) p[dest] = clamp01(data[start] * scale)
    }
    return p
  }
  const r = readPixels(canvas, x, y, box)
  if (!r) return p
  for (let j = 0; j < r.h; j++) {
    let dest = (r.y - box.y + j) * box.w + r.x - box.x
    let src = j * r.w * 4 + index
    for (let i = 0; i < r.w; i++, dest++, src += 4) p[dest] = r.data[src] / 255
  }
  return p
}
export function cropPlane(a, w, h, x, y, rw, rh) {
  if (!x && !y && w === rw && h === rh) return a
  const b = new Float32Array(rw * rh)
  for (let j = 0; j < rh; j++) b.set(a.subarray((y + j) * w + x, (y + j) * w + x + rw), j * rw)
  return b
}

// Each pass averages 2*k+1 full cells and two partial edge cells.
// Solve for the fractional edge weight directly from target variance.
function blurKernel(sigma, passes) {
  const variance = (sigma * sigma) / passes
  const k = Math.max(0, Math.floor((Math.sqrt(1 + 12 * variance) - 1) / 2))
  const fraction = ((2 * k + 1) * (variance - (k * (k + 1)) / 3)) / (2 * ((k + 1) ** 2 - variance))
  return { k, fraction, scale: 1 / (2 * k + 1 + 2 * fraction) }
}
function boxPass(a, b, width, height, stride, { k, fraction, scale, divisor, bias }, extend) {
  const cross = stride === 1 ? width : 1
  for (let row = 0; row < height; row++) {
    const start = row * cross,
      stop = start + stride * (width - 1)
    const left = extend ? a[start] : 0,
      right = extend ? a[stop] : 0
    let sum = left * k + right * Math.max(0, k + 1 - width)
    for (let j = 0; j <= Math.min(k, width - 1); j++) sum += a[start + j * stride]
    for (let i = 0, offset = start; i < width; i++, offset += stride) {
      const low = offset - (k + 1) * stride,
        high = offset + (k + 1) * stride
      const head = high <= stop ? a[high] : right
      b[offset] = divisor ? Math.floor((sum + bias) / divisor)
        : (sum + fraction * ((low >= start ? a[low] : left) + head)) * scale
      sum += head - (low + stride >= start ? a[low + stride] : left)
    }
  }
}
export function blurPlane(a, w, h, sigma, passes = 3, extend = false) {
  if (!(sigma > 0)) return a
  const kernel = blurKernel(sigma, passes)
  const b = new Float32Array(a.length)
  for (let i = 0; i < passes; i++) {
    boxPass(a, b, w, h, 1, kernel, extend)
    boxPass(b, a, h, w, w, kernel, extend)
  }
  return a
}

// Normalized PSD coordinates are signed 8.24 fixed point. Conversion to
// pixels can move an integer edge just below a raster boundary in Skia.
// Stabilize the raster edge only. Keep the editable control points intact.
function rasterPoint(value) {
  const pixel = Math.round(value)
  return Math.abs(value - pixel) < 1 / 1024 ? pixel : value
}
// For a dashed stroke, the drawing engine's curve-length approximation
// introduces a phase error on every following edge. Linearize just these
// segments to subpixel precision with a bounded number of subdivisions.
function traceMeasured(ctx, a, b, limit) {
  const x0 = rasterPoint(a[2]),
    y0 = rasterPoint(a[3])
  const x1 = rasterPoint(a[4]),
    y1 = rasterPoint(a[5])
  const x2 = rasterPoint(b[0]),
    y2 = rasterPoint(b[1])
  const x3 = rasterPoint(b[2]),
    y3 = rasterPoint(b[3])
  const curvature = Math.max(
    Math.hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2),
    Math.hypot(x1 - 2 * x2 + x3, y1 - 2 * y2 + y3),
  )
  const n = Math.min(limit, Math.ceil(Math.sqrt(192 * curvature)))
  const curve = ctx.curvePoint && [x1 - x0, y1 - y0, x2 - x1, y2 - y1, x3 - x2, y3 - y2]
  let x = x0,
    y = y0,
    distance = 0
  // A dashed contour can start at an interior vertical extremum.
  // If the turning point falls between samples, the entire dash train
  // shifts by the difference in arc length, especially on a long curve.
  const extrema = []
  const add = (t) => {
    if (t > 0 && t < 1) {
      // The two exposed caps at a smooth seam need the same tangent.
      const step = Math.min(t, 1 - t, 0.0001)
      extrema.push(t - step, t, t + step)
    }
  }
  const g = y0 - 2 * y1 + y2,
    h = y1 - 2 * y2 + y3,
    c = y1 - y0
  const disc = g * g - (h - g) * c
  if (disc >= 0) {
    const k = -g - (g >= 0 ? 1 : -1) * Math.sqrt(disc)
    if (h !== g) add(k / (h - g))
    if (k !== 0) add(c / k)
    extrema.sort((a, b) => a - b)
  }
  let e = 0
  for (let i = 1; i < n || e < extrema.length; ) {
    const t = e < extrema.length && extrema[e] < i / n ? extrema[e++] : i++ / n
    const u = 1 - t
    const p = u * u * u,
      q = 3 * t * u * u,
      r = 3 * t * t * u,
      s = t * t * t
    const u1 = p * x0 + q * x1 + r * x2 + s * x3,
      v1 = p * y0 + q * y1 + r * y2 + s * y3
    if (curve) ctx.curvePoint(u1, v1, curve, t)
    else ctx.lineTo(u1, v1)
    distance += Math.hypot(u1 - x, v1 - y)
    x = u1
    y = v1
  }
  ctx.lineTo(x3, y3)
  return distance + Math.hypot(x3 - x, y3 - y)
}
export function tracePath(ctx, path, measured = false, point = rasterPoint) {
  const ks = path.knots
  if (!ks?.length) return 0
  const limit = measured ? Math.min(256, Math.floor(65536 / ks.length)) : 0
  let length = 0
  ctx.moveTo(point(ks[0].points[2]), point(ks[0].points[3]))
  for (let k = 1; k < ks.length + Number(!path.open); k++) {
    const p = ks[k - 1].points,
      q = ks[k % ks.length].points
    if (p[4] === p[2] && p[5] === p[3] && q[0] === q[2] && q[1] === q[3]) {
      ctx.lineTo(point(q[2]), point(q[3]))
      if (measured) length += Math.hypot(point(q[2]) - point(p[2]), point(q[3]) - point(p[3]))
      continue
    }
    if (limit >= 4) {
      length += traceMeasured(ctx, p, q, limit)
      continue
    }
    if (measured) length += Math.hypot(q[2] - p[2], q[3] - p[3])
    ctx.bezierCurveTo(
      point(p[4]),
      point(p[5]),
      point(q[0]),
      point(q[1]),
      point(q[2]),
      point(q[3]),
    )
  }
  if (!path.open) ctx.closePath()
  return length
}

// Separate subpaths use Photoshop's path operations. Consecutive components
// with no operation belong to the same path and share its winding rule.
export function pathPlane(vector, box, doc = box.typeDoc) {
  const paths = vector?.paths || []
  if (!paths.length) return new Float32Array(box.w * box.h).fill(vector?.invert ? 0 : 1)
  const native = vectorCoverage(paths, box, vector.invert, legacyVectorGrid(doc), doc?.depth ?? box.depth)
  if (native) return native
  // Exceptionally complex outlines may exceed the scan converter's
  // bounded edge budget. Keep the platform rasterizer as a fallback.
  const canvas = surface(box.w, box.h),
    g = canvas.getContext('2d')
  const result = new Float32Array(box.w * box.h)
  // A leading positive path defines its own silhouette. In many older PSDs
  // the initial-fill flag is set even for a single combine component.
  const starts = ['subtract', 'intersect'].includes(paths[0]?.operation)
  if (starts) result.fill(1)
  g.translate(-box.x, -box.y)
  for (let i = 0; i < paths.length; i++) {
    const path = paths[i]
    g.clearRect(box.x, box.y, box.w, box.h)
    g.beginPath()
    tracePath(g, alignContour(path, box.pathTransform))
    while (paths[i + 1] && paths[i + 1].operation == null)
      tracePath(g, alignContour(paths[++i], box.pathTransform))
    g.fill(path.fillRule === 'even-odd' ? 'evenodd' : 'nonzero')
    const coverage = g.getImageData(0, 0, box.w, box.h).data
    for (let j = 0; j < result.length; j++) {
      const v = coverage[4 * j + 3] / 255,
        a = result[j]
      switch (path.operation) {
        case 'intersect':
          result[j] = a * v
          break
        case 'subtract':
          result[j] = a * (1 - v)
          break
        case 'exclude':
          result[j] = a + v - 2 * a * v
          break
        default:
          result[j] = a + v - a * v
      }
    }
  }
  if (vector.invert) for (let i = 0; i < result.length; i++) result[i] = 1 - result[i]
  return result
}

function feathered(read, box, radius, vector, reader, byte) {
  const { widths, taps, reach: margin } = featherKernel(radius, vector ? reader : undefined)
  if (!margin) return read(box)
  const grown = inset(box, -margin)
  const a = read(grown), b = new Float32Array(a.length)
  // Narrow kernels round every axis. Larger box kernels round once
  // per full 2D pass. Work in bytes so a half-tap rounds upwards.
  if (byte) for (let i = 0; i < a.length; i++) a[i] = Math.round(a[i] * 255)
  if (taps) convolveMask(a, b, grown.w, grown.h, taps, byte)
  else {
    // Earlier integer filters add one less than half the box area
    // before division. Horizontal sums fit exactly into a float even
    // at 1000 px. Divide only once, after summing the vertical axis.
    const legacy = throughCC2017(reader)
    for (const k of widths) {
      const kernel = { k, fraction: 0, scale: byte ? 1 : 1 / (2 * k + 1) }
      boxPass(a, b, grown.w, grown.h, 1, kernel, false)
      if (byte) {
        kernel.divisor = (2 * k + 1) ** 2
        kernel.bias = Math.floor(kernel.divisor / 2) - Number(legacy)
      }
      boxPass(b, a, grown.h, grown.w, grown.w, kernel, false)
    }
  }
  const result = cropPlane(a, grown.w, grown.h, margin, margin, box.w, box.h)
  if (byte) for (let i = 0; i < result.length; i++) result[i] /= 255
  return result
}

// In a combined layer/vector mask, channel -2 is a rendered fallback.
// Prefer the real user mask (-3) and the actual vector paths when both exist.
export function maskPlane(layer, box, part = 'both') {
  const m = layer.mask,
    v = layer.vectorMask
  let plane
  const doc = box.typeDoc || layer.maskDomain || layer.fillDomain
  const byte = (box.depth ?? doc?.depth) === 8
  const vector = (b) => {
    const pathTransform = box.pathTransform || pixelAlignment(layer, doc)
    return pathPlane(v, pathTransform ? { ...b, pathTransform } : b, doc)
  }
  function combine(read, feather, density = 1) {
    if (density === 0) return
    const a = feathered(read, box, feather, read === vector, doc?.versionInfo?.readerName, byte)
    const d = clamp01(density)
    if (d !== 1) for (let i = 0; i < a.length; i++) {
      const value = 1 - d * (1 - a[i])
      a[i] = byte ? Math.round(value * 255) / 255 : value
    }
    if (!plane) plane = a
    else for (let i = 0; i < a.length; i++) plane[i] *= a[i]
  }
  function bitmap(mask, feather, density) {
    if (!mask || mask.disabled) return
    if (!mask.readCoverage && !mask.canvas && mask.defaultColor == null) return
    const domain = layer.maskDomain || layer.fillDomain
    combine(
      (b) => {
        // A streaming region can read a scalar channel without expanding
        // into RGBA. Edge handling is shared with full-canvas masks.
        const a = mask.readCoverage ? mask.readCoverage(b) : readChannel(
          mask.canvas, mask.left || 0, mask.top || 0, b, 0, (mask.defaultColor || 0) / 255,
        )
        if (domain && feather) {
          // Pixel-mask convolution extends the canvas boundary, even for
          // masks cropped to a smaller rectangle or extending off canvas.
          // Vector paths below retain their geometry outside the canvas.
          const right = Math.min(b.w - 1, domain.width - 1 - b.x)
          const bottom = Math.min(b.h - 1, domain.height - 1 - b.y)
          const left = Math.max(0, -b.x), top = Math.max(0, -b.y)
          if (right >= left && bottom >= top) {
            if (left || right < b.w-1) for(let y=top;y<=bottom;y++){
              const row=y*b.w
              if(left) a.fill(a[row+left],row,row+left)
              if(right<b.w-1)a.fill(a[row+right],row+right+1,row+b.w)
            }
            for(let y=0;y<top;y++) a.copyWithin(y*b.w,top*b.w,(top+1)*b.w)
            for(let y=bottom+1;y<b.h;y++) a.copyWithin(y*b.w,bottom*b.w,(bottom+1)*b.w)
          }
        }
        return a
      },
      feather,
      density,
    )
  }
  const hasVector = !!v?.paths?.length && !v.disable
  const baked = layer.vectorFill && layer.canvas && !layer.forceVector
  if (baked && m?.fromVectorData) {
    // The shape pixels already include the vector silhouette and possibly
    // a stroke outside it. A second application clips the stroke and squares
    // antialiasing coverage. Only the separate user mask still applies.
    if (part !== 'vector') bitmap(layer.realMask, m.userMaskFeather, m.userMaskDensity)
  } else if (m?.fromVectorData) {
    if (layer.realMask?.canvas || layer.realMask?.defaultColor != null) {
      if (part !== 'vector') bitmap(layer.realMask, m.userMaskFeather, m.userMaskDensity)
      if (part !== 'user' && hasVector)
        combine(vector, m.vectorMaskFeather, m.vectorMaskDensity)
    } else if (part !== 'user' && !v?.disable) {
      if (hasVector && (!m.canvas || m.vectorMaskFeather || layer.forceVector))
        combine(vector, m.vectorMaskFeather, m.vectorMaskDensity)
      else bitmap(m, 0, m.vectorMaskDensity)
    }
  } else {
    if (part !== 'vector') bitmap(m, m?.userMaskFeather, m?.userMaskDensity)
    if (part !== 'user' && hasVector && !baked)
      combine(vector, m?.vectorMaskFeather, m?.vectorMaskDensity)
  }
  return plane
}
