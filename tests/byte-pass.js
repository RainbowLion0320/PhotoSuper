import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { attachData } from '../core/precision.js'
import { verifySaved } from '../core/audit.js'
import { blendModes } from '../core/blend.js'

// Cross independent ramps for parent alpha, earlier siblings and the
// active child. Include both values of Transparency Shapes Layer.
function makeCard(mode, prior, solid, strength, shapes, fade, isolated = false, masked = false) {
  const width = 256,
    height = 128
  const d = createDocument(width, height, '#ffffff')
  const cover = (layer, run) => {
    const ctx = layer.canvas.getContext('2d'),
      image = ctx.createImageData(width, height)
    for (let i = 0; i < width * height; i++) {
      const x = i & 255,
        y = i >> 8
      image.data.set(run(x, y), i * 4)
    }
    ctx.putImageData(image, 0, 0)
    attachData(layer.canvas, image)
  }
  cover(d.layers[0], (x, y) => [
    (x * 7 + y) & 255,
    (11 * x + 7 * y) & 255,
    (255 - x + y) & 255,
    solid ? 255 : x,
  ])
  const add = (name, run) => {
    const id = applyOperation(d, { op: 'rect', x: 0, y: 0, width, height, color: '#000000', name })
    cover(d.layers.at(-1), run)
    return id
  }
  const ids = []
  if (prior)
    ids.push(
      add('Earlier', (x, y) => [
        (255 - y) & 255,
        (13 * x + y) & 255,
        (x + 2 * y) & 255,
        solid ? x : (x * 7 + y * 3) & 255,
      ]),
    )
  const top = add('Paint', (x, y) => [(x * 3 + y * 5) & 255, 255 - x, (x * 5 + y) & 255, 2 * y + (x & 1)])
  applyOperation(d, { op: 'blending', id: top, transparencyShapesLayer: shapes })
  if (!isolated)
    applyOperation(d, { op: 'set', id: top, blendMode: mode, fillOpacity: strength / 255, opacity: fade / 255 })
  ids.push(top)
  const group = applyOperation(d, { op: 'group', ids, name: 'Pass' })
  if (isolated)
    applyOperation(d, { op: 'set', id: group, blendMode: mode, fillOpacity: strength / 255, opacity: fade / 255 })
  else applyOperation(d, { op: 'set', id: group, blendMode: 'pass through', fillOpacity: 179 / 255 })
  if (masked) {
    applyOperation(d, { op: 'mask', id: group, x: 0, y: 0, width, height })
    cover(d.layers.at(-1).mask, (x, y) => {
      const value = (x * 5 + 7 * y) & 255
      return [value, value, value, 255]
    })
  }
  return d
}
const modes = blendModes.filter((mode) => !['normal', 'dissolve'].includes(mode))
export function* passCards() {
  const variants = [
    [false, true, 255, true, 255],
    [false, false, 255, true, 255],
    [true, true, 255, true, 255],
    [true, false, 255, true, 255],
    [true, false, 127, true, 164],
    [true, false, 173, false, 169],
  ]
  for (const [j, args] of variants.entries())
    for (const mode of modes) {
      const file = mode.replaceAll(' ', '-') + '-' + j + '.psd'
      yield [{ file, mode, args }, makeCard(mode, ...args)]
    }
}
export function* isolatedCards() {
  const variants = [
    [false, true, 255, 128, false],
    [true, false, 255, 128, false],
    [true, true, 127, 255, false],
    [true, false, 127, 255, false],
    [true, true, 127, 164, false],
    [true, false, 127, 164, false],
    [true, false, 255, 255, true],
    [true, false, 255, 137, true],
    [true, false, 143, 255, true],
    [true, false, 143, 154, true],
  ]
  for (const [j, args] of variants.entries())
    for (const mode of ['normal', ...modes]) {
      const [prior, solid, strength, fade, masked] = args
      const file = mode.replaceAll(' ', '-') + '-' + j + '.psd'
      yield [{ file, mode, args }, makeCard(mode, prior, solid, strength, true, fade, true, masked)]
    }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(process.argv[2], 'input')
  mkdirSync(process.argv[2])
  mkdirSync(dir)
  const cases = []
  const cards = process.argv.includes('--isolated') ? isolatedCards : passCards
  for (const [row, d] of cards()) {
    const buf = saveDocument(d)
    verifySaved(d, buf)
    writeFileSync(join(dir, row.file), buf, { flag: 'wx' })
    cases.push(row)
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
