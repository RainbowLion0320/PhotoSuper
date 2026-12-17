import { rawDimensions } from './raw-options.js'
import { dimensions, check } from './surface.js'

const clamp = (x, n) => Math.min(n - 1, Math.max(0, x))
// Coordinates on a displayed crop refer to the upright, rotated image.
// Undo the crop, lens correction, rotation, flips and EXIF transform in
// one mapping so a straightening pass doesn't resample the image twice.
export function rawMap(frame, o, view) {
  const { width: w, height: h, orientation = 1 } = frame
  check(orientation >= 1 && orientation <= 8, '不支持的相机方向')
  const { fullWidth, fullHeight } = view
  const ratio = fullWidth / fullHeight
  const [l, t, r, b] = o.crop
  const rad = (o.angle * Math.PI) / 180,
    cos = Math.cos(rad),
    sin = Math.sin(rad)
  const lens = o.distortion * 0.0025,
    px = o.horizontal * 0.004,
    py = o.vertical * 0.004
  const zoom = o.scale / 100
  const warped = rad || lens || px || py || zoom !== 1
  const rotate = o.rotation
  return (xx, yy, out) => {
    let u = l + (r - l) * xx,
      v = t + (b - t) * yy,
      x,
      y
    if (warped) {
      x = (u - 0.5) * 2
      y = (v - 0.5) * 2
      const z = Math.max(0.05, 1 + x * px + y * py)
      const k = (1 + lens * (x * x + y * y) * 0.5) / (zoom * z)
      u = 0.5 + 0.5 * (cos * x + (sin * y) / ratio) * k
      v = 0.5 + 0.5 * (cos * y - sin * x * ratio) * k
    }
    if (o.flipX) u = 1 - u
    if (o.flipY) v = 1 - v
    if (rotate === 90) {
      x = v
      y = 1 - u
    } else if (rotate === 180) {
      x = 1 - u
      y = 1 - v
    } else if (rotate === 270) {
      x = 1 - v
      y = u
    } else {
      x = u
      y = v
    }
    switch (orientation) {
      case 2:
        u = 1 - x
        v = y
        break
      case 3:
        u = 1 - x
        v = 1 - y
        break
      case 4:
        u = x
        v = 1 - y
        break
      case 5:
        u = y
        v = x
        break
      case 6:
        u = y
        v = 1 - x
        break
      case 7:
        u = 1 - y
        v = 1 - x
        break
      case 8:
        u = 1 - y
        v = x
        break
      default:
        u = x
        v = y
    }
    out[0] = u * w - 0.5
    out[1] = v * h - 0.5
    return out
  }
}

function interpolate(data, w, h, x, y, out) {
  if (x < -0.5 || x > w - 0.5 || y < -0.5 || y > h - 0.5) return false
  x = clamp(x, w)
  y = clamp(y, h)
  // Avoid a rounding change or a soft edge on exact quarter turns.
  const ix = Math.round(x),
    iy = Math.round(y)
  if (Math.abs(x - ix) < 1e-7 && Math.abs(y - iy) < 1e-7) {
    const i = (iy * w + ix) * 3
    out[0] = data[i]
    out[1] = data[i + 1]
    out[2] = data[i + 2]
    return true
  }
  const x0 = Math.floor(x),
    y0 = Math.floor(y),
    a = x - x0,
    b = y - y0
  const ul = (y0 * w + x0) * 3,
    ur = ul + (x0 + 1 < w ? 3 : 0),
    ll = ul + (y0 + 1 < h ? w * 3 : 0),
    lr = ll + ur - ul
  for (let c = 0; c < 3; c++)
    out[c] =
      (data[ul + c] * (1 - a) + data[ur + c] * a) * (1 - b) + (data[ll + c] * (1 - a) + data[lr + c] * a) * b
  return true
}
export function cameraView(frame, o, maxSize) {
  const target = rawDimensions(frame, o)
  const view = maxSize
    ? rawDimensions(frame, { ...o, maxSize: Math.min(o.maxSize || Infinity, maxSize) })
    : target
  const { width, height } = view
  dimensions(width, height)
  const { data, width: w, height: h, orientation = 1 } = frame
  if (
    w === width &&
    h === height &&
    orientation === 1 &&
    !o.flipX &&
    !o.flipY &&
    !o.rotation &&
    o.crop.join(',') === '0,0,1,1' &&
    !o.distortion &&
    !o.angle &&
    !o.vertical &&
    !o.horizontal &&
    o.scale === 100
  )
    return { width, height, data, target }
  const pixels = new Float32Array(width * height * 3)
  const address = rawMap(frame, o, view)
  const pos = [0, 0],
    rgb = [0, 0, 0]
  const factor = (view.fullWidth * (o.crop[2] - o.crop[0])) / width
  const grid = Math.min(5, Math.max(1, Math.floor(factor + 0.25)))
  const norm = 1 / (grid * grid)
  let alpha
  for (let y = 0, n = 0; y < height; y++)
    for (let x = 0; x < width; x++, n++) {
      let red = 0,
        green = 0,
        blue = 0,
        count = 0
      for (let j = 0; j < grid; j++)
        for (let i = 0; i < grid; i++) {
          address((x + (i + 0.5) / grid) / width, (y + (j + 0.5) / grid) / height, pos)
          if (!interpolate(data, w, h, pos[0], pos[1], rgb)) continue
          red += rgb[0]
          green += rgb[1]
          blue += rgb[2]
          count++
        }
      if (count) {
        const k = 1 / count
        pixels[n * 3] = red * k
        pixels[n * 3 + 1] = green * k
        pixels[n * 3 + 2] = blue * k
      }
      if (count < grid * grid) {
        alpha ??= new Uint8Array(width * height).fill(255)
        alpha[n] = Math.round(count * norm * 255)
      }
    }
  return { width, height, data: pixels, alpha, target }
}

// Separable window mean over a single luma plane. The two orthogonal
// accumulators run in O(image size), regardless of the chosen radius.
export function lumaField(src, w, h, weights) {
  const out = new Float32Array(w * h)
  const [wr, wg, wb] = weights
  for (let i = 0; i < out.length; i++) out[i] = src[3 * i] * wr + src[3 * i + 1] * wg + src[3 * i + 2] * wb
  return out
}
export function boxMean(src, w, h, r) {
  r = Math.max(1, Math.round(r))
  const out = new Float32Array(src.length)
  const tmp = new Float64Array(Math.max(w, h))
  for (let y = 0; y < h; y++) {
    let sum = 0
    const offset = y * w
    for (let x = 0; x < w; x++) tmp[x] = sum += src[offset + x]
    for (let x = 0; x < w; x++) {
      const a = x - r,
        b = Math.min(w - 1, x + r)
      out[offset + x] = (tmp[b] - (a > 0 ? tmp[a - 1] : 0)) / (b - Math.max(a, 0) + 1)
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0
    for (let y = 0; y < h; y++) tmp[y] = sum += out[y * w + x]
    for (let y = 0; y < h; y++) {
      const a = y - r,
        b = Math.min(h - 1, y + r)
      out[y * w + x] = (tmp[b] - (a > 0 ? tmp[a - 1] : 0)) / (b - Math.max(a, 0) + 1)
    }
  }
  return out
}
