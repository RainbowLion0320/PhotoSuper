// Inference for the bundled networks. There is deliberately no user model,
// path, URL, or code parameter. Face landmarks use the same pixel-space
// protocol as macOS Vision so the existing transform tools can reuse them.
import { check } from './surface.js'
import { selectionNetwork } from './selection-net.js'
import { objectProposals } from './object-detect.js'

const sigmoid = (x) => 1 / (1 + Math.exp(-x))

// Separable triangle filter. Extend its footprint for minification and
// composite onto mid-grey before resizing, independent of hidden RGB.
function weights(source, target) {
  const span = source / target,
    support = Math.max(1, span)
  return Array.from({ length: target }, (_, i) => {
    const centre = (i + 0.5) * span - 0.5
    const first = Math.max(0, Math.ceil(centre - support)),
      last = Math.min(source - 1, Math.floor(centre + support))
    const coeff = new Float32Array(last - first + 1)
    let sum = 0
    for (let j = first; j <= last; j++) sum += coeff[j - first] = 1 - Math.abs(centre - j) / support
    for (let j = 0; j < coeff.length; j++) coeff[j] /= sum
    return { first, coeff }
  })
}
function fill({ size, width: W, height: H, input }, name, { width, height, pixels }) {
  const detector = name === 'objects',
    face = name === 'face' || detector
  const k = size / Math.max(width, height)
  const w = face ? Math.max(1, Math.round(k * width)) : W,
    h = face ? Math.max(1, Math.round(k * height)) : H
  const left = (W - w) >> 1,
    top = (H - h) >> 1
  const xs = weights(width, w),
    ys = weights(height, h)
  const lines = new Float32Array(height * w * 3)
  for (let y = 0; y < height; y++)
    for (let u = 0; u < w; u++) {
      const { first, coeff } = xs[u]
      let r = 0,
        g = 0,
        b = 0
      for (let j = 0, i = (y * width + first) * 4; j < coeff.length; j++, i += 4) {
        const a = (coeff[j] * pixels[i + 3]) / 255
        r += (pixels[i] - 127.5) * a
        g += (pixels[i + 1] - 127.5) * a
        b += (pixels[i + 2] - 127.5) * a
      }
      const i = (y * w + u) * 3
      lines[i] = 127.5 + r
      lines[i + 1] = 127.5 + g
      lines[i + 2] = 127.5 + b
    }
  input.fill(0)
  if (detector)
    for (let j = 0; j < input.length; j += 4) {
      input[j] = -103.53 / 57.375
      input[j + 1] = -116.28 / 57.12
      input[j + 2] = -123.675 / 58.395
    }
  let peak = 1,
    minimum = 255
  for (let v = 0; v < h; v++)
    for (let u = 0; u < w; u++) {
      const { first, coeff } = ys[v]
      let r = 0,
        g = 0,
        b = 0
      for (let j = 0, i = (first * w + u) * 3; j < coeff.length; j++, i += 3 * w) {
        r += lines[i] * coeff[j]
        g += lines[i + 1] * coeff[j]
        b += lines[i + 2] * coeff[j]
      }
      const d = ((top + v) * W + left + u) * 4
      if (detector) {
        input[d] = (r - 103.53) / 57.375
        input[d + 1] = (g - 116.28) / 57.12
        input[d + 2] = (b - 123.675) / 58.395
      } else if (face) {
        input[d] = b
        input[d + 1] = g
        input[d + 2] = r
      } else if (name === 'people' || name === 'portrait') {
        input[d] = r / 127.5 - 1
        input[d + 1] = g / 127.5 - 1
        input[d + 2] = b / 127.5 - 1
      } else {
        peak = Math.max(peak, r, g, b)
        minimum = Math.min(minimum, r, g, b)
        input[d] = r
        input[d + 1] = g
        input[d + 2] = b
      }
    }
  if (name === 'subject') {
    check(peak - minimum > 1, '图像中没有足够的细节用于识别主体')
    for (let d = 0; d < input.length; d += 4) {
      input[d] = (input[d] / peak - 0.485) / 0.229
      input[d + 1] = (input[d + 1] / peak - 0.456) / 0.224
      input[d + 2] = (input[d + 2] / peak - 0.406) / 0.225
    }
  }
  return { left, top, sx: width / w, sy: height / h }
}

function intersection(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? (w * h) / (a.w * a.h + b.w * b.h - w * h) : 0
}
function landmarks(out, { left, top, sx, sy }, width, height) {
  const proposals = []
  for (const step of [8, 16, 32]) {
    const cls = out['cls_' + step],
      obj = out['obj_' + step],
      bbox = out['bbox_' + step],
      keys = out['kps_' + step]
    for (let j = 0; j < cls.size * cls.size; j++) {
      const conf = Math.sqrt(sigmoid(cls.data[j * cls.pitch]) * sigmoid(obj.data[j * obj.pitch]))
      if (conf < 0.66) continue
      const i = j * bbox.pitch,
        b = bbox.data,
        row = Math.floor(j / cls.size),
        col = j % cls.size
      const px = (n) => ((col + n) * step - left) * sx,
        py = (n) => ((row + n) * step - top) * sy
      const cx = px(b[i]),
        cy = py(b[i + 1]),
        w = Math.exp(b[i + 2]) * step * sx,
        h = Math.exp(b[i + 3]) * step * sy
      if (
        !(
          cx >= 0 &&
          cx < width &&
          cy >= 0 &&
          cy < height &&
          w >= 5 &&
          h >= 5 &&
          w <= width * 2 &&
          h <= height * 2
        )
      )
        continue
      const point = (i) => [px(keys.data[j * keys.pitch + i * 2]), py(keys.data[j * keys.pitch + i * 2 + 1])]
      proposals.push({ conf, x: cx - w * 0.5, y: cy - h * 0.5, w, h, point })
    }
  }
  proposals.sort((a, b) => b.conf - a.conf)
  const kept = []
  for (const box of proposals) {
    if (kept.every((k) => intersection(k, box) < 0.3)) kept.push(box)
    if (kept.length === 32) break
  }
  return {
    landmarks: kept.map(({ x, y, w, h, point }) => ({
      box: [
        [x, y],
        [w, h],
      ],
      leftEye: [point(0)],
      rightEye: [point(1)],
      nose: [point(2)],
      mouth: [point(3), point(4)],
    })),
  }
}
// Isolated background residue as small as 1/255 would enlarge the
// selection bounds. Keep low coverage connected to a stronger contour,
// including fine strands and anti-aliasing. Operate at model resolution.
export function clearWeakIslands(mask, width) {
  const seen = new Uint8Array(mask.length)
  let queue
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || mask[start] >= 8 || seen[start]) continue
    queue ??= new Uint32Array(mask.length)
    queue[0] = start
    let count = 1,
      keep = false
    seen[start] = 1
    for (let n = 0; n < count; n++) {
      const i = queue[n],
        x = i % width
      for (let j = i - width; j <= i + width; j += width) {
        if (j < 0 || j >= mask.length) continue
        for (let t = j - (x > 0 ? 1 : 0); t <= j + (x + 1 < width ? 1 : 0); t++) {
          if (!mask[t] || seen[t]) continue
          if (mask[t] >= 8) {
            keep = true
            continue
          }
          seen[t] = 1
          queue[count++] = t
        }
      }
    }
    if (!keep) for (let n = 0; n < count; n++) mask[queue[n]] = 0
  }
  return mask
}
function matte({ size, data, pitch }, people) {
  const probabilities = new Float32Array(size * size)
  let low = 1,
    high = 0
  for (let i = 0, j = 0; i < probabilities.length; i++, j += pitch) {
    const p = sigmoid(people ? data[j + 1] - data[j] : data[j])
    low = Math.min(p, low)
    high = Math.max(p, high)
    probabilities[i] = p
  }
  // Avoid stretching tiny residual background probabilities into a selection.
  if (people && high < 0.52) return null
  check(
    high >= (people ? 0.52 : 0.2) && (people || high - low > 0.12),
    people ? '没有识别到明确的人物' : '没有识别到明确的主体',
  )
  const mask = new Uint8ClampedArray(probabilities.length)
  const start = people ? 0 : low,
    span = people ? 1 : high - low
  for (let i = 0; i < mask.length; i++) {
    const p = (probabilities[i] - start) / span
    mask[i] = (p - 0.025) * (255 / 0.95)
  }
  return { mask: clearWeakIslands(mask, size), width: size, height: size }
}

function portraitSize(width, height) {
  // Keep approximately 512 samples across the short side of a portrait.
  // Wide groups and tall frames retain their aspect ratio. All feature
  // maps use integer dimensions through the five downsampling steps.
  const k = Math.min(512 / Math.min(width, height), 1024 / Math.max(width, height))
  const side = (n) => Math.max(32, Math.round((n * k) / 32) * 32)
  return { width: side(width), height: side(height) }
}
function closePortrait(rough, detail) {
  // Matting can select an unrelated foreground object. Accept it only
  // when its support agrees with semantic person detection.
  const { width: w, height: h, mask } = rough
  let a = 0,
    b = 0,
    both = 0
  for (let y = 0; y < h; y++) {
    const row = Math.floor(((y + 0.5) * detail.height) / h) * detail.width
    for (let x = 0; x < w; x++) {
      const p = mask[y * w + x] > 127,
        q = detail.mask[row + Math.floor(((x + 0.5) * detail.width) / w)] > 127
      if (p) a++
      if (q) b++
      if (p && q) both++
    }
  }
  return a > 0 && both / a > 0.67 && both / b > 0.45
}

export function createOfflineDetector(bytes, load) {
  // Keep the two compact detectors separate from the one large arena.
  // No downloads, user-selected paths or third-party inference plug-ins.
  let module
  const cache = {}
  async function evaluate(name, request, dims) {
    const slot = ['face', 'objects', 'people'].includes(name) ? name : 'large'
    const key = name + (dims ? dims.width + 'x' + dims.height : '')
    if (cache[slot]?.key !== key) {
      module ??= new WebAssembly.Module(bytes)
      delete cache[slot]
      cache[slot] = { key, network: selectionNetwork(module, await load(name), name, dims) }
    }
    const { network } = cache[slot]
    const scale = fill(network, name, request)
    const result = network.infer()
    if (name === 'objects') return { objects: objectProposals(result, scale, request.width, request.height) }
    if (name === 'face') return landmarks(result, scale, request.width, request.height)
    if (name === 'portrait') {
      const { width, height, data, pitch } = result.portrait
      const mask = new Uint8ClampedArray(width * height)
      for (let i = 0; i < mask.length; i++) mask[i] = 255 * sigmoid(data[i * pitch])
      return { mask: clearWeakIslands(mask, width), width, height }
    }
    return matte(result[name], name === 'people')
  }
  return async (request) => {
    const { kind, width, height, pixels, quick } = request
    check(['people', 'subject', 'object', 'landmarks', 'objects'].includes(kind), '未知识别类型')
    check(
      Number.isInteger(width) &&
        Number.isInteger(height) &&
        width > 0 &&
        height > 0 &&
        width <= 2048 &&
        height <= 2048 &&
        pixels instanceof Uint8ClampedArray &&
        pixels.length === width * height * 4,
      '识别预览尺寸不正确',
    )
    if (kind === 'landmarks') return evaluate('face', request)
    if (kind === 'objects') return evaluate('objects', request)
    const face = (kind === 'people' || !quick) && (await evaluate('face', request)).landmarks.length > 0
    if (kind === 'people' && !face) {
      // The semantic model assumes a portrait. Cross-check non-frontal
      // views against independent object detections before using its mask.
      const { objects } = await evaluate('objects', request)
      check(
        objects.some((p) => p.category === 0 && p.confidence >= 0.5),
        '没有可靠的人物目标，可尝试框选对象',
      )
    }
    if (kind === 'people' || face) {
      const rough = await evaluate('people', request)
      if (rough && !quick) {
        let solid = 0
        for (const value of rough.mask) if (value >= 204) solid++
        // For general subject detection only switch to portrait matting
        // when a person occupies a substantial fraction of the frame.
        if (solid > rough.mask.length * (kind === 'people' ? 0.004 : 0.14)) {
          const detail = await evaluate('portrait', request, portraitSize(width, height))
          if (closePortrait(rough, detail)) return detail
        }
      }
      if (kind === 'people') {
        check(rough, '没有识别到明确的人物')
        return rough
      }
    }
    return evaluate('subject', request)
  }
}
