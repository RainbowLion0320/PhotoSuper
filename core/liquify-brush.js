import { gridSize, gridValue } from './liquify-mesh.js'
import { check, number } from './surface.js'
export const liquidTools = {
  forward: '向前变形',
  reconstruct: '重建',
  smooth: '平滑',
  twirl: '顺时针旋转',
  pucker: '褶皱',
  bloat: '膨胀',
  pushLeft: '左推',
  freeze: '冻结蒙版',
  thaw: '解冻蒙版',
}
export const liquidKeys = {
  forward: 'W',
  reconstruct: 'R',
  smooth: 'E',
  twirl: 'C',
  pucker: 'S',
  bloat: 'B',
  pushLeft: 'O',
  freeze: 'F',
  thaw: 'D',
}
export const liquidMaskActions = ['none', 'all', 'invert', 'reset']
const clamp = (x, l, h) => Math.max(l, Math.min(h, x))
export function liquidState(input, mask, origin = {}) {
  const mesh = { ...input, values: input.values.slice() }
  const { cols, rows, width, height } = mesh
  const [sx, sy] = gridSize(mesh)
  const x = origin.x || 0,
    y = origin.y || 0
  const frozen = new Uint8ClampedArray(cols * rows)
  if (mask) {
    // Average coverage over the cell to retain soft masks.
    for (let j = 0, i = 0; j < rows; j++)
      for (let k = 0; k < cols; k++, i++) {
        const left = clamp(Math.floor(k * sx), 0, width - 1),
          top = clamp(Math.floor(j * sy), 0, height - 1)
        const right = clamp(Math.round((k + 1) * sx), left + 1, width),
          bottom = clamp(Math.round((j + 1) * sy), top + 1, height)
        let sum = 0
        for (let a = top; a < bottom; a++) for (let b = left; b < right; b++) sum += mask(x + b, y + a)
        frozen[i] = sum / ((right - left) * (bottom - top))
      }
  }
  return { mesh, frozen, x, y, sx, sy, temp: new Float32Array(0), area: 0 }
}
function options(o) {
  const { tool = 'forward', size = 140, strength = 0.8, density = 0.5, rate = 0.5, reverse = false } = o
  check(Object.hasOwn(liquidTools, tool), '未知的液化工具')
  number(size, 1, 16384)
  for (const v of [strength, density, rate]) number(v, 0, 1)
  check(typeof reverse === 'boolean', '反向需要布尔参数')
  return { tool, r: Math.max(3, size / 2), strength, density, rate, reverse }
}
// Compose, rather than accumulate, backward fields so a later brush stroke
// deforms previous edits while the image samples stay on the initial layer.
function dab(state, o, x, y, dx, dy, pressure) {
  const { tool, density, r, reverse, rate } = o
  const { mesh, sx, sy, frozen } = state
  const { cols, rows, values: d } = mesh
  const strength = o.strength * pressure
  const horizontal = tool === 'forward' || tool === 'pushLeft'
  if (!strength || (horizontal && dx === 0 && dy === 0)) return
  const xmin = clamp(Math.ceil((x - r) / sx - 0.5), 0, cols),
    ymin = clamp(Math.ceil((y - r) / sy - 0.5), 0, rows)
  const xmax = clamp(Math.floor((x + r) / sx - 0.5) + 1, 0, cols),
    ymax = clamp(Math.floor((y + r) / sy - 0.5) + 1, 0, rows)
  if (xmin >= xmax || ymin >= ymax) return
  const stride = (xmax - xmin) * 2,
    n = (ymax - ymin) * stride
  state.area += n
  check(state.area <= 300000000, '单组液化笔触过大，请分批应用')
  const freeze = tool === 'freeze' || tool === 'thaw'
  const smooth = tool === 'smooth'
  if (state.temp.length < n) state.temp = new Float32Array(n)
  const { temp } = state
  const sign = reverse ? -1 : 1
  if (tool === 'pushLeft') [dx, dy] = [dy, -dx]
  const a = [0, 0]
  for (let j = ymin, i = 0; j < ymax; j++)
    for (let k = xmin; k < xmax; k++, i += 2) {
      const m = j * cols + k,
        p = m * 2
      const u = (k + 0.5) * sx - x,
        v = (j + 0.5) * sy - y
      const rr = (u * u + v * v) / (r * r)
      temp[i] = d[p]
      temp[i + 1] = d[p + 1]
      if (rr >= 1) continue
      const f = clamp((1 - Math.sqrt(rr)) / Math.max(0.001, 1 - density * 0.94), 0, 1)
      const t = strength * f * f * (3 - 2 * f)
      if (freeze) {
        const target = (tool === 'freeze') !== reverse ? 255 : 0
        frozen[m] += (target - frozen[m]) * t
        continue
      }
      const w = t * (1 - frozen[m] / 255)
      if (!w) continue
      if (tool === 'reconstruct') {
        const scale = 1 - w * rate
        temp[i] *= scale
        temp[i + 1] *= scale
      } else if (smooth) {
        const center = 1 - rate * w
        const left = k ? p - 2 : p,
          right = k + 1 < cols ? p + 2 : p
        const top = j ? p - 2 * cols : p,
          bottom = j + 1 < rows ? p + 2 * cols : p
        for (let c = 0; c < 2; c++)
          temp[i + c] =
            d[p + c] * center +
            (d[left + c] + d[right + c] + d[top + c] + d[bottom + c]) * 0.25 * (1 - center)
      } else {
        let tx, ty
        if (horizontal) {
          tx = -dx * w * sign
          ty = -dy * w * sign
        } else if (tool === 'twirl') {
          const angle = -w * rate * 0.46 * sign,
            s = Math.sin(angle),
            c = Math.cos(angle) - 1
          tx = u * c - v * s
          ty = v * c + u * s
        } else {
          const mag = w * rate * 0.32 * sign * (tool === 'pucker' ? 1 : -1)
          tx = mag * u
          ty = mag * v
        }
        tx /= sx
        ty /= sy
        gridValue(mesh, k + tx, j + ty, a)
        temp[i] = a[0] + tx
        temp[i + 1] = a[1] + ty
      }
    }
  if (!freeze)
    for (let j = ymin, i = 0; j < ymax; j++, i += stride)
      d.set(temp.subarray(i, i + stride), 2 * (j * cols + xmin))
}
function unpack(p, s) {
  check(Array.isArray(p) && (p.length === 2 || p.length === 3), '液化坐标需要 x、y 和可选压感')
  return [number(p[0]) - s.x, number(p[1]) - s.y, number(p[2] ?? 1, 0, 1)]
}
export function liquidStep(state, stroke, p, prev) {
  const o = options(stroke)
  const [x, y, pressure] = unpack(p, state)
  const [a, b, v] = prev ? unpack(prev, state) : [x, y, pressure]
  const dx = x - a,
    dy = y - b
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / Math.max(1, o.r * 0.18)))
  check(steps <= 20000, '液化笔触过长')
  for (let j = 1; j <= steps; j++) {
    const t = j / steps
    dab(state, o, a + dx * t, b + dy * t, dx / steps, dy / steps, v + (pressure - v) * t)
  }
}
export function paintLiquify(state, strokes) {
  check(Array.isArray(strokes) && strokes.length <= 2048, '请分批应用液化笔触')
  let count = 0
  for (const stroke of strokes) {
    if (stroke.action) {
      check(liquidMaskActions.includes(stroke.action), '未知的液化操作')
      if (stroke.action === 'reset') state.mesh.values.fill(0)
      else if (stroke.action === 'invert')
        for (let i = 0; i < state.frozen.length; i++) state.frozen[i] = 255 - state.frozen[i]
      else state.frozen.fill(stroke.action === 'all' ? 255 : 0)
      continue
    }
    const { points } = stroke
    check(
      Array.isArray(points) && points.length && (count += points.length) <= 100000,
      '请提供有效的液化轨迹',
    )
    for (let i = 0; i < points.length; i++) liquidStep(state, stroke, points[i], points[i - 1])
  }
  return state.mesh
}
