// Stress vector mask coverage with independent subpixel translations,
// multiple winding directions and cubic segments with two extrema.
import '../cli/engine.js'
import { mkdirSync as mkdir, writeFileSync as write, readFileSync as read } from 'node:fs'
import {
  createDocument as create,
  openDocument as open,
  applyOperation as edit,
  saveDocument as save,
} from '../core/document.js'
import { vectorCoverage } from '../core/vector-raster.js'
import { verifySaved } from '../core/audit.js'
const root = process.argv[2]
if (!root) throw Error('Specify a test directory')
const cases = []
function store(d, file) {
  const data = save(d)
  verifySaved(d, data)
  write(root + '/input/' + file + '.psd', data)
  cases.push(file)
}

function sweepFile() {
  const d = create(512, 512, '#456123')
  for (let [name, N, cell, draw] of [
    [
      'axis',
      64,
      8,
      (x, y, t) => [
        [x + t, y + t],
        [x + 4 + t, y + t],
        [x + 4 + t, y + 4 + t],
        [x + t, y + 4 + t],
      ],
    ],
    ...[
      [3, 5],
      [2, 7],
      [1, 1],
      [1, 8],
      [1, 12],
      [7, 4],
      [6, 1],
      [9, 2],
      [2, -3],
      [11, -5],
      [13, 5],
      [1, -13],
      [0.75, 5.5],
    ].map(([u, v], i) => [
      's' + i,
      32,
      16,
      (x, y, t) => {
        y += v < 0 ? -v : 0
        let p = [
          [x + t, y + t],
          [x + t + u, y + t + v],
        ]
        const j = u > Math.abs(v) ? 0 : 3,
          k = j ? 0 : 3
        return [...p, [x + t + u + j, y + t + v + k], [x + t + j, y + t + k]]
      },
    ]),
  ]) {
    const paths = Array.from({ length: N * N }, (_, i) => ({
      knots: draw((i % N) * cell + 1, Math.floor(i / N) * cell + 1, i / (N * N)),
    }))
    edit(d, { op: 'shape', name, paths, color: '#ffffff' })
  }

  store(d, 'edges')
}

function polygons() {
  const d = create(512, 512, '#304050')
  let seed = 3715836
  const rand = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) >>> 8) / 16777216
  for (let [i, N, n, mode] of [
    [0, 32, 3, 0],
    [1, 32, 4, 0],
    [2, 16, 9, 0],
    [3, 8, 6, 0],
    [4, 4, 9, 0],
    [5, 2, 24, 0],
    [6, 32, 3, 1],
    [7, 32, 4, 1],
    [8, 16, 9, 1],
    [9, 8, 6, 1],
    [10, 4, 9, 1],
    [11, 2, 24, 1],
    [12, 32, 3, 2],
    [13, 32, 4, 2],
    [14, 16, 9, 2],
    [15, 8, 6, 2],
    [16, 4, 9, 2],
    [17, 2, 24, 2],
  ]) {
    const cell = 512 / N
    const paths = Array.from({ length: N * N }, (_, j) => {
      let x = (j % N) * cell + 1,
        y = Math.floor(j / N) * cell + 1
      const coord = () => {
        let v = rand() * (cell - 2)
        return mode === 1 ? Math.round(v * 32) / 32 : mode === 2 ? Math.round(v) : v
      }
      let knots = Array.from({ length: n }, () => [x + coord(), y + coord()])
      return { knots }
    })
    edit(d, { op: 'shape', name: 'P' + i, paths, color: '#ffffff' })
  }

  store(d, 'polygons')
}

function curveSheet() {
  let d = create(256, 192, '#cccccc'),
    seed = 31236
  const rand = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) >>> 8) / 16777216
  function add(name, pts) {
    const [a, b, c, e] = pts
    const path = [
      [...a, ...a, ...b],
      [...c, ...e, ...e],
    ]
    edit(d, { op: 'shape', paths: [{ knots: path }], color: '#ffffff', name })
  }
  for (let i = 0; i < 12; i++) {
    const w = 100 + 8 * i,
      h = 50 + 7 * i,
      x = 22 + i * 0.17,
      y = 15 + i * 0.42
    const rect = (u, v) => [x + w * u, y + h * v],
      a = rect(0, 0),
      z = rect(1, 1)
    for (let [type, p] of [
      ['mono', [a, rect(0.1, 0.7), rect(0.5, 0.9), z]],
      ['bend', [a, rect(0, 0.8), rect(1, 0.2), z]],
      ['axis', [a, rect(0.25, 1), rect(0.75, 1), rect(1, 0)]],
      ['side', [a, rect(1, 0.25), rect(1, 0.75), rect(0, 1)]],
      ['two', [rect(0, 0.4), rect(0.3, 1), rect(0.7, 0), rect(1, 0.6)]],
      ['back', [rect(0.4, 0), rect(1, 0.3), rect(0, 0.7), rect(0.6, 1)]],
      ['cross', [rect(0.25, 0.25), rect(0.1, 1.25), rect(1.4, -0.1), rect(0.75, 0.75)]],
      ['hull', [a, rect(0.15, 0.8), rect(0.95, 0.55), z]],
      ['free', Array.from({ length: 4 }, () => [3 + rand() * 250, 3 + rand() * 186])],
    ]) {
      add(type + i, p)
    }
  }

  store(d, 'curves')
}
function ellipses() {
  const d = create(320, 192, '#141618')
  for (const r of [
    3, 6, 7, 9, 12, 14, 15, 16, 18, 20, 24, 26, 30, 32, 34, 36, 39, 44, 46, 50, 54, 56, 58, 62, 64, 70, 80,
    84,
  ]) {
    edit(d, {
      op: 'shape',
      kind: 'ellipse',
      name: 'circle-' + r,
      x: 10,
      y: 10,
      width: 2 * r,
      height: 2 * r,
      color: '#ffffff',
    })
  }
  for (const r of [3, 6, 9, 12, 20, 24, 32, 36, 45, 50, 60, 64, 72, 84]) {
    edit(d, {
      op: 'shape',
      kind: 'ellipse',
      name: 'oval-' + r,
      x: 10,
      y: 10,
      width: 268,
      height: 2 * r,
      color: '#ffffff',
    })
  }
  for (let i = 0; i < 25; i++) {
    const knots = [
      [28, 32],
      [200, 50],
      [225, 176],
      [86, 134],
    ].map((p) => p.map((v) => v + i / 25))
    edit(d, { op: 'shape', name: 'diag-' + i, paths: [{ knots }], color: '#ffffff' })
  }
  store(d, 'shapes')
}
function returned() {
  mkdir(root + '/rebuilt')
  for (const file of JSON.parse(read(root + '/input/cases.json'))) {
    const d = open(read(root + '/returned/' + file + '.psd'))
    const box = { x: 0, y: 0, w: d.width, h: d.height }
    for (const [i, l] of d.layers.slice(1).entries()) {
      const a = vectorCoverage(l.vectorMask.paths, box)
      if (!a) throw Error(file + ' ' + l.name)
      const raw = Uint8Array.from(a, (v) => Math.round(v * 255))
      write(root + '/rebuilt/' + file + '-' + i + '.alpha', raw)
    }
  }
}
if (process.argv.includes('--returned')) returned()
else {
  mkdir(root)
  mkdir(root + '/input')
  sweepFile()
  polygons()
  curveSheet()
  ellipses()
  write(root + '/input/cases.json', JSON.stringify(cases))
  console.log(cases)
}
