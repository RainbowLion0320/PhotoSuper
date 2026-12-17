import { check } from './surface.js'
import { maskView, maskData, normalizedOutput } from './precision.js'
import { samplingTarget, homography, project, placementTransforms, rectangleQuad } from './projective.js'
import { editWarp, deformationMesh } from './deformation.js'
import { pointOnLayer } from './align-plan.js'
import { userMask, setUserMask } from './user-mask.js'

// Perspective placements first map the source to its current cached layer.
// Interpolate the resulting curved placement as a tensor product of cubic
// Bezier patches. The embedded artwork itself stays byte-identical.
function warpPlacement(layer, pose) {
  const p = layer.placedLayer
  const map = homography(p.nonAffineTransform || p.transform)
  const [x0, y0, x1, y1] = pose.bounds.frame,
    w = x1 - x0,
    h = y1 - y0
  const quad = rectangleQuad(x0, y0, w, h)
  const old = deformationMesh(p)
  function original(u, v) {
    if (!old) return [u, v]
    const r = old.length - 1,
      c = old[0].length - 1
    const x = Math.min(c - 1, Math.floor(u * c)),
      y = Math.min(r - 1, Math.floor(v * r))
    const a = u * c - x,
      b = v * r - y
    return [0, 1].map(
      (k) =>
        (old[y][x][k] * (1 - a) + old[y][x + 1][k] * a) * (1 - b) +
        (old[y + 1][x][k] * (1 - a) + old[y + 1][x + 1][k] * a) * b,
    )
  }
  const columns = old ? 37 : 25,
    rows = old ? 31 : 19,
    points = []
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const [x, y] = project(map, ...original(i / (columns - 1), j / (rows - 1)))
      const [u, v] = pointOnLayer(pose, x - layer.left, y - layer.top)
      points.push([(p.width * (u - x0)) / w, (p.height * (v - y0)) / h])
    }
  // Interpolate samples at 0, 1/3, 2/3 and 1, then solve for the handles.
  function handles(i, s) {
    const a = points[i],
      b = points[i + s],
      c = points[i + 2 * s],
      d = points[i + 3 * s]
    for (let k = 0; k < 2; k++) {
      const m = 27 * b[k] - 8 * a[k] - d[k],
        n = 27 * c[k] - a[k] - 8 * d[k]
      b[k] = (2 * m - n) / 18
      c[k] = (2 * n - m) / 18
    }
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < columns - 1; i += 3) handles(j * columns + i, 1)
  for (let i = 0; i < columns; i++) for (let j = 0; j < rows - 1; j += 3) handles(j * columns + i, columns)
  return {
    ...p,
    ...placementTransforms(quad),
    warp: editWarp({ ...p, warp: undefined }, { style: 'custom', rows, columns, points }),
  }
}

function scalarTarget(layer, mask, depth, w, h, mode) {
  const canvas = mask.canvas,
    W = canvas.width,
    H = canvas.height
  const raw = maskData(canvas, depth)?.data || canvas.getContext('2d').getImageData(0, 0, W, H).data
  const dx = layer.left - (mask.left || 0),
    dy = layer.top - (mask.top || 0)
  const scale = depth === 32 ? 1 : depth === 16 ? 65535 : 255
  const outside = ((mask.defaultColor ?? 255) * scale) / 255
  const out =
    depth > 8
      ? normalizedOutput(w, h, depth)
      : { width: w, height: h, data: new Uint8ClampedArray(4 * w * h) }
  function at(x, y) {
    return x >= 0 && x < W && y >= 0 && y < H ? raw[4 * (y * W + x)] : outside
  }
  return {
    store(i, u, v) {
      const X = u + dx - 0.5,
        Y = v + dy - 0.5,
        x = Math.floor(X),
        y = Math.floor(Y),
        a = X - x,
        b = Y - y
      const sample =
        mode === 'nearest'
          ? at(Math.round(X), Math.round(Y))
          : (at(x, y) * (1 - a) + at(x + 1, y) * a) * (1 - b) +
            (at(x, y + 1) * (1 - a) + at(x + 1, y + 1) * a) * b
      out.data[i] = out.data[i + 1] = out.data[i + 2] = depth === 32 ? sample : Math.round(sample)
      out.data[i + 3] = scale
    },
    finish: () => maskView(out),
  }
}
export function checkCurved(doc, l) {
  check(
    doc.mode === 'RGB' || doc.mode === 'Grayscale',
    '圆柱和球面投影请使用 RGB 或灰度图层，其他颜色模式可使用平面投影',
  )
  check(
    !l.locked &&
      !l.protected?.position &&
      !l.protected?.composite &&
      !l.protected?.transparency &&
      !l.transparencyProtected,
    '弯曲投影需要未锁定的图层',
  )
  check(l.type === 'pixel' || l.placedLayer, '弯曲投影需要像素图层或智能对象')
  check(
    !l.extraLayerChannels?.length &&
      !l.vectorMask &&
      !l.realMask &&
      !l.mask?.fromVectorData &&
      !l.compStates &&
      !l.frameStates &&
      !l.timeline,
    '此图层带有独立路径、额外通道或多个状态，请先转为单独的智能对象',
  )
  check(!l.placedLayer?.filter, '弯曲投影前请先将智能滤镜嵌套进新的智能对象')
  const m = userMask(l)
  if (m?.canvas)
    check(
      m.left >= l.left &&
        m.top >= l.top &&
        m.left + m.canvas.width <= l.left + l.canvas.width &&
        m.top + m.canvas.height <= l.top + l.canvas.height,
      '蒙版超出图层范围，弯曲投影前请先嵌入智能对象',
    )
}
export function projectLayer(doc, l, pose, mode, mark) {
  checkCurved(doc, l)
  const { left, top, right, bottom } = pose.bounds,
    w = right - left,
    h = bottom - top
  const { camera, f, origin, sphere } = pose
  const M = camera.inverse
  const src = l.canvas,
    W = src.width,
    H = src.height
  const target = samplingTarget(src, w, h, doc.depth, mode)
  const mask = userMask(l)
  const scalar = mask?.canvas && scalarTarget(l, mask, doc.depth, w, h, mode)
  const sin = new Float64Array(w),
    cos = new Float64Array(w)
  for (let x = 0; x < w; x++) {
    const a = (left + x + 0.5 - origin[0]) / f
    sin[x] = Math.sin(a)
    cos[x] = Math.cos(a)
  }
  for (let y = 0; y < h; y++) {
    const b = (top + y + 0.5 - origin[1]) / f,
      Y = sphere ? Math.tan(b) : b
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      const X = sin[x],
        Z = cos[x]
      const z = M[6] * X + M[7] * Y + M[8] * Z
      if (z <= 1e-8) continue
      const k = camera.f / z
      const u = (M[0] * X + M[1] * Y + M[2] * Z) * k + W / 2
      const v = (M[3] * X + M[4] * Y + M[5] * Z) * k + H / 2
      if (scalar) scalar.store(i, u, v)
      if (u < 0 || v < 0 || u >= W || v >= H) continue
      target.sample(u / W, v / H, mode === 'bicubic')
      target.store(i, 1)
    }
  }
  if (l.placedLayer) {
    l.placedLayer = warpPlacement(l, pose)
    mark(l, 'smartTransform', 'smartWarp')
  }
  if (scalar) setUserMask(doc, l, { ...mask, left, top, right, bottom, canvas: scalar.finish() }, mark)
  if (l.referencePoint) {
    const [x, y] = pointOnLayer(pose, l.referencePoint.x - l.left, l.referencePoint.y - l.top)
    l.referencePoint = { x, y }
    mark(l, 'fxrp')
  }
  if (l.background) {
    l.background = false
    mark(l, 'regularLayer')
  }
  Object.assign(l, {
    left,
    top,
    right,
    bottom,
    canvas: target.finish(),
    prePaint: null,
    sampleMap: null,
    resampled: true,
  })
  mark(l, 'pixels', 'position')
}
