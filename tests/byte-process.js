import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { processImage } from '../core/component-edit.js'

const width = 256,
  height = 256
function chart(mode, paper, opacity) {
  const d = createDocument(width, height, paper ? '#ffffff' : null, { mode, depth: 8 })
  let seed = 2124124
  function sample() {
    seed = (Math.imul(1664525, seed) + 1013904223) | 0
    return seed >>> 24
  }
  for (const top of [false, true]) {
    const id = applyOperation(d, {
      op: 'rect',
      x: 0,
      y: 0,
      width,
      height,
      color: '#eeaa88',
      name: top ? 'Front' : 'Back',
    })
    const planes = Array.from({ length: mode === 'Lab' ? 3 : 4 }, () => new Uint8Array(width * height))
    const data = new Uint8Array(width * height * 4)
    for (let i = 0; i < width * height; i++) {
      data[4 * i + 3] = top ? i >> 8 : i % 256
      for (const p of planes) p[i] = sample()
    }
    d.layers.at(-1).canvas = processImage(d, { width, height, data }, planes)
    if (top) applyOperation(d, { op: 'set', id, opacity: opacity / 255 })
  }
  return d
}
function contour(mode) {
  const d = createDocument(180, 128, '#ffffff', { mode, depth: 8 })
  for (let k = 0; k < 6; k++) {
    const color =
      mode === 'Lab'
        ? { l: 35 + k * 8, a: k * 17 - 37, b: 48 - k * 16 }
        : { c: 88 - k * 9, m: k * 15, y: 24 + k * 5, k: 44 }
    const strokeColor =
      mode === 'Lab'
        ? { l: 44 + k * 5, a: -15 + k * 8, b: 8 - k * 9 }
        : { c: k * 20, m: 72 - k * 9, y: 68, k: 11 }
    applyOperation(d, {
      op: 'shape',
      name: 'Card ' + k,
      kind: 'rectangle',
      radius: 0,
      x: 10.25 + k * 20.5,
      y: 9.75 + k * 3.25,
      width: 50,
      height: 90,
      strokeWidth: 1,
      position: 'center',
      color,
      strokeColor,
    })
  }
  return d
}
export function* processLayers() {
  for (const mode of ['Lab', 'CMYK']) {
    const m = mode.toLowerCase()
    for (const paper of [true, false])
      for (const opacity of [255, 154, 1, 87, 254]) {
        const file = [m, paper ? 'opaque' : 'clear', opacity].join('-') + '.psd'
        yield [{ file, mode, paper, opacity }, chart(mode, paper, opacity)]
      }
    yield [{ file: m + '-shapes.psd', mode, paper: true, shapes: true }, contour(mode)]
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(process.argv[2], 'input')
  mkdirSync(process.argv[2])
  mkdirSync(dir)
  const cases = []
  for (let [row, d] of processLayers()) {
    const buf = saveDocument(d)
    verifySaved(d, buf)
    writeFileSync(join(dir, row.file), buf, { flag: 'wx' })
    cases.push(row)
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
