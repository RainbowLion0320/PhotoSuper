import '../cli/engine.js'
import { imageDocument, surface, applyOperation as edit, saveDocument as save } from '../core/document.js'
import { mkdirSync as mkdir, writeFileSync as write } from 'node:fs'
import { attachData } from '../core/precision.js'
import { join } from 'node:path'

// Extended-range color ramps. For the last rows a channel
// can be below zero or hundreds of times brighter than diffuse white.
const folder = join(process.argv[2], 'input') + '/'
mkdir(process.argv[2])
mkdir(folder)
const width = 1024,
  height = 48
const data = new Float32Array(width * height * 4)
for (let j = 0; j < height; j++)
  for (let i = 0; i < width; i++) {
    const t = j < 16 ? i / 512 : j < 32 ? i / 32 : 2 ** ((i - 512) / 64)
    const v = [
      [t, t, t],
      [t, 0, 0],
      [0, t, 0],
      [0, 0, t],
      [t, t, 0],
      [t, 0, t],
      [0, t, t],
      [t / 2, t, t / 3],
      [t / 2, 0, t],
      [t / 4, t * 0.6, t],
      [t, 1, 0],
      [t, 2, t],
      [1, 0.5, t],
      [t, t * 0.8, t * 0.6],
      [-t, t, 0],
      [-t, t, 2 * t],
    ][j % 16]
    data.set([...v, 1], 4 * (i + j * width))
  }
const cv = surface(width, height),
  g = cv.getContext('2d'),
  im = g.createImageData(width, height)
im.data.set(data.map((v) => 255 * v))
g.putImageData(im, 0, 0)
attachData(cv, { width, height, data })
const cases = []
for (let [mode, p] of [
  ['absolute', 'a'],
  ['relative', 'r'],
]) {
  for (let [name, terms] of Object.entries({
    off: { 'neutrals.c': 0 },
    white: { 'whites.c': -50 },
    black: { 'blacks.c': -50 },
    red: { 'reds.c': -50 },
    cyan: { 'cyans.c': -50 },
    ka: { 'neutrals.k': -50 },
    ca: { 'neutrals.c': -50 },
    cb: { 'neutrals.c': 50 },
    cc: { 'neutrals.c': -20 },
    cd: { 'neutrals.c': 20 },
    ce: { 'neutrals.c': -1 },
    cf: { 'neutrals.c': 1 },
    cg: { 'neutrals.c': -100 },
    ch: { 'neutrals.c': 100 },
    all: { 'whites.c': -50, 'neutrals.c': -50, 'blacks.c': -50 },
    every: Object.fromEntries(
      ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas', 'neutrals', 'whites', 'blacks'].map((k) => [
        k + '.c',
        -50,
      ]),
    ),
  })) {
    const d = imageDocument(cv)
    d.depth = 32
    const settings = { mode, ...terms }
    edit(d, { op: 'adjustment', kind: 'selective color', settings })
    write(folder + p + name + '.psd', save(d))
    cases.push({ key: p + name, settings })
  }
}
write(folder + 'cases.json', JSON.stringify(cases))
