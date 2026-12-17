// The last, horizontal segment makes a phase shift measurable away
// from a curve, even for a cusp or a path that doubles back.
import '../cli/engine.js'
import { applyOperation as edit, createDocument as create, saveDocument as save } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { mkdirSync as mkdir, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'

const root = process.argv[2],
  folder = join(root, 'input')
mkdir(root)
mkdir(folder)
const cases = []
const curves = [
  [
    [8, 60],
    [8, 60],
    [168, 60],
    [168, 60],
  ],
  [
    [8, 10],
    [8, 60],
    [168, 60],
    [168, 60],
  ],
  [
    [66, 52],
    [20, 24],
    [298, 87],
    [237.33, 55],
  ],
  [
    [237.33, 55],
    [234, 5],
    [85, 168],
    [130, 124],
  ],
  [
    [130, 124],
    [80, 140],
    [66, 52],
    [66, 52],
  ],
  [
    [25, 150],
    [105, 2],
    [105, 2],
    [185, 150],
  ],
  [
    [8, 20],
    [70, 100],
    [40, 120],
    [240, 10],
  ],
  [
    [40, 20],
    [170, 20],
    [11, 100],
    [160, 24],
  ],
  [
    [90, 5],
    [100, 30],
    [50, 130],
    [220, 72],
  ],
]
for (const r of [6, 10, 15, 22, 30, 42, 48, 56, 68, 96, 112, 136, 160]) {
  for (const f of [0.6, 1]) {
    const s = r * f,
      k = 0.5522847498307936
    curves.push([
      [10, 10],
      [10, 10 + s * k],
      [10 + r - r * k, 10 + s],
      [10 + r, 10 + s],
    ])
  }
}
let seed = 4027
const rand = () => ((seed = (Math.imul(seed, 214013) + 2531011) >>> 0) >>> 16) / 65536
for (let i = 0; i < 140; i++)
  curves.push(Array.from({ length: 4 }, () => [Math.round(10 + 260 * rand()), Math.round(9 + 154 * rand())]))

function store(name, entries) {
  const d = create(432, 186, '#002244')
  for (const { label, points, dashes = [13, 6], width = 4 } of entries) {
    const knots = []
    for (let i = 0; i < points.length; i += 3) {
      const point = points[i]
      knots.push([...(points[i - 1] || point), ...point, ...(points[i + 1] || point)])
    }
    knots.push([416, points.at(-1)[1]])
    edit(d, {
      op: 'shape',
      kind: 'path',
      paths: [{ open: true, knots }],
      name: label,
      color: '#000000',
      strokeColor: '#ffffff',
      strokeWidth: width,
      strokeEnabled: true,
      fillEnabled: false,
      dashes,
      position: 'center',
      cap: 'butt',
      dashOffset: 0,
    })
  }
  const bytes = save(d)
  verifySaved(d, bytes)
  write(join(folder, name + '.psd'), bytes)
  cases.push(name)
}
for (let i = 0; i < curves.length; i += 35)
  store(
    'bend-' + i / 35,
    curves.slice(i, i + 35).map((points, j) => ({ label: 'b' + (i + j), points })),
  )
for (let j = 0; j < 2; j++) {
  const probes = []
  for (let i = 0; i < 35; i++) {
    const points = curves[[2, 3, 5, 8, 18, 37, 68][i % 7]]
    const dashes = j
      ? [
          [1, 3],
          [2, 8],
          [13, 6],
          [12.5, 15],
          [28, 32],
        ][Math.floor(i / 7)]
      : [13, 6]
    const width = j ? 4 : [0.5, 1, 2, 5, 11][Math.floor(i / 7)]
    probes.push({ label: 'v' + j + '-' + i, points, dashes, width })
  }
  store('vary-' + j, probes)
}

const ready = []
const add = (label, points) => ready.push({ label, points })
const half = (x, y) => x.map((v, j) => (v + y[j]) * 0.5)
function bisect([a, b, c, d]) {
  const e = half(a, b),
    f = half(b, c),
    g = half(c, d)
  const h = half(e, f),
    i = half(f, g),
    j = half(h, i)
  return [a, e, h, j, i, g, d]
}
for (const n of [
  1, 2, 3, 4, 5, 6, 7, 9, 18, 37, 64, 174, 157, 99, 94, 164, 84, 58, 43, 100, 106, 103, 95, 114, 55,
]) {
  const a = curves[n],
    rev = a.slice().reverse(),
    b = bisect(a),
    c = bisect(b.slice(0, 4)).concat(bisect(b.slice(3)).slice(1))
  for (const [k, u] of Object.entries({
    org: a,
    rev,
    double: b,
    quad: c,
    first: b.slice(0, 4),
    last: b.slice(3),
    half: a.map((q) => q.map((v) => v * 0.5)),
    quarter: a.map((q) => q.map((v) => v * 0.25)),
  }))
    add('a' + n + '-' + k, u)
}
for (let i = 0; i <= 60; i++) {
  const t = i / 60
  add('col-' + i, [
    [10, 84],
    [10 + 250 * t, 84],
    [10 + 175 * (1 - t), 84],
    [185, 84],
  ])
  add('side-' + i, [
    [10, 84],
    [10, 84 - 80 * t],
    [155, 84],
    [155, 84],
  ])
  add('bump-' + i, [
    [20, 60],
    [20 + 200 * t, 94],
    [120 - 70 * t, 117],
    [211, 71],
  ])
  add('quad-' + i, [
    [20, 50],
    [134, 50 + i],
    [134, 50 + i],
    [248, 50],
  ])
  add('tiny-' + i, [
    [25, 70],
    [45, 70 + i / 4],
    [120, 70 + i / 3],
    [185, 70],
  ])
}
for (let i = 0; i < ready.length; i += 48) store('seg-' + i / 48, ready.slice(i, i + 48))
write(join(folder, 'cases.json'), JSON.stringify(cases))
console.log(cases.length, 'files,', ready.length + curves.length + 70, 'editable curves')
