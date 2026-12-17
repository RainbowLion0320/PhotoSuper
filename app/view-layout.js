// A view owns a camera and display options, never a second editing history.
// dx/dy are offsets from the centre of its viewport in CSS pixels.
const clamp = (n, min, max) => Math.max(min, Math.min(max, n))
export function viewState(t) {
  const { dx = 0, dy = 0, zoom = 1, fitting = true, proof, lightView } = t
  return { dx, dy, zoom, fitting, proof, lightView }
}
export function fitView(view, d, width, height) {
  const padX = Math.min(86, width * 0.22)
  const padY = Math.min(82, height * 0.22)
  view.zoom = clamp(Math.min((width - padX) / d.width, (height - padY) / d.height), 0.001, 2)
  view.dx = view.dy = 0
  view.fitting = true
}
export function zoomView(view, value, x = 0, y = 0) {
  const z = clamp(value, Math.min(0.01, view.zoom), 32)
  view.dx = x - ((x - view.dx) * z) / view.zoom
  view.dy = y - ((y - view.dy) * z) / view.zoom
  view.zoom = z
  view.fitting = false
}
export function matchView(source, from, target, to, mode = 'all') {
  const zoom = mode === 'position' ? target.zoom : source.zoom
  const location = mode === 'zoom' ? target : source
  const doc = mode === 'zoom' ? to : from
  target.dx = (location.dx / location.zoom / doc.width) * zoom * to.width
  target.dy = (location.dy / location.zoom / doc.height) * zoom * to.height
  target.zoom = zoom
  target.fitting = false
}
export function arrangement(count, kind = 'tile', x = 0.5, y = 0.5) {
  if (!Number.isInteger(count) || count < 1 || count > 6) throw Error('视图数量需为 1 至 6')
  const split = (n, f) => {
    if (n === 1) return [1]
    const p = clamp(f, 0.22, 0.78)
    return n === 2 ? [p, 1 - p] : [1 / 3, 1 / 3, 1 / 3]
  }
  const across =
    count === 1
      ? 1
      : count === 2 && kind === 'rows'
        ? 1
        : count <= 4 && kind === 'rows'
          ? 1
          : count <= 4 && kind === 'columns'
            ? count
            : count > 4
              ? 3
              : 2
  const down = Math.ceil(count / across)
  const tracks = (n, f) => (n === 4 ? Array(n).fill(0.25) : split(n, f))
  const cells = Array.from({ length: count }, (_, i) => ({
    col: i % across,
    row: Math.floor(i / across),
    w: 1,
    h: 1,
  }))
  // The first image spans both rows in the three-up comparison layout.
  if (count === 3 && across === 2) {
    cells[0].h = 2
    cells[2].col = 1
  }
  if (count === 5 && across === 3) cells[4].w = 2
  return { columns: tracks(across, x), rows: tracks(down, y), cells }
}
export function nextDocument(list, current, delta) {
  return list[(list.indexOf(current) + delta + list.length) % list.length]
}
export function visiblePose(view, d, width, height) {
  const w = view.zoom * d.width,
    h = view.zoom * d.height
  return { x: Math.round((width - w) / 2 + view.dx), y: Math.round((height - h) / 2 + view.dy), w, h }
}

// Project the editable viewport onto the fitted overview. The same mapping
// is used in reverse on pointer input. No PSD coordinates are mutated.
export function viewPortion(source, stage, target, doc, overview) {
  const r = visiblePose(target, doc, overview.width, overview.height)
  const factor = target.zoom / source.zoom
  const w = stage.width * factor,
    h = stage.height * factor
  return {
    x: r.x + r.w / 2 - source.dx * factor - w / 2,
    y: r.y + r.h / 2 - source.dy * factor - h / 2,
    w,
    h,
  }
}
export function scrollToPoint(source, target, doc, rect, x, y) {
  const r = visiblePose(target, doc, rect.width, rect.height)
  const pos = (c, start, size) => ((0.5 - clamp((c - start) / size, 0, 1)) * size * source.zoom) / target.zoom
  source.dx = pos(x, r.x, r.w)
  source.dy = pos(y, r.y, r.h)
  source.fitting = false
}
