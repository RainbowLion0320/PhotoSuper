import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { attachData } from '../core/precision.js'
import { verifySaved } from '../core/audit.js'
function card(mode, alpha, kind, user, vector, fade, fill, feather) {
  const width = 256,
    height = 128
  const d = createDocument(width, height, '#d35a0e')
  const cover = (canvas, run) => {
    const ctx = canvas.getContext('2d'),
      image = ctx.createImageData(width, height)
    for (let i = 0; i < width * height; i++) {
      const x = i & 255,
        y = i >> 8
      image.data.set(run(x, y), i * 4)
    }
    ctx.putImageData(image, 0, 0)
    attachData(canvas, image)
  }
  if (alpha) cover(d.layers[0].canvas, (x, y) => [211, 90, 14, (x + 3 * y) & 255])
  if (mode === 'dissolve') {
    for (let i = 0; i < 4; i++) {
      const id = applyOperation(d, {
        op: 'shape',
        kind: 'ellipse',
        x: 8.35 + 39 * i,
        y: 3.55 + 5 * i,
        width: 99.25,
        height: 98.5,
        color: ['#faf810', '#ad138f', '#3b8fee', '#543111'][i],
      })
      applyOperation(d, { op: 'set', id, blendMode: mode, opacity: fade / 255, fillOpacity: fill / 255 })
    }
  } else {
    const id = applyOperation(d, { op: 'rect', x: 0, y: 0, width, height, color: '#00ffff' })
    if (kind !== 'vector') applyOperation(d, { op: 'mask', id, x: 0, y: 0, width, height })
    if (kind !== 'vector') applyOperation(d, { op: 'maskOptions', id, density: user / 255, feather })
    if (kind !== 'user')
      applyOperation(d, {
        op: 'vectorMask',
        id,
        kind: 'ellipse',
        x: 21.3,
        y: 12.2,
        width: 216.65,
        height: 106.75,
        density: vector / 255,
        feather,
      })
    applyOperation(d, { op: 'set', id, blendMode: mode, opacity: fade / 255, fillOpacity: fill / 255 })
    const l = d.layers.at(-1)
    cover(l.canvas, (x, y) => [0, 255, 255, (x + 13 * y) & 255])
    if (kind === 'off') applyOperation(d, { op: 'blending', id, transparencyShapesLayer: false })
    if (kind !== 'vector')
      cover((l.realMask || l.mask).canvas, (x, y) => {
        let m = (7 * x + 5 * y) & 255
        return [m, m, m, 255]
      })
  }
  return d
}
export function* maskCards() {
  // User and vector masks gate different parts of the paint when
  // transparency is excluded. Keep independent opacity and Fill controls.
  const combined = [
    [255, 255, 255, 255, 0],
    [191, 129, 255, 255, 0],
    [72, 87, 255, 255, 0],
    [255, 255, 131, 255, 0],
    [192, 128, 177, 159, 0],
    [255, 213, 255, 255, 1.5],
    [214, 101, 136, 214, 4],
  ]
  const granular = [
    [255, 255, 128, 255, 0],
    [255, 255, 255, 136, 0],
    [255, 255, 191, 178, 0],
  ]
  const separate = [
    [128, 171, 177, 159, 0],
    [172, 192, 131, 255, 0],
    [255, 213, 255, 255, 1.5],
    [214, 101, 136, 214, 4],
  ]
  for (const kind of ['both', 'user', 'vector', 'off']) {
    const both = kind === 'both'
    for (const mode of ['normal', 'multiply', 'difference', both ? 'dissolve' : 'linear dodge']) {
      const settings = mode === 'dissolve' ? granular : both ? combined : separate
      for (const alpha of both ? [false, true] : [true]) {
        for (const [i, args] of settings.entries()) {
          const file = [kind, mode.replaceAll(' ', '-'), Number(alpha), i].join('-') + '.psd'
          yield [{ file, mode, kind, alpha, args }, card(mode, alpha, kind, ...args)]
        }
      }
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(process.argv[2], 'input')
  mkdirSync(process.argv[2])
  mkdirSync(dir)
  const cases = []
  for (let [row, d] of maskCards()) {
    const buf = saveDocument(d)
    verifySaved(d, buf)
    writeFileSync(join(dir, row.file), buf, { flag: 'wx' })
    cases.push(row)
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
