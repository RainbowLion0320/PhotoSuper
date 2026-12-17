import { check, dimensions, number } from './surface.js'
import { readMesh, newMesh, writeMesh, applyMesh, scaledMesh, resizeMesh } from './liquify-mesh.js'
import { liquidState, paintLiquify } from './liquify-brush.js'
import { sampleField } from './warp-map.js'
import { faceMesh } from './face-geometry.js'
import { selectionWeight } from './selection-mask.js'
import { calculateSelection } from './selection.js'

export const liquidSources = ['selection', 'mask', 'transparency', 'vector', 'channel']
export function freezeMask(d, l, o) {
  const k = o.freeze ?? (o.freezeChannel != null ? 'channel' : undefined)
  if (!k) return
  check(liquidSources.includes(k), '无法使用此冻结来源')
  const selection =
    k === 'selection' ? d.selection : calculateSelection(d, { kind: k, index: o.freezeChannel }, l)
  check(selection, '冻结范围为空')
  return (x, y) => selectionWeight(selection, x, y)
}
// Adobe puts the nontransparent part of the filter input (not the
// transformed layer bounding rectangle) into the first v4 rectangle.
export function liquidBounds(image, box) {
  const { width: w, height: h } = image.canvas
  const ctx = image.canvas.getContext('2d')
  let top = h,
    left = w,
    right = 0,
    bottom = 0
  for (let y = 0; y < h; y += 128) {
    const rows = Math.min(128, h - y)
    const data = ctx.getImageData(0, y, w, rows).data
    for (let r = 0, i = 3; r < rows; r++)
      for (let x = 0; x < w; x++, i += 4)
        if (data[i]) {
          if (x < left) left = x
          if (x >= right) right = x + 1
          if (y + r < top) top = y + r
          bottom = y + r + 1
        }
  }
  const dx = image.left - box.x,
    dy = image.top - box.y
  return right > left ? [dy + top, dx + left, dy + bottom, dx + right] : [0, 0, box.h, box.w]
}
export function sourceMesh(box, bytes, bounds) {
  const { w, h } = box
  if (!bytes) return newMesh(w, h, bounds)
  const mesh = readMesh(bytes)
  if (mesh.cols !== Math.ceil(w / 4) || mesh.rows !== Math.ceil(h / 4)) return resizeMesh(mesh, w, h, bounds)
  const result = resizeMesh(mesh, w, h)
  return bounds ? { ...result, bounds } : result
}
export function liquidRequest(o, existing) {
  const action = o.action ?? 'add'
  const kind = o.kind ?? existing?.type
  const changing = action === 'add' || action === 'update'
  check((!o.displacement && !o.map) || (changing && kind === 'displace'), '请使用置换滤镜加载置换图')
  check((!o.meshData && !o.liquify) || (changing && kind === 'liquify'), '请使用液化滤镜加载网格或调整笔触')
  return changing && kind === 'liquify' && (action === 'add' || o.meshData || o.liquify)
}
export function liquidCommand(d, l, o, box, existing, source = l) {
  const prefs = o.liquify || {}
  const bytes = o.meshData || (!prefs.reset && existing?.filter?.liquifyMesh)
  check(!prefs.mesh || o.meshData, '请在液化面板中手动加载网格，或使用本地 CLI')
  const bounds = bytes && existing && !prefs.mesh ? undefined : liquidBounds(source, box)
  let mesh = sourceMesh(box, bytes, bounds)
  if (prefs.strokes?.length || prefs.faces?.length) {
    const state = liquidState(mesh, freezeMask(d, l, prefs), box)
    if (prefs.strokes?.length) mesh = paintLiquify(state, prefs.strokes)
    if (prefs.faces?.length) mesh = faceMesh(state, prefs.faces)
  }
  if (prefs.amount != null) mesh = scaledMesh(mesh, prefs.amount)
  return { ...o, meshData: writeMesh(mesh) }
}
export function mapData(canvas, name) {
  const { width, height } = canvas
  dimensions(width, height)
  check(
    typeof name === 'string' && name.length >= 1 && name.length <= 4096 && !/[\x00-\x1f]/.test(name),
    '置换图名称无效',
  )
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height)
  // Flatten transparent areas over neutral gray. RGB uses channel 1 for
  // horizontal, channel 2 for vertical. On a gray plate these are the same.
  const map = new Int8Array(2 * width * height)
  for (let j = 0, i = 0; i < data.length; i += 4) {
    map[j++] = Math.round(((data[i] - 128) * data[i + 3]) / 255)
    map[j++] = Math.round(((data[i + 1] - 128) * data[i + 3]) / 255)
  }
  return { name, width, height, map }
}
function cacheRequired(why) {
  const err = Error(why)
  err.useCache = true
  throw err
}
function displace(src, w, h, item) {
  const data = item.displacement
  if (!data) cacheRequired('缺少外部置换图。请编辑置换滤镜并手动重新链接该图像。')
  const f = item.filter
  const { width, height, map } = data
  dimensions(width, height)
  check(map instanceof Int8Array && map.length === width * height * 2, '无效的置换图')
  const dx = number(f.horizontalScale, -999, 999, true) / 100,
    dy = number(f.verticalScale, -999, 999, true) / 100
  const tile = f.displacementMap === 'tile'
  const edge = f.undefinedAreas === 'wrap around' ? 'wrap' : 'extend'
  const point = (x, y, p) => {
    if (tile) {
      const i = ((y % height) * width + (x % width)) * 2
      p[0] = x + map[i] * dx
      p[1] = y + map[i + 1] * dy
      return
    }
    const a = Math.max(0, Math.min(width - 1, ((x + 0.5) * width) / w - 0.5)),
      b = Math.max(0, Math.min(height - 1, ((y + 0.5) * height) / h - 0.5))
    const i = Math.floor(a),
      j = Math.floor(b),
      u = a - i,
      v = b - j
    const tl = (j * width + i) * 2,
      tr = tl + (i < width - 1 ? 2 : 0),
      bl = tl + (j < height - 1 ? width * 2 : 0),
      br = bl + tr - tl
    p[0] = x + dx * ((map[tl] * (1 - u) + map[tr] * u) * (1 - v) + (map[bl] * (1 - u) + map[br] * u) * v)
    p[1] =
      y +
      dy *
        ((map[tl + 1] * (1 - u) + map[tr + 1] * u) * (1 - v) + (map[bl + 1] * (1 - u) + map[br + 1] * u) * v)
  }
  return sampleField({ width: w, height: h, data: src }, w, h, point, 'bilinear', edge).data
}
export function distortFilter(src, w, h, item) {
  if (item.type === 'displace') return displace(src, w, h, item)
  if (item.type !== 'liquify') return
  let mesh
  try {
    mesh = readMesh(item.filter?.liquifyMesh)
  } catch (e) {
    cacheRequired('液化 · ' + e.message)
  }
  return applyMesh({ width: w, height: h, data: src }, mesh).data
}
export function distortionInfo(item) {
  if (item.type === 'liquify') {
    const bytes = item.filter?.liquifyMesh
    try {
      const { version, width, height, cols, rows } = readMesh(bytes)
      return { mesh: { version, width, height, cols, rows, bytes: bytes.length } }
    } catch {
      return { mesh: { bytes: bytes?.length, protected: true } }
    }
  }
  if (item.type === 'displace') {
    return {
      mapName: item.filter?.displacementFile?.path?.split(/[\\/]/).at(-1),
      mapLoaded: !!item.displacement,
    }
  }
}
