// Synthetic angled tiles. Run tests/photoshop-reopen.jsx against the generated root.
import '../cli/engine.js'
import { writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import { join } from 'node:path'
import { createDocument as create, applyOperation as edit, saveDocument as save } from '../core/document.js'
import { makePattern, writePAT } from '../core/pattern-library.js'
import { verifySaved } from '../core/audit.js'
const root = process.argv[2],
  rows = []
mkdir(root)
mkdir(join(root, 'input'))
function add(name, w, h, items, sx = 153, sy = 137, row = 5, depth = 8) {
  const Type = depth === 32 ? Float32Array : depth === 16 ? Uint16Array : Uint8Array
  const data = new Type(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    const x = i % w,
      y = Math.floor(i / w)
    data.set(
      [(x * 39 + y * 91) % 256, (x * 9 + y * 53) % 256, ((x * 117) ^ (y * 113)) % 256, 255].map((v) =>
        depth === 32 ? v / 255 : depth === 16 ? Math.round((v / 255) * 32768) : v,
      ),
      4 * i,
    )
  }
  const bytes = writePAT([makePattern(w, h, data, 'Weave')]),
    layers = []
  const d = create(sx * row, sy * Math.ceil(items.length / row), '#000000', { depth })
  edit(d, { op: 'pattern', action: 'import', bytes })
  for (let i = 0; i < items.length; i++) {
    const [scale, angle, ox, oy] = items[i],
      selection = { x: (i % row) * sx, y: Math.floor(i / row) * sy, width: sx, height: sy }
    const x = selection.x + ox,
      y = selection.y + oy
    const id = edit(d, {
      op: 'patternLayer',
      patternId: '@last',
      scale,
      angle,
      x,
      y,
      name: 'Ang' + i,
      selection,
    })
    layers.push({ scale, angle, x, y, selection, fill: d.layers.find((l) => l.id === id).vectorFill })
  }
  const buf = save(d)
  verifySaved(d, buf)
  write(join(root, 'input', name + '.psd'), buf)
  rows.push({ name, depth, w, h, sx, sy, row, layers })
}
for (let angle of [
  0, 45, -45, 135, -135, 225, 315, 90, -90, 180, 270, 360, -180, -270, -360, 29, -29, 61, -61, 179.25, 89.25,
  -0.75,
]) {
  const items = [0.63, 0.82, 1, 1.5, 1.75, 2.5].flatMap((scale) =>
    [
      [6, 9],
      [0, 0],
      [5, 2],
      [13, -7],
      [64, 55],
    ].map(([x, y]) => [scale, angle, x, y]),
  )
  add('turn' + (angle < 0 ? 'n' + -angle : angle).toString().replace('.', '-'), 25, 26, items)
}

for (let [w, h] of [
  [1, 1],
  [1, 4],
  [2, 2],
  [3, 3],
  [4, 4],
  [5, 6],
  [7, 8],
  [9, 10],
  [15, 16],
  [25, 26],
]) {
  const items = [0, 15, -35, 45, 90, 120, 180].flatMap((angle) =>
    [0.01, 0.05, 0.1, 0.2, 0.35, 0.5, 0.6, 0.9, 1, 1.25, 1.75, 2, 2.5, 3, 5].map((scale) => [
      scale,
      angle,
      6,
      9,
    ]),
  )
  add('mini' + w + 'x' + h, w, h, items, 51, 43, 15)
}
for (const [w, h] of [
  [3, 3],
  [5, 6],
  [9, 10],
  [15, 16],
  [25, 26],
]) {
  for (const depth of [16, 32]) {
    const items = [0, 15, -35, 45, 90, 180].flatMap((angle) =>
      [0.01, 0.05, 0.1, 0.25, 0.35, 0.5, 0.6, 0.65].map((scale) => [scale, angle, 6, 9]),
    )
    add('high' + w + 'd' + depth, w, h, items, 51, 47, 8, depth)
  }
}
write(join(root, 'input', 'cases.json'), JSON.stringify(rows, null, 2))
console.log(rows.length, 'angle grids written')
