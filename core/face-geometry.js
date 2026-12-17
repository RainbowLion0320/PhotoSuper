import { check, number } from './surface.js'
import { gridValue } from './liquify-mesh.js'

export const faceAreas = {
  eyes: '眼睛',
  nose: '鼻子',
  mouth: '嘴部',
  shape: '脸型',
}
export const faceFields = {
  eyes: { eyeSize: '大小', eyeHeight: '高度', eyeWidth: '宽度', eyeTilt: '倾斜', eyeDistance: '间距' },
  nose: { noseHeight: '高度', noseWidth: '宽度' },
  mouth: { smile: '微笑', upperLip: '上唇', lowerLip: '下唇', mouthWidth: '宽度', mouthHeight: '高度' },
  shape: { forehead: '前额', chin: '下巴高度', jaw: '下颌线', faceWidth: '脸部宽度' },
}
export const faceSides = ['left', 'right']
export const eyeKey = (side, key) => side + key[0].toUpperCase() + key.slice(1)
export const eyeFields = Object.keys(faceFields.eyes).filter((k) => k !== 'eyeDistance')
export const faceParameters = Object.freeze([
  ...Object.values(faceFields).flatMap((o) => Object.keys(o)),
  ...faceSides.flatMap((side) => eyeFields.map((key) => eyeKey(side, key))),
])
export const facePoints = { leftEye: '左眼', rightEye: '右眼', nose: '鼻子', mouth: '嘴部', chin: '下巴' }
function matrix(face) {
  const { x, y, width: w, height: h, angle = 0 } = face
  number(x)
  number(y)
  number(w, 8, 65536)
  number(h, 8, 65536)
  const rad = (number(angle, -360, 360) * Math.PI) / 180
  const cx = x + w / 2,
    cy = y + h / 2
  const c = Math.cos(rad),
    s = Math.sin(rad)
  const project = (a, b) => [cx + a * c - b * s, cy + a * s + b * c]
  const point = (u, v) => project((u - 0.5) * w, (v - 0.5) * h)
  function local([x, y]) {
    return [(x - cx) * c + (y - cy) * s, (y - cy) * c - (x - cx) * s]
  }
  return { cx, cy, w, h, c, s, project, point, local }
}
export function faceGeometry(face) {
  const m = matrix(face)
  const defaults = {
    leftEye: [0.303, 0.394],
    rightEye: [0.697, 0.394],
    nose: [0.5, 0.578],
    mouth: [0.5, 0.722],
    chin: [0.5, 0.973],
  }
  const nodes = {}
  for (const [k, pt] of Object.entries(defaults)) {
    const value = face[k] ?? m.point(...pt)
    check(Array.isArray(value) && value.length === 2, '需要有效的五官位置')
    number(value[0])
    number(value[1])
    nodes[k] = value
  }
  return { ...m, ...nodes }
}
export function moveFace(face, x, y) {
  const shifted = { ...face, x: face.x + x, y: face.y + y }
  for (const k in facePoints) if (face[k]) shifted[k] = [face[k][0] + x, face[k][1] + y]
  return shifted
}
export function transformFace(face, next) {
  const m = matrix(face)
  const result = { ...face, ...next },
    r = matrix(result)
  for (const k in facePoints)
    if (face[k]) {
      const [x, y] = m.local(face[k])
      result[k] = r.project((x * r.w) / m.w, (y * r.h) / m.h)
    }
  return result
}
const bell = (u, v) => {
  const t = 1 - u * u - v * v
  return t > 0 ? t * t * (3 - 2 * t) : 0
}
function parameters(changes) {
  const result = {}
  for (const k of Object.keys(changes)) {
    check(faceParameters.includes(k), '未知的人脸调整项目 ' + k)
    result[k] = number(changes[k], -100, 100) / 100
  }
  return result
}
const strength = (x) => x / (1 + 0.34 * Math.abs(x))
// All shapes use smooth, compact support. A fixed local frame allows
// tilted portraits. The mesh is composed once with the input displacement,
// independent of the order in which individual sliders were adjusted.
function deformation(m, a) {
  const { w, h } = m
  const eyes = faceSides.map((side, i) => {
    const [x, y] = m.local(m[side + 'Eye'])
    const get = (k) => a[eyeKey(side, k)] ?? a[k] ?? 0
    return {
      x,
      y,
      dir: i ? 1 : -1,
      scaleX: strength(get('eyeSize') * 0.47 + get('eyeWidth') * 0.34),
      scaleY: strength(get('eyeSize') * 0.47 + get('eyeHeight') * 0.55),
      tilt: get('eyeTilt') * 0.35,
    }
  })
  const ex = eyes[1].x - eyes[0].x,
    ey = eyes[1].y - eyes[0].y
  const middleX = (eyes[1].x + eyes[0].x) * 0.5,
    middleY = (eyes[1].y + eyes[0].y) * 0.5
  const fadeDistance = Math.max(0.01, (ex * ex + ey * ey) * 0.11)
  const [nx, ny] = m.local(m.nose),
    [mx, my] = m.local(m.mouth),
    [cx, cy] = m.local(m.chin)
  const gap = (a.eyeDistance || 0) * w * 0.067
  const nw = strength((a.noseWidth || 0) * 0.46),
    nh = (a.noseHeight || 0) * h * 0.079
  const mw = strength((a.mouthWidth || 0) * 0.39),
    mh = strength((a.mouthHeight || 0) * 0.49),
    smile = (a.smile || 0) * h * 0.059
  const upper = (a.upperLip || 0) * h * 0.029,
    lower = (a.lowerLip || 0) * h * 0.034
  const chin = (a.chin || 0) * h * 0.12,
    forehead = (a.forehead || 0) * h * 0.12
  const jaw = (a.jaw || 0) * w * 0.105,
    faceWidth = (a.faceWidth || 0) * w * 0.113
  return (x, y, out) => {
    let dx = 0,
      dy = 0
    for (const eye of eyes) {
      const u = x - eye.x,
        v = y - eye.y
      // Keep independent eye controls on their side of the bridge, also
      // on rotated faces and after manually moving the reference points.
      const fade = Math.max(
        0,
        Math.min(1, (eye.dir * ((x - middleX) * ex + (y - middleY) * ey)) / fadeDistance),
      )
      const t = bell(u / (0.218 * w), v / (0.147 * h)) * fade * fade * (3 - 2 * fade)
      dx += (eye.scaleX * u + eye.dir * gap + eye.dir * eye.tilt * v) * t
      dy += (eye.scaleY * v - eye.dir * eye.tilt * u) * t
    }
    if (nh || nw) {
      const u = x - nx,
        v = y - ny
      const t = bell(u / (0.213 * w), v / (0.206 * h))
      dx += t * u * nw
      dy -= t * nh
    }
    if (mw || mh || smile || upper || lower) {
      const u = x - mx,
        v = y - my
      const t = bell(u / (w * 0.315), v / (h * 0.147))
      dx += mw * u * t
      dy += mh * v * t
      dy -= smile * bell((Math.abs(u) - w * 0.148) / (w * 0.161), v / (h * 0.12))
      dy -= upper * bell(u / (w * 0.22), (v + h * 0.033) / (h * 0.061))
      dy += lower * bell(u / (w * 0.235), (v - h * 0.04) / (h * 0.064))
    }
    const sign = x < 0 ? -1 : 1
    if (faceWidth) dx += sign * faceWidth * bell((Math.abs(x) - 0.42 * w) / (0.32 * w), y / (h * 0.693))
    if (jaw)
      dx +=
        sign * jaw * bell((Math.abs(x - cx) - w * 0.347) / (w * 0.285), (y - cy + h * 0.171) / (h * 0.302))
    if (chin) dy += chin * bell((x - cx) / (0.384 * w), (y - cy) / (0.207 * h))
    if (forehead) dy -= forehead * bell(x / (w * 0.55), (y + h * 0.365) / (h * 0.32))
    out[0] = dx * m.c - dy * m.s
    out[1] = dx * m.s + dy * m.c
  }
}
export function faceMesh(state, records) {
  check(Array.isArray(records) && records.length <= 32, '单次最多调整 32 张脸')
  const { frozen, sx, sy } = state
  let mesh = state.mesh
  let area = 0
  for (const entry of records) {
    const m = faceGeometry(entry.region)
    const a = parameters(entry.adjust)
    if (!Object.values(a).some(Boolean)) continue
    const { cols, rows } = mesh
    const radius = Math.hypot(m.w, m.h) * 0.82
    const x = m.cx - state.x,
      y = m.cy - state.y
    const x0 = Math.max(0, Math.floor((x - radius) / sx)),
      y0 = Math.max(0, Math.floor((y - radius) / sy))
    const x1 = Math.min(cols, Math.ceil((x + radius) / sx)),
      y1 = Math.min(rows, Math.ceil((y + radius) / sy))
    check(x1 > x0 && y1 > y0, '人脸范围在画布外')
    area += (x1 - x0) * (y1 - y0)
    check(area <= 32000000, '请分批处理人脸')
    const point = deformation(m, a),
      v = [0, 0],
      p = [0, 0]
    if (mesh === state.mesh) mesh = { ...mesh, values: mesh.values.slice() }
    // Stage only the changed rectangle before composing overlapping faces.
    // Thirty small faces should not require thirty full image-sized copies.
    const stride = (x1 - x0) * 2
    const patch = new Float32Array(stride * (y1 - y0))
    for (let j = y0; j < y1; j++) {
      const k = 2 * (j * cols + x0)
      patch.set(mesh.values.subarray(k, k + stride), (j - y0) * stride)
    }
    for (let row = y0; row < y1; row++)
      for (let col = x0; col < x1; col++) {
        const i = row * cols + col
        if (frozen[i] === 255) continue
        const px = (col + 0.5) * sx - x,
          py = (row + 0.5) * sy - y
        point(px * m.c + py * m.s, py * m.c - px * m.s, v)
        if (!v[0] && !v[1]) continue
        const weight = 1 - frozen[i] / 255,
          dx = (-v[0] * weight) / sx,
          dy = (-v[1] * weight) / sy
        gridValue(mesh, col + dx, row + dy, p)
        const pos = (row - y0) * stride + 2 * (col - x0)
        patch[pos] = p[0] + dx
        patch[pos + 1] = p[1] + dy
      }
    for (let j = y0; j < y1; j++) {
      const k = (j - y0) * stride
      mesh.values.set(patch.subarray(k, k + stride), 2 * (j * cols + x0))
    }
  }
  return mesh
}
