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
const stops = [{ color: '#000000' }, { color: '#ffffff' }]
const boxes = [
  [12, 16, 66, 32],
  [12, 16, 65, 33],
  [13, 15, 65, 33],
  [11, 15, 64, 34],
  [12.25, 16.25, 66, 32],
  [12.5, 16.5, 66, 32],
  [12.75, 16.75, 66, 32],
  [12.125, 16.375, 65.75, 31.25],
  [11.75, 15.875, 66.5, 32.25],
  [11.1, 15.1, 65.3, 33.3],
  [11.7, 15.7, 65.3, 33.3],
  [13.001, 15.001, 64.999, 33.999],
  [12.999, 14.999, 65.001, 34.001],
  [12.5, 16.5, 65, 33],
  [12.5, 16.5, 64.5, 33.5],
  [12, 16, 65.25, 32.25],
  [12, 16, 65.5, 32.5],
  [12, 16, 65.75, 32.75],
  [12, 16, 65.99, 32.99],
  [12, 16, 66.01, 33.01],
  [12, 16, 65.49, 32.49],
  [12, 16, 65.51, 32.51],
  [12.499, 16.501, 65, 33],
  [12.501, 16.499, 65, 33],
  [11.25, 12.75, 50.25, 42.25],
  [11.75, 12.25, 50.25, 42.25],
  [11.3, 12.7, 50.9, 42.3],
  [11.6, 12.4, 50.2, 42.7],
  [12, 15, 72, 36],
  [13, 16, 71, 35],
]
const configs = [
  [0, 1, 0, 0],
  [90, 1, 0, 0],
  [-90, 1.5, 0.5, 0.25],
  [0, 0.63, 0.112, -0.124],
  [34, 1.4, 0.16, -0.24],
  [-150, 0.87, 0.07, 0.03],
  [45, 1, 0, 0],
]
const dimensions = { w: 96, h: 72, col: 6 }
function gridDraw(kind, config, rec = boxes, depth = 8, rotate = false) {
  const [angle, scale, offsetX, offsetY] = config
  const { w, h, col } = dimensions
  const d = create(w * col, h * Math.ceil(rec.length / col), '#102340', { depth })
  for (let [i, [px, py, width, height]] of rec.entries()) {
    let x = (i % col) * w + px,
      y = Math.floor(i / col) * h + py
    const gradient = {
      angle,
      scale,
      offsetX,
      offsetY,
      stops,
      style: 'linear',
      method: 'classic',
      align: true,
    }
    let opts =
      kind === 'fill'
        ? { gradient }
        : kind === 'vector'
          ? {
              color: '#000000',
              strokeGradient: gradient,
              strokeWidth: 6,
              position: 'inside',
              strokeEnabled: true,
            }
          : { color: '#000000' }
    let id = edit(d, {
      op: 'shape',
      name: 'V' + i,
      kind: rotate ? 'ellipse' : 'rectangle',
      x,
      y,
      width,
      height,
      ...opts,
    })
    if (rotate) {
      const t = 0.1 + ((i * 43) % 409) / 541,
        c = Math.cos(t),
        s = Math.sin(t)
      const X = x + width * 0.5,
        Y = y + height * 0.5
      edit(d, { op: 'editShape', id, matrix: [c, s, -s, c, X * (1 - c) + Y * s, Y * (1 - c) - X * s] })
    }
    if (kind === 'overlay' || kind === 'stroke') {
      edit(d, {
        op: 'effect',
        id,
        kind: kind === 'stroke' ? 'stroke' : 'gradientOverlay',
        gradient: { stops },
        style: 'linear',
        method: 'classic',
        angle,
        scale,
        offsetX,
        offsetY,
        opacity: 1,
        align: true,
        ...(kind === 'stroke' ? { size: 5, position: 'outside' } : {}),
      })
    }
  }
  return d
}
const subboxes = [
  0.0001, 0.001, 0.004, 0.007, 0.0078, 0.0079, 0.008, 0.009, 0.01, 0.012, 0.015, 0.0155, 0.01561, 0.01565,
  0.0158, 0.016, 0.017, 0.018, 0.019, 0.021, 0.024, 0.025, 0.028, 0.03, 0.0311, 0.0314, 0.032, 0.033, 0.04,
  0.045, 0.0468, 0.047, 0.05, 0.055, 0.061, 0.07,
].map((x, i) => [13 - x, 16 + x, 65 + 2 * x, 32 - 2 * x])
const randomB = Array.from({ length: 96 }, (_, i) => [
  12 + ((i * 321) % 103) / 103,
  14 + ((i * 16) % 101) / 101,
  63 + ((i * 79) % 137) / 137,
  32 + ((i * 121) % 151) / 151,
])
const groupB = [
  ...configs,
  [18, 1.125, -0.4, 0.125],
  [-74, 0.8, -0.2, -0.5],
  [45, 2, 0, 0],
  [144, 0.75, 0.33, -0.25],
]

const root = process.argv[2]
function build() {
  const cases = []
  mkdir(root)
  mkdir(root + '/input')
  function emit(kind, group, items, angles, depth = 8) {
    for (const [i, config] of angles.entries()) {
      const file = group + '-' + kind + '-' + i + '.psd'
      const d = gridDraw(kind, config, items, depth, group === 'rotated')
      const b = save(d)
      verifySaved(d, b)
      write(root + '/input/' + file, b)
      cases.push({ file, depth, group, kind, config, ...dimensions, items })
    }
  }
  for (const k of ['fill', 'overlay', 'vector', 'stroke']) emit(k, 'edges', boxes, configs)
  emit('fill', 'threshold', subboxes, configs.slice(0, 3))
  emit('fill', 'offset', randomB, groupB)
  emit('fill', 'rotated', randomB, groupB)
  emit('fill', 'precise', boxes, configs, 16)
  write(root + '/input/cases.json', JSON.stringify(cases))
  console.log(
    cases.length,
    cases.reduce((n, v) => n + v.items.length, 0),
  )
}
function check() {
  const cases = JSON.parse(read(root + '/input/cases.json'))
  mkdir(root + '/rebuilt')
  mkdir(root + '/edited')
  for (const { file, items } of cases) {
    const d = open(read(root + '/returned/' + file))
    if (d.layers.length !== items.length + 1) throw Error(file)
    const layers = d.layers.map((l) => (l.vectorFill ? { ...l, forceVector: true } : l))
    const live = { ...d, layers, recompose: true }
    const samples =
      d.depth === 8
        ? renderDocument(live).getContext('2d').getImageData(0, 0, d.width, d.height).data
        : renderPrecise(live).data
    if (!samples || samples.BYTES_PER_ELEMENT !== d.depth / 8) throw Error(file)
    write(
      root + '/rebuilt/' + file + '.rgba',
      new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength),
    )
    for (const layer of d.layers.slice(1)) {
      for (const dx of [1, -1]) edit(d, { op: 'editShape', id: layer.id, matrix: [1, 0, 0, 1, dx, 0] })
    }
    const bytes = save({ ...d, recompose: true })
    verifySaved(d, bytes)
    write(root + '/edited/' + file, bytes)
  }
}
if (!root) throw Error('Specify a new test directory')
if (process.argv.includes('--returned')) check()
else build()
