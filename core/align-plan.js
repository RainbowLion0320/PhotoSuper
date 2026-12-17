import { check, dimensions } from './surface.js'
import { cameraFit, cameraPoint } from './align-camera.js'
import { graphImages, planarPoses, curved } from './align-graph.js'
import { multiply3 } from './transform-plane.js'
import { projectPoints, enclosingBounds, translate } from './geometry-plan.js'
import { inverseMatrix, rectangleQuad, project } from './projective.js'

function mappingError(graph, map) {
  const errors = [],
    pairs = []
  for (const e of graph.edges) {
    const values = []
    for (const p of e.matches) {
      const [x, y] = map(e.i, p.x, p.y),
        [u, v] = map(e.j, p.u, p.v)
      const delta = Math.hypot(x - u, y - v)
      values.push(delta)
      errors.push(delta)
    }
    values.sort((a, b) => a - b)
    pairs.push({
      a: graph.ids[e.i],
      b: graph.ids[e.j],
      features: e.count,
      patches: e.refined?.length || 0,
      method: e.manual ? 'control' : e.correlation ? 'correlation' : e.view ? 'tilt' : 'features',
      fit: e.model,
      median: values[values.length >> 1],
      p90: values[Math.floor(0.9 * values.length)],
      // A small set of inliers for the inspection overlay. Never include
      // the photographs or the detection raster in action recordings.
      samples: e.matches
        .filter((p, i) => i % Math.max(1, Math.ceil(e.matches.length / 12)) === 0)
        .map(({ x, y, u, v }) => [x, y, u, v]),
    })
  }
  errors.sort((a, b) => a - b)
  const median = errors[errors.length >> 1],
    p90 = errors[Math.floor(0.9 * errors.length)]
  return { median, p90, peak: errors.at(-1), count: errors.length, pairs }
}
function cameraOptions(g, flat, solution, sphere) {
  const ref = g.images[g.anchor]
  const { f, cameras } = solution
  const evaluate = (cs) => mappingError(g, (i, x, y) => cameraPoint(cs[i], x, y, f, sphere))
  const original = evaluate(cameras)
  // A common sphere also admits per-view intrinsics. Preserve measured
  // local homographies when a pure rotation model leaves larger seams.
  if (cameras.some((c) => Math.abs(c.yaw) > Math.PI * 0.53)) return { cameras, errors: original }
  const fitted = cameras.map((c, i) => {
    const m = flat.maps[i]
    const h = multiply3(
      [1, 0, -ref.width * 0.5, 0, 1, -ref.height * 0.5, 0, 0, f],
      multiply3(m, [1, 0, (c.width * 0.5) / c.f, 0, 1, (c.height * 0.5) / c.f, 0, 0, 1 / c.f]),
    )
    const rotation = h[8] < 0 ? h.map((x) => -x) : h
    return { ...c, rotation, inverse: inverseMatrix(rotation), yaw: Math.atan2(rotation[2], rotation[8]) }
  })
  const errors = evaluate(fitted)
  return errors.median + 0.6 * errors.p90 < original.median + 0.6 * original.p90
    ? { cameras: fitted, errors }
    : { cameras, errors: original }
}
export function pointOnLayer(pose, x, y) {
  if (pose.camera) {
    const [u, v] = cameraPoint(pose.camera, x, y, pose.f, pose.sphere)
    return [u + pose.origin[0], v + pose.origin[1]]
  }
  return project(pose.matrix, x, y)
}
function outline(pose, w, h) {
  if (!pose.camera) return projectPoints(pose.matrix, rectangleQuad(0, 0, w, h))
  const points = []
  // Curved projections can reach an extremum between the corners.
  const n = Math.max(64, Math.ceil(Math.max(w, h) / 12))
  for (let i = 0; i <= n; i++) {
    const t = i / n
    points.push(
      ...pointOnLayer(pose, t * w, 0),
      ...pointOnLayer(pose, t * w, h),
      ...pointOnLayer(pose, 0, t * h),
      ...pointOnLayer(pose, w, t * h),
    )
  }
  return points
}
function bounds(points) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i],
      y = points[i + 1]
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
  }
  const left = Math.floor(x0 + 1e-6),
    top = Math.floor(y0 + 1e-6)
  const right = Math.ceil(x1 - 1e-6),
    bottom = Math.ceil(y1 - 1e-6)
  dimensions(right - left, bottom - top)
  check(
    [left, top, right, bottom].every((v) => Math.abs(v) <= 100000),
    '投影坐标过大，请切换为圆柱或球面投影',
  )
  return { left, top, right, bottom, frame: [x0, y0, x1, y1] }
}
export function alignmentPlan(frames, options = {}) {
  const g = graphImages(frames, options),
    flat = planarPoses(g)
  // Photographs from a scanner or tiled renders can be related by exact
  // integer shifts. The joint fit can perturb that by a few thousandths of
  // a pixel. Keep these shifts lossless and avoid an extra border pixel.
  if (flat.kind === 'reposition' && !g.edges.some((e) => e.manual))
    for (const m of flat.maps)
      for (const i of [2, 5]) if (Math.abs(m[i] - Math.round(m[i])) < 0.04) m[i] = Math.round(m[i])
  const ref = frames[g.anchor],
    anchor = g.images[g.anchor]
  const left = ref.left || 0,
    top = ref.top || 0
  let kind = g.kind === 'auto' ? flat.kind : g.kind
  let cameras, f, fov, errors
  const flexible =
    g.kind === 'auto' && flat.kind === 'perspective' && !options.planar && !g.edges.some((e) => e.manual)
  if (curved(kind) || flexible) {
    const solved = cameraFit(g, options)
    const yaws = solved.cameras.map((c) => c.yaw)
    const span = ((Math.max(...yaws) - Math.min(...yaws)) * 180) / Math.PI
    if (flexible && ((span + solved.fov > 92 && span > 28) || span > 70)) kind = 'cylindrical'
    if (curved(kind)) {
      ;({ f, fov } = solved)
      ;({ cameras, errors } = cameraOptions(g, flat, solved, kind === 'spherical'))
    }
  }
  if (!cameras) errors = mappingError(g, (i, x, y) => project(flat.maps[i], x, y))
  check(Number.isFinite(errors.p90), '无法验证对齐结果，请尝试其他投影')
  const poses = frames.map((l, i) => {
    const { width, height } = g.images[i]
    const base = { id: l.id, width, height }
    const pose = cameras
      ? {
          ...base,
          camera: cameras[i],
          f,
          origin: [left + anchor.width / 2, top + anchor.height / 2],
          sphere: kind === 'spherical',
        }
      : { ...base, matrix: multiply3(translate(left, top), flat.maps[i]) }
    const points = outline(pose, width, height)
    pose.bounds = bounds(points)
    if (!cameras) pose.quad = points
    return pose
  })
  const area = enclosingBounds(poses.map((p) => p.bounds))
  const { pairs, ...stats } = errors
  const status =
    stats.median > 3 * g.unit ||
    stats.p90 > 6 * g.unit ||
    pairs.some((p) => p.method === 'control' && p.p90 > 3 * g.unit)
      ? 'review'
      : 'matched'
  return { reference: ref.id, projection: kind, poses, area, pairs, ...stats, status, fov }
}
