// Read pico's original v3 binary cascade (license in THIRD_PARTY_NOTICES).
// For each scale, compile pairs of normalized coordinates to linear image
// offsets on demand. A failed early stage avoids building the rest.
import { check, surface } from './surface.js'
import { detectionPixels } from './selection-input.js'
const clamp = (n, l, h) => Math.max(l, Math.min(h, n))
function finder(model) {
  const view = new DataView(model.buffer, model.byteOffset, model.byteLength)
  const depth = view.getUint32(8, true),
    trees = view.getUint32(12, true)
  check(
    view.getUint32(0, true) === 3 && depth === 6 && trees === 468 && model.byteLength === 16 + trees * 512,
    '人脸数据版本不一致',
  )
  const nodes = new Int8Array(model.buffer, model.byteOffset + 16, model.byteLength - 16)
  const weights = new Float32Array(trees * 128)
  for (let i = 0; i < trees; i++)
    for (let j = 63; j < 128; j++) weights[i * 128 + j] = view.getFloat32(16 + i * 512 + j * 4, true)
  return function locate(gray, width, height) {
    const results = []
    const offset = new Int32Array(trees * 128)
    const max = Math.min(width, height)
    // Oversample neighboring positions and scales for stable clustering.
    for (let size = max; size >= Math.max(24, max / 34); size = Math.floor(size / 1.105)) {
      const side = Math.ceil(size / 2)
      const step = Math.max(2, Math.floor(size * 0.064))
      let next = 0
      function evalAt(start) {
        let sum = 0
        for (let base = 0; base < offset.length; base += 128) {
          if (next <= base) {
            for (let i = base; i < base + 126; i++) {
              const k = 4 * base + 2 * (i - base)
              offset[i] =
                Math.floor((nodes[k] * size) / 256) * width + Math.floor((nodes[k + 1] * size) / 256)
            }
            next = base + 128
          }
          let pos = 0
          for (let level = 0; level < depth; level++) {
            const pair = base + 2 * pos
            const right = gray[start + offset[pair]] <= gray[start + offset[pair + 1]]
            pos = pos * 2 + (right ? 2 : 1)
          }
          sum += weights[base + pos]
          if (sum <= weights[base + 127]) return 0
        }
        return sum - weights[weights.length - 1]
      }
      for (let row = side; row <= height - side; row += step)
        for (let col = side; col <= width - side; col += step) {
          const score = evalAt(row * width + col)
          if (score > 0) results.push({ x: col, y: row, size, score })
        }
    }
    return results
  }
}

const finders = new WeakMap()
function group(list, threshold) {
  const sorted = list.sort((a, b) => b.score - a.score).slice(0, 4000)
  const groups = []
  for (const seed of sorted) {
    if (seed.used) continue
    let n = 0,
      x = 0,
      y = 0,
      size = 0,
      score = 0
    for (const hit of sorted) {
      if (hit.used || hit.size < 0.53 * seed.size || hit.size > 1.82 * seed.size) continue
      if ((hit.x - seed.x) ** 2 + (hit.y - seed.y) ** 2 > (0.21 * (hit.size + seed.size)) ** 2) continue
      hit.used = true
      const w = 1 + Math.sqrt(hit.score)
      x += w * hit.x
      y += w * hit.y
      size += w * hit.size
      n += w
      score += hit.score
    }
    if (score < threshold) continue
    groups.push({ cx: x / n, cy: y / n, size: size / n, score })
    if (groups.length >= 32) break
  }
  return groups.sort((a, b) => b.score - a.score)
}
function estimate(gray, rgba, width, height, hit) {
  const { cx, cy, size } = hit
  // Estimate a center of local contrast, constrained by the face square.
  // The browser fallback reports that the control points are estimates.
  function refine(name) {
    const lip = name === 'mouth'
    const x = cx + (lip ? 0 : name === 'left' ? -0.188 : 0.188) * size
    const y = cy + (lip ? 0.294 : -0.111) * size
    const w = lip ? 0.18 : 0.119,
      h = lip ? 0.09 : 0.078
    const bounds = [
      clamp(Math.round(x - w * size), 0, width - 1),
      clamp(Math.round(y - h * size), 0, height - 1),
      clamp(Math.round(x + w * size), 1, width),
      clamp(Math.round(y + h * size), 1, height),
    ]
    const [x0, y0, x1, y1] = bounds
    let sum = 0
    for (let v = y0; v < y1; v++) for (let u = x0; u < x1; u++) sum += gray[v * width + u]
    const mean = sum / ((x1 - x0) * (y1 - y0))
    let px = 0,
      py = 0,
      n = 0.001
    for (let v = y0; v < y1; v++)
      for (let u = x0; u < x1; u++) {
        const index = v * width + u
        const r = ((u - x) / (size * w)) ** 2 + ((v - y) / (size * h)) ** 2
        const red = rgba[index * 4] - rgba[index * 4 + 1]
        const diff = Math.max(0, mean - gray[index] + (lip ? red * 0.48 : 0))
        const weight = diff * diff * Math.max(0, 1.2 - r)
        px += (u - x) * weight
        py += (v - y) * weight
        n += weight
      }
    return [x + px / n, y + py / n]
  }
  const leftEye = refine('left'),
    rightEye = refine('right'),
    mouth = refine('mouth')
  const angle = (Math.atan2(rightEye[1] - leftEye[1], rightEye[0] - leftEye[0]) * 180) / Math.PI
  const nose = [(0.5 * (leftEye[0] + rightEye[0]) + mouth[0]) * 0.5, cy + 0.127 * size]
  return {
    x: cx - 0.46 * size,
    y: cy - 0.61 * size,
    width: 0.92 * size,
    height: size * 1.252,
    angle,
    leftEye,
    rightEye,
    nose,
    mouth,
  }
}
export function portableFaces(image, model, threshold = 34) {
  const { width, height, data } = image
  check(width * height <= 1600000 && data.length === width * height * 4, '请使用缩略图进行检测')
  let locate = finders.get(model)
  if (!locate) {
    locate = finder(model)
    finders.set(model, locate)
  }
  const gray = new Uint8Array(width * height)
  for (let j = 0, i = 0; j < gray.length; j++, i += 4)
    gray[j] = (((data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8) * data[i + 3]) / 255
  return group(locate(gray, width, height), threshold).map((hit) => estimate(gray, data, width, height, hit))
}
function smallImage(c, limit) {
  const s = Math.min(1, limit / Math.max(c.width, c.height))
  if (s === 1) return c
  const view = surface(Math.max(1, Math.round(c.width * s)), Math.max(1, Math.round(c.height * s)))
  const g = view.getContext('2d')
  g.imageSmoothingQuality = 'high'
  g.drawImage(c, 0, 0, view.width, view.height)
  return view
}
export function placeFace(face, a, b, dx = 0, dy = 0) {
  const out = {
    ...face,
    x: face.x * a + dx,
    y: face.y * b + dy,
    width: face.width * a,
    height: face.height * b,
  }
  for (const k of ['leftEye', 'rightEye', 'nose', 'mouth', 'chin'])
    if (face[k]) out[k] = [face[k][0] * a + dx, face[k][1] * b + dy]
  return out
}
function visionRegion(set) {
  const rect = set.box
  const [x, y] = rect[0],
    w = rect[1][0],
    h = rect[1][1]
  function center(points, u, v) {
    if (!points?.length) return [x + u * w, y + v * h]
    const n = points.length
    return points.reduce(([a, b], [c, d]) => [a + c / n, b + d / n], [0, 0])
  }
  let leftEye = center(set.leftEye, 0.29, 0.43),
    rightEye = center(set.rightEye, 0.71, 0.43)
  if (leftEye[0] > rightEye[0]) [leftEye, rightEye] = [rightEye, leftEye]
  const nose = center(set.nose, 0.5, 0.62),
    mouth = center(set.mouth, 0.5, 0.77)
  const angle = (Math.atan2(rightEye[1] - leftEye[1], rightEye[0] - leftEye[0]) * 180) / Math.PI
  const chin = set.contour?.reduce((a, p) => (a[1] > p[1] ? a : p))
  return {
    x,
    y: y - h * 0.14,
    width: w,
    height: h * 1.14,
    angle,
    leftEye,
    rightEye,
    nose,
    mouth,
    ...(chin ? { chin } : {}),
  }
}
export async function detectRegions(source, { model, provider, engine = 'auto', origin = { x: 0, y: 0 } }) {
  let found = [],
    method,
    preview
  const vision = typeof provider === 'function' ? provider : provider?.vision
  check(['auto', 'offline', 'vision', 'portable'].includes(engine), '不支持的人脸检测方式')
  if ((engine === 'auto' || engine === 'vision') && vision) {
    try {
      preview = smallImage(source, 1600)
      const r = await vision({ kind: 'landmarks', png: preview.toDataURL('image/png').split(',')[1] })
      check(Array.isArray(r.landmarks), '本机组件没有返回五官位置，请更新 Mac 版')
      found = r.landmarks.slice(0, 32).map(visionRegion)
      method = 'vision'
    } catch (e) {
      if (engine === 'vision') throw e
    }
  } else check(engine !== 'vision', '当前环境没有本机 Vision 组件')
  if (!found.length && (engine === 'auto' || engine === 'offline') && provider?.offline) {
    try {
      preview = smallImage(source, 1600)
      const image = preview.getContext('2d').getImageData(0, 0, preview.width, preview.height)
      const result = await provider.offline(detectionPixels(image, 'landmarks'))
      found = result.landmarks.slice(0, 32).map(visionRegion)
      method = 'offline'
    } catch (error) {
      if (engine === 'offline') throw error
    }
  } else check(engine !== 'offline', '此环境未加载离线人脸模型')
  if (!found.length && (engine === 'portable' || engine === 'auto')) {
    preview = smallImage(source, 800)
    found = portableFaces(preview.getContext('2d').getImageData(0, 0, preview.width, preview.height), model)
    method = 'portable'
  }
  const faces = found
    .map((a) =>
      placeFace(a, source.width / preview.width, source.height / preview.height, origin.x, origin.y),
    )
    .sort((a, b) => a.x + a.width / 2 - b.x - b.width / 2)
  return { engine: method, faces }
}
