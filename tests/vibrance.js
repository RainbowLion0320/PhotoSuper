// Synthetic HSV grid and independent seeded RGB samples. Run again after
// photoshop-reopen.jsx to exercise editing Adobe's adjustment descriptors.
import '../cli/engine.js'
import { existsSync, readFileSync as read, writeFileSync as write, mkdirSync as mkdir } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  openDocument as open,
} from '../core/document.js'
import { attachData } from '../core/precision.js'
import { verifySaved } from '../core/audit.js'
import { toLinear, toSRGB } from '../core/colors.js'
function vibDoc(depth, o, colors) {
  let h = Math.ceil(colors.length / 512),
    d = create(512, h, '#000000', { depth }),
    cv = d.layers[0].canvas,
    ctx = cv.getContext('2d'),
    im = ctx.getImageData(0, 0, 512, h)
  let A = depth === 8 ? im.data : new Uint16Array(im.data.length)
  for (let j = 0; j < 512 * h; j++) {
    let row = colors[j] || [0.5, 0.5, 0.5]
    for (let k = 0; k < 3; k++) {
      let t = row[k],
        a = toSRGB(t)
      im.data[4 * j + k] = Math.round(a * 255)
      if (depth === 16) A[4 * j + k] = Math.round(a * 65535)
    }
    A[4 * j + 3] = depth === 8 ? 255 : 65535
  }
  ctx.putImageData(im, 0, 0)
  if (depth !== 8) attachData(cv, { width: 512, height: h, data: A })
  edit(d, { op: 'adjustment', kind: 'vibrance', settings: o })
  return d
}
function hsv(h, s, v) {
  let level = h * 6,
    m = 1 - s,
    p = 1 - s * (level % 1),
    q = 1 - s * (1 - (level % 1))
  return [
    [1, q, m],
    [p, 1, m],
    [m, 1, q],
    [m, p, 1],
    [q, m, 1],
    [1, m, p],
  ][Math.floor(level) % 6].map((x) => x * v)
}
function hsvColors() {
  let colors = []
  for (let hi of [0.01, 0.04, 0.1, 0.25, 0.5, 0.75, 0.96, 1])
    for (let s of [0.001, 0.02, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.99, 1])
      for (let h = 0; h < 360; h++) colors.push(hsv(h / 360, s, hi))
  for (let k of [0, 0.25, 0.5, 0.75, 1])
    for (let r = 0; r < 100; r++)
      for (let j = 0; j < 100; j++) colors.push(hsv(k / 3, (j + 1) / 100, (r + 1) / 100))
  for (let i = 0; i < 32 ** 3; i++) colors.push([(i >> 10) / 31, ((i >> 5) & 31) / 31, (i & 31) / 31])
  for (let i = 0; i < 256; i++) colors.push(Array(3).fill(toLinear(i / 255)))
  return colors
}

function newRgb() {
  let state = 19921127
  const rnd = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32
  let rows = []
  for (let i = 0; i < 49152; i++) rows.push([rnd(), rnd(), rnd()].map(toLinear))
  for (let i = 0; i < 8192; i++) {
    const r = (i % 256) / 255
    rows.push([r, toLinear(r), Math.max(0, rnd() * 0.1)])
  }

  return rows
}
const root = process.argv[2],
  second = existsSync(join(root, 'returned'))
const dir = second ? join(root, 'edited') : root
mkdir(dir)
const out = join(dir, 'input')
mkdir(out)
const points = [
  [-100],
  [-75],
  [-50],
  [-25],
  [-10],
  [10],
  [25],
  [50],
  [75],
  [100],
  [0, -100],
  [0, -50],
  [0, 35],
  [0, 100],
  [50, 25],
  [-50, 50],
]
const other = [
  [17, 43],
  [62, -47],
  [92, 15],
  [-76, -54],
  [-4, 28],
  [1, -1],
  [100, 100],
  [100, -100],
  [-100, 100],
  [0, 69],
  [37],
  [-85],
  [81],
  [98, 62],
  [-63, -5],
  [100],
]
const entries = []
const colors = [...hsvColors(), ...newRgb()]
for (let depth of [8, 16])
  for (let [i, [vibrance, saturation = 0]] of (second ? other : points).entries()) {
    const settings = { vibrance, saturation },
      file = 'v' + depth + '-' + i + '.psd'
    let d
    if (second) {
      d = open(read(join(root, 'returned', file)))
      assert.equal(d.layers[1].adjustment.type, 'vibrance')
      edit(d, { op: 'editAdjustment', id: d.layers[1].id, settings })
    } else d = vibDoc(depth, settings, colors)
    const b = save(d)
    const l = verifySaved(d, b).layers[1]
    assert.equal(l.adjustment.vibrance ?? 0, vibrance)
    assert.equal(l.adjustment.saturation ?? 0, saturation)
    write(join(out, file), b, { flag: 'wx' })
    entries.push({ depth, file, vibrance, saturation, width: d.width, height: d.height })
  }
write(join(out, 'cases.json'), JSON.stringify(entries), { flag: 'wx' })
console.log(entries.length + ' documents, ' + colors.length + ' colors per document')
