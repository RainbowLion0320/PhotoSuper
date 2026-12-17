// LqMe and stand-alone .msh files. Offsets are backwards displacements
// in grid cells. The v4 fixture samples at the *center* of a 4px cell.
import { sampleField } from './warp-map.js'

const magic = [121, 102, 113, 76, 104, 115, 101, 77] // yfqLhseM
const maxCells = 4_300_000
const clamp = (v, n) => (v < 0 ? 0 : v > n ? n : v)
const valid = (ok, why = '无法识别此液化网格') => {
  if (!ok) throw Error(why)
}
function grid(cols, rows) {
  valid(
    Number.isInteger(cols) &&
      Number.isInteger(rows) &&
      cols > 0 &&
      rows > 0 &&
      cols <= 16384 &&
      rows <= 16384 &&
      cols * rows <= maxCells,
    '液化网格尺寸超出范围',
  )
}
function size(width, height) {
  valid(
    Number.isInteger(width) &&
      Number.isInteger(height) &&
      width > 0 &&
      height > 0 &&
      width <= 300000 &&
      height <= 300000,
    '液化图像尺寸无效',
  )
}
export function newMesh(width, height, bounds) {
  size(width, height)
  const cols = Math.ceil(width / 4),
    rows = Math.ceil(height / 4)
  grid(cols, rows)
  return {
    version: 4,
    cols,
    rows,
    width,
    height,
    bounds: bounds || [0, 0, height, width],
    values: new Float32Array(2 * cols * rows),
  }
}
function checkValues(values) {
  for (let i = 0; i < values.length; i++) valid(Math.abs(values[i]) <= 1e6, '网格中存在无效的位移')
}
function unpack(view, at, cols, rows, version) {
  const n = cols * rows * 2
  if (version === 2) valid(at + 4 * n === view.byteLength)
  const values = new Float32Array(n)
  function take(i, end) {
    valid(at + 4 * (end - i) <= view.byteLength, '液化网格数据不完整')
    for (; i < end; i++, at += 4) values[i] = view.getFloat32(at, true)
  }
  if (version === 2) take(0, n)
  else {
    const run = () => {
      valid(at + 4 <= view.byteLength, '液化网格数据不完整')
      at += 4
      return view.getUint32(at - 4, true)
    }
    for (let y = 0; y < rows; y++) {
      let x = 0
      while (x < cols) {
        x += run()
        valid(x <= cols, '网格的空白区越过行尾')
        if (x === cols) break
        const count = run()
        valid(count && x + count <= cols, '网格的变形区越过行尾')
        const i = 2 * (y * cols + x)
        take(i, i + count * 2)
        x += count
      }
    }
  }
  valid(at === view.byteLength, '网格包含未识别的附加记录，请保留原件')
  checkValues(values)
  return values
}
export function readMesh(bytes) {
  valid(bytes instanceof Uint8Array && bytes.length >= 24 && magic.every((v, i) => bytes[i + 4] === v))
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const version = view.getUint32(0),
    u = (at) => view.getUint32(at, true)
  valid(version >= 2 && version <= 4 && u(12) === 2, '暂不支持该液化网格版本')
  const cols = u(16),
    rows = u(20)
  grid(cols, rows)
  if (version < 4) {
    const values = unpack(view, 24, cols, rows, version)
    return {
      version,
      cols,
      rows,
      width: cols * 4,
      height: rows * 4,
      bounds: [0, 0, rows * 4, cols * 4],
      values,
    }
  }
  valid(bytes.length >= 64 && u(24) === 0 && u(28) === 1, '网格含多组坐标，请保留原件')
  const coords = (at) => Array.from({ length: 4 }, (_, i) => view.getInt32(at + i * 4, true))
  const bounds = coords(32),
    frame = coords(48)
  const width = frame[3] - frame[1],
    height = frame[2] - frame[0]
  size(width, height)
  const values = unpack(view, 64, cols, rows, version)
  return { version, cols, rows, width, height, bounds, frame, values }
}
export function writeMesh(mesh) {
  const { cols, rows, width, height, values } = mesh
  size(width, height)
  grid(cols, rows)
  valid(values instanceof Float32Array && values.length === cols * rows * 2)
  checkValues(values)
  const result = new Uint8Array(64 + cols * rows * 12 + 8 * rows)
  const view = new DataView(result.buffer)
  view.setUint32(0, 4)
  result.set(magic, 4)
  let at = 12
  function int(v) {
    valid(Number.isInteger(v) && v >= -0x80000000 && v <= 0x7fffffff)
    view.setInt32(at, v, true)
    at += 4
  }
  const frame = mesh.frame || [0, 0, height, width]
  const bounds = mesh.bounds || frame
  valid(
    bounds.length === 4 &&
      frame.length === 4 &&
      frame[2] - frame[0] === height &&
      frame[3] - frame[1] === width,
  )
  for (const value of [2, cols, rows, 0, 1, ...bounds, ...frame]) int(value)
  const empty = (i) => values[i] === 0 && values[i + 1] === 0
  for (let y = 0, i = 0; y < rows; y++) {
    const end = i + cols * 2
    while (i < end) {
      const start = i
      while (i < end && empty(i)) i += 2
      int((i - start) / 2)
      if (i >= end) break
      let last = i + 2
      while (last < end && !empty(last)) last += 2
      int((last - i) / 2)
      for (; i < last; i++, at += 4) view.setFloat32(at, values[i], true)
    }
  }
  return result.slice(0, at)
}

// Sample an arbitrary inverse mesh at continuous cell positions. Extend
// displacement outside the last control point instead of clamping the image.
export function gridValue(mesh, u, v, out) {
  const { cols, rows, values: p } = mesh
  const x = clamp(u, cols - 1),
    y = clamp(v, rows - 1)
  const i = Math.floor(x),
    j = Math.floor(y)
  const t = x - i,
    s = y - j
  const a = (j * cols + i) * 2,
    b = i === cols - 1 ? a : a + 2,
    c = j === rows - 1 ? a : a + cols * 2,
    d = c + b - a
  out[0] = (p[a] * (1 - t) + p[b] * t) * (1 - s) + (p[c] * (1 - t) + p[d] * t) * s
  out[1] = (p[a + 1] * (1 - t) + p[b + 1] * t) * (1 - s) + (p[c + 1] * (1 - t) + p[d + 1] * t) * s
  return out
}
export function gridSize(mesh, w = mesh.width, h = mesh.height) {
  // For an odd image size, the padded last 4px cell has the same pitch as
  // all the others. For other resolutions, scale the field to fit the frame.
  const step = (n, t, k) => (Math.ceil(n / 4) === k ? (4 * t) / n : t / k)
  return [step(mesh.width, w, mesh.cols), step(mesh.height, h, mesh.rows)]
}
export function meshPoint(mesh, w = mesh.width, h = mesh.height, amount = 1) {
  const [sx, sy] = gridSize(mesh, w, h)
  return (x, y, p) => {
    gridValue(mesh, (x + 0.5) / sx - 0.5, (y + 0.5) / sy - 0.5, p)
    p[0] = x + p[0] * sx * amount
    p[1] = y + p[1] * sy * amount
    return p
  }
}
export function resizeMesh(mesh, width, height, bounds) {
  if (width === mesh.width && height === mesh.height && !bounds) return mesh
  const target = newMesh(width, height, bounds)
  const point = meshPoint(mesh, width, height),
    p = [0, 0]
  for (let j = 0, i = 0; j < target.rows; j++)
    for (let k = 0; k < target.cols; k++) {
      const x = k * 4 + 1.5,
        y = j * 4 + 1.5
      point(x, y, p)
      target.values[i++] = (p[0] - x) / 4
      target.values[i++] = (p[1] - y) / 4
    }
  return target
}
export function scaledMesh(mesh, amount) {
  valid(Number.isFinite(amount) && amount >= -4 && amount <= 4, '液化强度超出范围')
  if (amount === 1) return mesh
  return { ...mesh, values: mesh.values.map((v) => v * amount) }
}
export function applyMesh(src, mesh, amount = 1) {
  return sampleField(
    src,
    src.width,
    src.height,
    meshPoint(mesh, src.width, src.height, amount),
    'bilinear',
    'transparent',
  )
}
