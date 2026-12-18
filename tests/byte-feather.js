import '../cli/engine.js'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

// Each band exercises different rounding boundaries: a scalar ramp,
// random gray, a hard step, then intersecting horizontal and vertical edges.
function maskSamples(ctx, width, height) {
  const im = ctx.createImageData(width, height)
  let seed = 179
  for (let i = 0; i < width * height; i++) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    const x = i % width, y = Math.floor(i / width)
    let v
    if (y < 48) v = x
    else if (y < 96) v = seed >>> 24
    else if (y < 144) v = x > 128 ? 255 : 0
    else v = Math.hypot(x % 71 - 35, y - 169) < 18 ? 255 : 0
    im.data.set([v, v, v, 255], i * 4)
  }
  ctx.putImageData(im, 0, 0)
}
export function* featherCards() {
  const width = 256, height = 192
  for (const feather of [0, 0.3, 0.5, 1, 1.1, 1.5, 1.99, 2, 2.01, 2.5, 3, 3.2, 4, 5, 6, 7, 8, 12, 13, 15, 30]) {
    for (const density of [255, 230, 191]) {
      if (density !== 255 && ![0, 0.5, 2, 3, 6].includes(feather)) continue
      const d = createDocument(width, height, '#000000')
      const id = applyOperation(d, { op: 'rect', x: 0, y: 0, width, height, color: '#ffffff' })
      applyOperation(d, { op: 'mask', id, x: 0, y: 0, width, height })
      applyOperation(d, { op: 'maskOptions', id, density: density / 255, feather })
      maskSamples(d.layers.at(-1).mask.canvas.getContext('2d'), width, height)
      const file = 'mask-' + Math.round(feather * 100) + '-' + density + '.psd'
      yield { file, feather, density, d }
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  const dir = join(root, 'input')
  mkdirSync(dir)
  const cases = []
  for (const { d, ...row } of featherCards()) {
    const bytes = saveDocument(d)
    verifySaved(d, bytes)
    writeFileSync(join(dir, row.file), bytes, { flag: 'wx' })
    cases.push(row)
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases, null, 2))
}
