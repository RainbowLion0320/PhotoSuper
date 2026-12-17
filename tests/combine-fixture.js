import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { imageDocument, saveDocument, surface } from '../core/document.js'
import { combineDocuments } from '../core/combine.js'
import { verifySaved } from '../core/audit.js'
import { alignFixture } from './align-fixture.js'
import { pixelsToCanvas } from '../core/field-pixels.js'

const width = 256,
  height = 96
export const levels = [-4, -2, 0, 2, 4]
export const scene = (x, y, c) => 2 ** (-7 + (x * 10) / 255) * [0.8, 1, 0.55][c] * (0.92 + (0.16 * y) / 95)
const encoded = (v) => (v < 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
export function exposures(move = false, transfer = encoded) {
  return levels.map((ev, j) => {
    const canvas = surface(width, height),
      g = canvas.getContext('2d')
    const frame = g.createImageData(width, height)
    for (let y = 0, i = 0; y < height; y++)
      for (let x = 0; x < width; x++, i += 4) {
        const body = move && x >= 94 + 11 * j && x < 106 + 11 * j && y >= 35 && y < 58
        for (let c = 0; c < 3; c++) {
          const light = body ? [0.78, 0.018, 0.077][c] : scene(x, y, c)
          frame.data[i + c] = Math.round(255 * transfer(Math.min(1, light * 2 ** ev)))
        }
        frame.data[i + 3] = 255
      }
    g.putImageData(frame, 0, 0)
    const name = 'ev-' + (ev + 4) + '.png'
    const bytes = new Uint8Array(canvas.toBuffer('image/png'))
    return { name, doc: imageDocument(canvas, name), ev, bytes }
  })
}
export function hdrScene() {
  const rows = exposures(true)
  return combineDocuments(rows, {
    method: 'hdr',
    smart: true,
    hdr: { response: 'srgb', deghost: true, reference: 3, ghostChannel: true, feather: 0 },
  }).doc
}
export function floatRows() {
  return levels.map((ev) => {
    const data = new Float32Array(16 * 20 * 4)
    for (let i = 0; i < data.length; i += 4)
      data.set([-0.025 * 2 ** ev, 0.3 * 2 ** ev, 5 * 2 ** ev, i === 0 ? 0 : 1], i)
    const doc = imageDocument(pixelsToCanvas({ width: 16, height: 20, data }), 'Linear')
    doc.depth = 32
    return { name: 'linear ' + ev, doc, ev }
  })
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const dir = 'output/playwright/'
  mkdirSync(dir, { recursive: true })
  const rows = exposures(true)
  for (const r of rows) writeFileSync(dir + r.name, r.bytes)
  for (const [i, l] of alignFixture().layers.entries())
    writeFileSync(dir + 'pan-' + i + '.png', l.canvas.toBuffer('image/png'))
  const store = (name, doc) => {
    const data = saveDocument(doc)
    verifySaved(doc, data)
    writeFileSync(dir + 'combine-' + name + (doc.psb ? '.psb' : '.psd'), data)
  }
  store('linear', hdrScene())
  store('signed', combineDocuments(floatRows(), { method: 'hdr', psb: true }).doc)
  store(
    'toned',
    combineDocuments(rows, {
      method: 'hdr',
      depth: 16,
      hdr: {
        keepRadiance: true,
        response: 'srgb',
        deghost: true,
        reference: 3,
        feather: 0,
        ghostChannel: true,
      },
    }).doc,
  )
}
