import { check, number } from './surface.js'
import { quadBounds } from './projective.js'

export const warpTypes = [
  'none',
  'arc',
  'arcLower',
  'arcUpper',
  'arch',
  'bulge',
  'shellLower',
  'shellUpper',
  'flag',
  'wave',
  'fish',
  'rise',
  'fisheye',
  'inflate',
  'squeeze',
  'twist',
  'custom',
  'cylinder',
]
const px = (value) => ({ units: 'Pixels', value })
const bounds = (w, h) => ({ left: px(0), top: px(0), right: px(w), bottom: px(h) })
const at = (i, w, a) => (i === 0 ? 0 : i === a.length - 1 ? 1 : a[i] / w)
export function scaledWarp(p, w, h) {
  const old = p.warp
  if (!old || (w === p.width && h === p.height)) return old
  const src = old.customEnvelopeWarp
  const b = old.bounds
  const sx = w / (p.width || w),
    sy = h / (p.height || h)
  const x0 = b?.left?.value || 0,
    y0 = b?.top?.value || 0
  const warp = { ...old, bounds: bounds(w, h) }
  if (src)
    warp.customEnvelopeWarp = {
      ...src,
      meshPoints: src.meshPoints.map(({ x, y }) => ({ x: (x - x0) * sx, y: (y - y0) * sy })),
      quiltSliceX: src.quiltSliceX?.map((x) => (x - x0) * sx),
      quiltSliceY: src.quiltSliceY?.map((y) => (y - y0) * sy),
    }
  if (old.style === 'cylinder' && old.values)
    warp.values = old.values.map((v, i) => (i > 3 ? v : i % 2 ? (v - y0) * sy : (v - x0) * sx))
  return warp
}
export function editWarp(p, o) {
  const w = p.width,
    h = p.height
  const style = o.style ?? (o.points ? 'custom' : p.warp?.style || 'none')
  check(warpTypes.includes(style), '未知的变形方式')
  const prior = p.warp?.style === style ? p.warp : null
  const rotate = o.rotate ?? prior?.rotate ?? 'horizontal'
  check(['horizontal', 'vertical'].includes(rotate), '变形方向无效')
  const warp = {
    style,
    rotate,
    bounds: bounds(w, h),
    uOrder: 4,
    vOrder: 4,
    value: number(o.bend ?? prior?.value ?? 0, -100, 100),
    perspective: number(o.perspective ?? prior?.perspective ?? 0, -100, 100),
    perspectiveOther: number(o.perspectiveOther ?? prior?.perspectiveOther ?? 0, -100, 100),
  }
  if (style === 'custom') {
    const columns = number(o.columns ?? prior?.deformNumCols ?? 4, 4, 61, true)
    const rows = number(o.rows ?? prior?.deformNumRows ?? 4, 4, 61, true)
    check((columns - 1) % 3 === 0 && (rows - 1) % 3 === 0, '网格行列应为 4、7、10 等三次曲线控制点数')
    const points = o.points ?? prior?.customEnvelopeWarp?.meshPoints?.map((t) => [t.x, t.y])
    check(Array.isArray(points) && points.length === rows * columns, '变形控制点数量与网格不一致')
    warp.customEnvelopeWarp = {
      meshPoints: points.map((v) => {
        check(Array.isArray(v) && v.length === 2, '请为每个网格点提供两个坐标')
        return { x: number(v[0]), y: number(v[1]) }
      }),
    }
    if (rows > 4 || columns > 4) {
      warp.deformNumRows = rows
      warp.deformNumCols = columns
      const slices = (n, w) => Array.from({ length: (n - 1) / 3 + 1 }, (_, i) => (w * i * 3) / (n - 1))
      warp.customEnvelopeWarp.quiltSliceX =
        (columns === prior?.deformNumCols && prior.customEnvelopeWarp?.quiltSliceX) || slices(columns, w)
      warp.customEnvelopeWarp.quiltSliceY =
        (rows === prior?.deformNumRows && prior.customEnvelopeWarp?.quiltSliceY) || slices(rows, h)
    }
  } else if (style === 'cylinder') {
    warp.values = [0, h, w, 0, 0.5, 0.5, 0.5 + warp.value * 0.0025]
    delete warp.value
  }
  return warp
}
const bernstein = (t) => [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3]
function customSampler(p) {
  const w = p.warp,
    m = w?.customEnvelopeWarp?.meshPoints
  const cols = w.deformNumCols || 4,
    rows = w.deformNumRows || 4
  check(
    (cols - 1) % 3 === 0 &&
      (rows - 1) % 3 === 0 &&
      cols >= 4 &&
      rows >= 4 &&
      m?.length === cols * rows &&
      m.length <= 100000,
    '暂时无法重绘此变形网格',
  )
  const e = w.customEnvelopeWarp
  const x0 = w.bounds?.left?.value || 0,
    y0 = w.bounds?.top?.value || 0
  const width = w.bounds?.right?.value - x0 || p.width,
    height = w.bounds?.bottom?.value - y0 || p.height
  const xs = e.quiltSliceX,
    ys = e.quiltSliceY
  const identity = m.every(
    ({ x, y }, i) =>
      Math.abs((x - x0) / width - (i % cols) / (cols - 1)) < 1e-6 &&
      Math.abs((y - y0) / height - Math.floor(i / cols) / (rows - 1)) < 1e-6,
  )
  if (identity && !xs && !ys) return
  function basis(v, slices, size, count) {
    const n = (count - 1) / 3
    let i = Math.min(n - 1, Math.floor(v * n)),
      t = v * n - i
    if (slices?.length === n + 1) {
      i = 0
      while (i < n - 1 && v > at(i + 1, size, slices)) i++
      const a = at(i, size, slices),
        b = at(i + 1, size, slices)
      t = (v - a) / (b - a || 1)
    }
    return [3 * i, bernstein(t)]
  }
  return (u, v) => {
    const [x, wx] = basis(u, xs, width, cols),
      [y, wy] = basis(v, ys, height, rows)
    let a = 0,
      b = 0
    for (let j = 0; j < 4; j++)
      for (let i = 0; i < 4; i++) {
        const q = m[(j + y) * cols + i + x],
          s = wx[i] * wy[j]
        a += q.x * s
        b += q.y * s
      }
    return [a, b]
  }
}
function presetSampler(p) {
  const warp = p.warp
  const vertical = warp.rotate === 'vertical'
  const aspect = vertical ? p.height / p.width : p.width / p.height
  let k = (warp.value || 0) / 100
  const cx = warp.values?.[4] ?? 0.5,
    cy = warp.values?.[5] ?? 0.5
  return (u, v) => {
    let x = (vertical ? v : u) - 0.5,
      y = (vertical ? u : v) - 0.5
    const a = x,
      b = y,
      z = 1 - 4 * x * x,
      r = Math.min(1, Math.hypot(2 * x, 2 * y))
    switch (warp.style) {
      case 'arc': {
        if (Math.abs(k) < 1e-6) break
        const angle = k * Math.PI * a,
          R = aspect / (k * Math.PI)
        x = ((R + b) * Math.sin(angle)) / aspect
        y = (R + b) * Math.cos(angle) - R
        break
      }
      case 'arcLower':
        y += k * z * (y + 0.5)
        break
      case 'arcUpper':
        y -= k * z * (0.5 - y)
        break
      case 'arch':
        y -= k * z * aspect * 0.5
        break
      case 'bulge':
        y *= 1 + k * z
        break
      case 'shellLower':
        x *= 1 + k * b
        y += k * z * (0.5 + b)
        break
      case 'shellUpper':
        x *= 1 - k * b
        y -= k * z * (0.5 - b)
        break
      case 'flag':
        y += k * Math.sin(a * Math.PI * 2) * (0.8 + 0.4 * b) * 0.5
        break
      case 'wave':
        y += k * Math.sin(a * Math.PI * 2) * 0.5
        break
      case 'fish':
        y *= 1 + k * Math.sin(a * Math.PI * 2)
        break
      case 'rise':
        y -= k * Math.sin(a * Math.PI) * 0.5
        break
      case 'fisheye':
        x *= 1 + k * (1 - r)
        y *= 1 + k * (1 - r)
        break
      case 'inflate':
        x *= 1 + k * (1 - 4 * b * b) * 0.5
        y *= 1 + k * z * 0.5
        break
      case 'squeeze':
        x *= 1 - k * (1 - 4 * b * b) * 0.5
        y *= 1 + k * z * 0.5
        break
      case 'twist': {
        const t = k * Math.PI * (1 - r)
        x = a * Math.cos(t) - (b * Math.sin(t)) / aspect
        y = a * Math.sin(t) * aspect + b * Math.cos(t)
        break
      }
      case 'cylinder': {
        const bend = (warp.values?.[6] ?? 0.5) - 0.5
        const theta = (a + 0.5 - cx) * Math.PI
        x = Math.sin(theta) * 0.5
        y += Math.cos(theta) * bend * aspect * (cy + 0.5)
        break
      }
    }
    y *= 1 + ((warp.perspective || 0) * a) / 50
    x *= 1 + ((warp.perspectiveOther || 0) * b) / 50
    return vertical ? [y, x] : [x, y]
  }
}
// Use shared vertices for adjacent cubic patches. Normalize the actual
// deformed envelope into the smart object's projected destination box.
export function deformationMesh(p) {
  if (!p.warp || p.warp.style === 'none') return
  const sampler = p.warp.style === 'custom' ? customSampler(p) : presetSampler(p)
  if (!sampler) return
  const { width, height } = quadBounds(p.nonAffineTransform || p.transform)
  const steps = (size, count) => Math.min(240, Math.max(32, Math.ceil(size / 8), ((count || 4) - 1) * 3))
  const X = steps(width, p.warp.deformNumCols),
    Y = steps(height, p.warp.deformNumRows)
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  const mesh = []
  for (let j = 0; j <= Y; j++) {
    const row = []
    for (let i = 0; i <= X; i++) {
      const u = i / X,
        v = j / Y,
        [x, y] = sampler(u, v)
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
      row.push([x, y, u, v])
    }
    mesh.push(row)
  }
  check(maxX > minX && maxY > minY, '变形网格范围无效')
  for (const row of mesh)
    for (const pt of row) {
      pt[0] = (pt[0] - minX) / (maxX - minX)
      pt[1] = (pt[1] - minY) / (maxY - minY)
    }
  if (mesh.every((row) => row.every(([x, y, u, v]) => Math.abs(x - u) + Math.abs(y - v) < 1e-8))) return
  return mesh
}
