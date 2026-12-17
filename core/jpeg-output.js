import { check, dimensions, number } from './surface.js'
import { eachComponentTile } from './compositor.js'
import { rasterFrame } from './png-output.js'
import { embedProfile } from './color-export.js'
import { embedRasterInfo } from './info-raster.js'
import { encodeJpeg } from './jpeg-codec.js'
import { jpegLayout } from './jpeg-art.js'

// Resample coverage on paper, not a screen-rendered RGB proxy. In
// particular a fourth process plate must never be used as an alpha value.
function weights(src, dst) {
  const step = src / dst
  return Array.from({ length: dst }, (_, k) => {
    if (src === dst) return [[k, 1]]
    if (step > 1) {
      const lo = k * step,
        hi = Math.min(src, (k + 1) * step)
      const values = []
      for (let i = Math.floor(lo); i < hi; i++)
        values.push([i, (Math.min(i + 1, hi) - Math.max(lo, i)) / step])
      return values
    }
    const p = (k + 0.5) * step - 0.5,
      offset = Math.floor(p),
      t = p - offset
    const s = t * t,
      u = t * s
    return [(-u + 2 * s - t) / 2, 1 + (3 * u - 5 * s) / 2, (-3 * u + 4 * s + t) / 2, (u - s) / 2].map(
      (v, j) => [Math.min(src - 1, Math.max(0, offset + j - 1)), v],
    )
  })
}
function resize(data, w, h, n, width, height, max) {
  if (width === w && height === h && max === 255) return data
  const out = new Uint8Array(width * height * n)
  const xx = weights(w, width),
    yy = weights(h, height)
  const row = new Float64Array(width * n)
  const scale = 255 / max
  for (let y = 0, dest = 0; y < height; y++) {
    row.fill(0)
    for (const [v, vertical] of yy[y]) {
      for (let x = 0; x < width; x++)
        for (const [u, horizontal] of xx[x]) {
          const input = (v * w + u) * n,
            weight = vertical * horizontal
          for (let c = 0; c < n; c++) row[x * n + c] += data[input + c] * weight
        }
    }
    for (let i = 0; i < row.length; i++) out[dest++] = Math.max(0, Math.min(255, Math.round(row[i] * scale)))
  }
  return out
}

function cmykOnPaper(doc, max) {
  const Type = max === 255 ? Uint8Array : Uint16Array
  const result = new Type(doc.width * doc.height * 4)
  eachComponentTile(
    doc,
    (a, b) => {
      check(a.black, 'CMYK 合成缺少黑版')
      for (let y = 0, k = 0; y < b.h; y++) {
        let p = ((b.y + y) * doc.width + b.x) * 4
        for (let x = 0; x < b.w; x++, k++) {
          const opacity = Math.max(0, Math.min(1, a[k * 4 + 3]))
          for (let c = 0; c < 4; c++) {
            const sample = c === 3 ? a.black[k] : a[4 * k + c]
            const value = 1 - opacity * (1 - Math.max(0, Math.min(1, sample)))
            result[p++] = Math.round(max * value)
          }
        }
      }
    },
    true,
  )
  return result
}

function onPaper(frame, channels, max) {
  const { data, width, height } = frame
  const Type = max === 255 ? Uint8Array : Uint16Array
  const result = new Type(width * height * channels)
  for (let i = 0, k = 0; i < data.length; i += 4) {
    const a = data[i + 3] / max
    for (let c = 0; c < channels; c++) result[k++] = Math.round(max + (data[i + c] - max) * a)
  }
  return result
}

export function jpegOutput(doc, options = {}) {
  const {
    width = doc.width,
    height = doc.height,
    colorSpace = 'srgb',
    proof,
    quality = 94,
    sampling = '444',
    progressive = false,
    paths = false,
  } = options
  dimensions(width, height)
  number(quality, 1, 100, true)
  check(typeof paths === 'boolean', 'JPEG 路径开关无效')
  const native = colorSpace === 'document'
  if (native) {
    check(
      !proof &&
        !doc.profileIssue &&
        !doc.duotone &&
        doc.depth !== 32 &&
        ['Grayscale', 'RGB', 'CMYK'].includes(doc.mode) &&
        (!doc.profile || doc.profile.mode === doc.mode),
      'JPEG 原色模式需要有效的 8 或 16 位灰度、RGB 或 CMYK 文档',
    )
  }
  const depth = doc.depth === 8 ? 8 : 16
  const max = depth === 8 ? 255 : 65535
  let channels, profile, samples
  if (native && doc.mode === 'CMYK') {
    channels = 4
    profile = doc.profile
    samples = cmykOnPaper(doc, max)
  } else {
    const raster = rasterFrame(doc, {
      depth,
      proof,
      colorSpace: native && !doc.profile ? 'untagged' : colorSpace,
    })
    channels = raster.gray ? 1 : 3
    profile = raster.profile
    samples = onPaper(raster.frame, channels, max)
  }
  const data = resize(samples, doc.width, doc.height, channels, width, height, max)
  const resolution = doc.resolution || 72
  const encoded = encodeJpeg(
    { data, width, height, channels },
    { quality, sampling, progressive, resolution },
  )
  const tagged = profile ? embedProfile(encoded, profile, width, height) : encoded
  const layout = jpegLayout(doc, resolution, paths)
  const bytes = embedRasterInfo(doc, tagged, options.metadata, width, height, profile, layout)
  const mode = channels === 4 ? 'CMYK' : channels === 1 ? 'Grayscale' : 'RGB'
  return {
    bytes,
    width,
    height,
    mode,
    depth: 8,
    profile,
    quality,
    progressive,
    sampling,
    paths: paths ? doc.savedPaths?.length || 0 : 0,
  }
}
