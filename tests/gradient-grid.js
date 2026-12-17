// Native Photoshop compatibility grids. Each cell is a separate live
// fill with a user mask and independent stops. No source images needed.
import '../cli/engine.js'
import { readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import {
  openDocument as open,
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  renderDocument,
} from '../core/document.js'
import { renderPrecise } from '../core/compositor.js'

import { verifySaved } from '../core/audit.js'

const manifest = []
function gradGrid(tag, name, w, h, items, depth = 16, row = 6) {
  const d = create(
    w * row,
    h * Math.ceil(items.length / row),
    ['opacity', 'density', 'knots'].includes(tag) ? '#000000' : '#123456',
    { depth },
  )
  let index = 0
  for (let it of items) {
    const sel = { x: (index % row) * w, y: Math.floor(index / row) * h, width: w, height: h }
    const gradient = {
      angle: 0,
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      align: true,
      method: 'classic',
      style: 'linear',
      ...(it.g || {}),
    }
    const op = { op: 'gradientLayer', selection: sel, name: 'G' + index, gradient }
    if (it.line) op.line = it.line.map((v, i) => v + (i % 2 ? sel.y : sel.x))
    if (!gradient.stops) {
      op.color = it.c1 || '#000000'
      op.end = it.c2 || '#ffffff'
    }

    edit(d, op)
    index++
  }
  const file = tag + '-' + name + '.psd'
  const bytes = save(d)
  verifySaved(d, bytes)
  write(root + '/input/' + file, bytes)
  manifest.push({
    file,
    depth,
    w,
    h,
    row,
    count: items.length,
    method: items[0].g?.method || 'classic',
    style: items[0].g?.style || 'linear',
  })
}
function gradSamples(tag) {
  for (const [w, h] of [
    [87, 56],
    [88, 56],
    [87, 57],
    [88, 57],
    [65, 89],
  ]) {
    let name = 's' + w + 'x' + h
    const axes = [0, 90, 180, -90].flatMap((angle) =>
      [0.55, 0.7, 0.81, 1, 1.1, 1.2].map((scale) => ({ g: { scale, angle } })),
    )
    const shifts = [0, 90].flatMap((angle) =>
      [-0.3, -0.12, 0.05, 0.1, 0.25, 0.333].map((t) => ({
        g: { scale: 0.7, angle, offsetX: t, offsetY: t },
      })),
    )
    const diag = [
      -23.085133672808276, -45, -73.882, 87.83, 53, 31.2, -31.2, 117, 153.1, -119, 202, 315,
    ].flatMap((angle) => [0.55, 0.73, 1].map((scale) => ({ g: { angle, scale } })))
    const lines = [
      [8, 4, 69, 30],
      [8, 4, 68, 29],
      [5, 4, 68, 29],
      [9, 4, 65, 30],
      [10, 5, 61, 44],
      [42, 4, 40, 39],
      [0, 0, w, h],
      [0, 0, w - 1, h - 1],
      [1, 0, w, h],
      [1, 1, w - 1, h - 1],
      [41, 12, 7, 38],
      [61, 27, 9, 12],
    ].flatMap((q) => [0, 0.25, 0.5].map((t) => ({ line: q.map((v) => v + t) })))
    gradGrid(tag, name + 'axes', w, h, axes.concat(shifts))
    gradGrid(tag, name + 'diag', w, h, diag)
    gradGrid(tag, name + 'lines', w, h, lines)
  }
}

let seed = 8967
const rand = () => ((seed = (Math.imul(seed, 214013) + 2531011) >>> 0) >>> 16) / 65536
const gradAmps = (tag) => {
  for (let [w, h] of [
    [65, 42],
    [64, 42],
    [65, 43],
    [64, 43],
    [45, 67],
    [46, 68],
    [79, 79],
    [87, 56],
    [145, 112],
  ]) {
    let name = 'w' + w + 'x' + h
    let lines = Array.from({ length: 42 }, (_, i) => ({
      line: [
        Math.floor(rand() * 0.32 * w),
        Math.floor(rand() * 0.25 * h),
        Math.floor(w * (0.66 + rand() * 0.34)),
        Math.floor(h * (0.65 + rand() * 0.35)),
      ],
    }))
    let sw = [
      0,
      45,
      90,
      135,
      180,
      270,
      -45,
      -90,
      -135,
      -180,
      30,
      60,
      120,
      -30,
      0.25,
      (Math.atan(h / w) * 180) / Math.PI,
      (-Math.atan(h / w) * 180) / Math.PI,
      13,
      -34,
      15,
      180.5,
    ]
    let edges = sw.flatMap((angle) => [1, 0.75].map((scale) => ({ g: { angle, scale } })))
    let randItems = Array.from({ length: 42 }, (_, i) => ({
      g: {
        angle: (rand() - 0.5) * 360,
        scale: 0.1 + rand() * 1.4,
        offsetX: (rand() - 0.5) * 0.5,
        offsetY: (rand() - 0.5) * 0.5,
      },
    }))
    gradGrid(tag, name + 'lines', w, h, lines)
    gradGrid(tag, name + 'axes', w, h, edges)
    gradGrid(tag, name + 'rand', w, h, randItems)
  }
}
const stylGrid = (tag) => {
  for (let style of ['radial', 'diamond', 'angle', 'reflected'])
    for (let [w, h] of [
      [64, 42],
      [65, 43],
    ]) {
      let name = style + w + 'x' + h
      let sw = [0, 45, 90, 135, 180, 270, -45, 30, 60, -23.085133672808276, -0.25, 15, -34, 179.1]
      let items = sw.flatMap((angle) => [1, 0.75, 1.3].map((scale) => ({ g: { angle, scale, style } })))
      gradGrid(tag, name, w, h, items)
    }
}

function integerDrags(tag) {
  for (let [w, h] of [
    [64, 64],
    [128, 64],
    [64, 128],
    [75, 88],
    [128, 128],
    [128, 96],
    [45, 64],
    [87, 56],
  ]) {
    for (let i = 0; i < 3; i++) {
      let it = Array.from({ length: 42 }, (_, j) => {
        const b = rand() < 0.5 ? -1 : 1,
          c = rand() < 0.5 ? -1 : 1
        const dx = 2 * (3 + Math.floor(rand() * (w * 0.46 - 3))),
          dy = 2 * (3 + Math.floor(rand() * (h * 0.46 - 3)))
        const x = Math.floor((w - dx) * 0.5) + 0.25,
          y = Math.floor((h - dy) * 0.5) + 0.25
        return {
          line: [x + (b < 0 ? dx : 0), y + (c < 0 ? dy : 0), x + (b < 0 ? 0 : dx), y + (c < 0 ? 0 : dy)],
        }
      })
      gradGrid(tag, 'p' + w + 'x' + h + 'j' + i, w, h, it)
    }
  }
}
const family = [
  ['#de1d4c', '#13a0ef'],
  ['#1b81fd', '#2152be', '#c9132e'],
  ['#ff1800', '#faaa52', '#16d195', '#5172ed', '#892fd8'],
  ['#070707', '#e9e9e9'],
]
function tints(tag) {
  for (const depth of [8, 16, 32])
    for (const method of ['classic', 'linear', 'perceptual', 'smooth']) {
      for (const alpha of [false, true]) {
        let items = []
        for (let j = 0; j < family.length; j++)
          for (let smoothness of [0, 1])
            for (let midpoint of [0.5, 0.25, 0.75])
              for (let reverse of [false, true]) {
                const cols = family[j]
                const stops = cols.map((color, i) => ({
                  color,
                  offset: Math.round((i * 4096) / (cols.length - 1)) / 4096,
                  midpoint: i % 2 ? midpoint : 1 - midpoint,
                }))
                let opacityStops = alpha
                  ? [
                      { opacity: 0.34, offset: 0, midpoint: 0.5 },
                      { opacity: 0.96, offset: 0.5, midpoint: midpoint },
                      { opacity: 0.6, offset: 1, midpoint: 1 - midpoint },
                    ]
                  : undefined
                items.push({ g: { method, stops, opacityStops, reverse, smoothness } })
              }
        gradGrid(tag, method + depth + (alpha ? 'a' : 'c'), 256, 13, items, depth, 4)
      }
    }
}

function alphatest(tag) {
  for (let method of ['classic', 'linear', 'perceptual', 'smooth'])
    for (let depth of [8, 16, 32]) {
      let v = []
      for (let pair of [
        [0, 1],
        [1, 0],
        [0.2, 0.8],
        [0, 0.9],
        [0.1, 0.6],
        [0.34, 0.96, 0.6],
        [1, 0.2, 0.8, 0],
      ])
        for (let smoothness of [0, 1])
          for (let midpoint of [0.5, 0.25, 0.75]) {
            const colors = ['#ffffff', '#ffffff']
            v.push({
              g: {
                method,
                smoothness,
                stops: colors.map((color, i) => ({ color, offset: i })),
                opacityStops: pair.map((opacity, i) => ({
                  opacity,
                  offset: i / (pair.length - 1),
                  midpoint: i ? midpoint : 0.5,
                })),
              },
            })
          }
      gradGrid(tag, method + depth, 256, 12, v, depth, 6)
    }
}
function recipes(tag) {
  for (let method of ['classic', 'linear', 'perceptual', 'smooth'])
    for (const depth of [8, 16, 32]) {
      let work = []
      const c = ['#0f9185', '#e21551', '#d8dec6', '#4c06fc', '#012a61', '#fefbff']
      for (let j = 0; j < 36; j++) {
        let n = 2 + Math.floor(j / 8)
        const locs = [0, ...Array.from({ length: n - 2 }, (_, i) => (i + 0.6 + 0.65 * rand()) / (n - 1)), 1]
        const stops = locs.map((offset, i) => ({
          offset,
          color: c[(i + j) % 6],
          midpoint: 0.12 + rand() * 0.76,
        }))
        let opacityStops =
          j % 2
            ? [
                { offset: 0, opacity: 0.2 },
                { offset: 0.35 + rand() * 0.25, opacity: 0.975, midpoint: 0.18 + rand() * 0.61 },
                { offset: 1, opacity: 0.3, midpoint: 0.45 + rand() * 0.23 },
              ]
            : undefined
        let smoothness = [0, 0.567, 1][j % 3]
        work.push({ g: { method, stops, opacityStops, smoothness, reverse: j % 4 === 3 } })
      }
      gradGrid(tag, method + depth, 257, 11, work, depth, 4)
    }
}
function smoother(tag) {
  const entries = []
  const pairs = [
    [0, 1],
    [1, 0],
    [0.35, 0.92],
    [0, 1, 0],
    [0, 0.5, 1],
    [0.2, 0.3, 0.8],
    [0, 0, 1],
    [0.3, 1, 0.1, 0.7],
    [0.1, 0.6, 0.2, 0.5, 0.8],
  ]
  for (const arr of pairs)
    for (const midpoint of [0.5, 0.25, 0.75, 0.1, 0.9]) {
      const g = {
        method: 'smooth',
        smoothness: 0,
        stops: arr.map((v, i) => ({
          offset: i / (arr.length - 1),
          color:
            '#' +
            Math.round(v * 255)
              .toString(16)
              .padStart(2, '0')
              .repeat(3),
          midpoint,
        })),
      }
      entries.push({ g })
    }
  gradGrid(tag, 'sm', 4096, 3, entries, 32, 1)
}
function wild(tag) {
  const data = []
  const stops = [
    [0, 0.5, 1],
    [0, 0.3, 0.35, 1],
    [0.25, 0.75],
    [0, 0.4, 0.4, 1],
    [0, 1 / 4096, 0.5, 2049 / 4096, 1],
    [0, 0.5, 4095 / 4096, 1],
    [0, 0.8, 0.81, 1],
    [0, 1],
    [0.2, 0.2004, 0.25, 0.7],
  ]
  for (const coords of stops) {
    for (const midpoint of [0.01, 0.05, 0.15, 0.5, 0.87, 0.98]) {
      data.push({
        g: {
          method: 'smooth',
          stops: coords.map((offset, i) => ({
            offset,
            midpoint,
            color: ['#122ffa', '#f45604', '#48f831', '#712fd2', '#0ce8f7'][i],
          })),
        },
      })
    }
  }
  for (let method of ['smooth', 'classic', 'perceptual', 'linear'])
    gradGrid(
      tag,
      method,
      1024,
      4,
      data.map(({ g }) => ({ g: { ...g, method } })),
      32,
      2,
    )
}
function alt(tag) {
  let cases = []
  for (const s of [
    [0, 1],
    [0.25, 0.75],
    [0.2, 1],
    [0, 0.25, 0.25, 1],
    [0, 0.25, 0.250244140625, 1],
    [0, 0.5, 1],
    [0, 0.1, 0.12, 1],
    [0, 0.9375, 0.943, 1],
    [0.05, 0.1, 0.11, 0.15, 0.2, 1],
    [0, 0.8, 0.95, 1],
  ]) {
    for (const midpoint of [0.05, 0.07, 0.08, 0.09, 0.12, 0.5, 0.95]) {
      const stops = s.map((offset, i) => ({
        color: ['#505050', '#e0e0e0', '#6a6a6a', '#c1c1c1', '#7e7e7e', '#f2f2f2'][i],
        offset,
        midpoint,
      }))
      cases.push({ g: { stops, method: 'smooth' } })
    }
  }
  gradGrid(tag, 'd', 4096, 2, cases, 32, 1)
}

function returned(root) {
  const cases = JSON.parse(read(root + '/input/cases.json'))
  mkdir(root + '/rebuilt')
  for (const { file, depth } of cases) {
    const d = open(read(root + '/returned/' + file))
    const live = { ...d, recompose: true }
    const samples =
      depth === 8
        ? renderDocument(live).getContext('2d').getImageData(0, 0, d.width, d.height).data
        : renderPrecise(live).data
    if (!samples || samples.BYTES_PER_ELEMENT !== depth / 8) throw Error('Incorrect sample depth ' + file)
    write(
      root + '/rebuilt/' + file + '.rgba',
      new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength),
    )
  }
}
function reedit(root) {
  const cases = JSON.parse(read(root + '/input/cases.json'))
  mkdir(root + '/edited')
  for (const { file } of cases) {
    const d = open(read(root + '/returned/' + file))
    for (const l of d.layers.slice(1)) {
      const reverse = !!l.vectorFill.reverse
      for (const value of [!reverse, reverse]) {
        edit(d, { op: 'gradientLayer', id: l.id, gradient: { reverse: value } })
        if (!!d.layers.find((a) => a.id === l.id).vectorFill.reverse !== value)
          throw Error(file + ' ' + l.name)
      }
    }
    const bytes = save({ ...d, recompose: true })
    verifySaved(d, bytes)
    write(root + '/edited/' + file, bytes)
  }
}

const root = process.argv[2]
if (process.argv.includes('--returned')) returned(root)
else if (process.argv.includes('--edit')) reedit(root)
else {
  mkdir(root)
  mkdir(root + '/input')
  gradSamples('axis')
  stylGrid('polar')
  integerDrags('drag')
  seed = 8967
  gradAmps('offset')
  tints('color')
  alphatest('opacity')
  seed = 8967
  recipes('mix')
  smoother('density')
  wild('tight')
  alt('knots')
  write(root + '/input/cases.json', JSON.stringify(manifest))
  console.log(
    manifest.length,
    'files',
    manifest.reduce((n, q) => n + q.count, 0),
    'editable gradients',
  )
}
