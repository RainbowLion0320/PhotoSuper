// Unseeded Classic strokes from two generations of pattern filtering.
// Build both layer and page bytes independently of the production sampler.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { surface } from '../core/surface.js'
import { attachData } from '../core/precision.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { scanPSD } from '../core/preserve.js'
import { createDocument, applyOperation, openDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

export const layerStarts = [7, 5478, 1147]
export const pageStarts = [1691, 10640, 901]
let seed = 131072
const sequence = Uint8Array.from({ length: 16386 }, () => {
  seed = (seed * 16807) % 2147483647
  return seed >>> 23
}).subarray(2)

export function ribbon(legacy = false, bad = '') {
  const width = 32,
    height = 24
  const span = bad === 'ambiguous' ? width : 14
  const doc = createDocument(width, height, '#ff0000')
  applyOperation(doc, { op: 'rect', x: 0, y: 0, width: 1, height: 2, color: '#ff00aa' })
  applyOperation(doc, {
    op: 'pattern',
    action: 'define',
    name: 'Ribbon',
    selection: { x: 0, y: 0, width: 2, height: 2 },
  })
  doc.layers.pop()
  const gradient = {
    style: 'linear',
    angle: 0,
    dither: true,
    align: false,
    scale: 1,
    smoothness: 0,
    stops: [{ color: '#000000' }, { color: '#ffffff' }],
  }
  applyOperation(doc, {
    op: 'shape',
    name: 'Dashes',
    kind: 'rectangle',
    x: 0,
    y: 0,
    width: span,
    height,
    strokeWidth: 4,
    position: 'inside',
    dashes: [3, 2],
    patternId: '@last',
    patternScale: legacy ? 0.75 : 1,
    strokeGradient: gradient,
  })
  const layer = doc.layers.at(-1)
  delete layer.vectorStroke.content.noisePreSeed
  const canvas = surface(width, height),
    ctx = canvas.getContext('2d'),
    data = ctx.createImageData(width, height)
  const merged = new Uint8Array(width * height * 3)
  const base = [255, 0, 0]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = y * width + x
      const a = x >= span ? 0 : x === 0 || y === 0 ? 178 : y === height - 1 ? 41 : 255
      const edge =
        x === 1 ? 137 : x === 2 ? 194 : x < 4 || x >= span - 4 || y < 4 || y >= height - 4 ? 255 : 0
      const stroke = (x + y) % 5 === 4 ? 0 : edge
      const color = [255, 0, legacy ? 85 : x % 2 ? 0 : 170]
      for (let k = 0; k < 3; k++) {
        const value = (starts) => {
          const v = Math.floor((255 * x) / width + sequence[((starts[k] + y * width) % 12281) + x] / 256)
          return Math.round((color[k] * (255 - stroke) + v * stroke) / 255)
        }
        data.data[4 * p + k] = value(layerStarts)
        merged[k * width * height + p] = Math.round((base[k] * (255 - a) + a * value(pageStarts)) / 255)
      }
      data.data[4 * p + 3] = a
    }
  if (bad === 'layer') data.data[141] ^= 12
  if (bad === 'merged') merged[103] ^= 32
  ctx.putImageData(data, 0, 0)
  attachData(canvas, data)
  Object.assign(layer, { left: 0, top: 0, right: width, bottom: height, canvas })
  const bytes = saveDocument(doc)
  const header = scanPSD(bytes)
  const output = new Uint8Array(header.composite + 2 + header.channels * width * height).fill(255)
  output.set(bytes.subarray(0, header.composite))
  output[header.composite] = output[header.composite + 1] = 0
  output.set(merged, header.composite + 2)
  return output
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2]
  mkdirSync(dir)
  for (const legacy of [true, false]) {
    const bytes = ribbon(legacy),
      d = openDocument(bytes)
    const hint = d.layers.at(-1).gradientPhase
    assert.deepEqual(hint?.phases, pageStarts)
    assert.deepEqual(hint.outline.starts, layerStarts)
    assert.equal(hint.outline.legacy, legacy)
    applyOperation(d, { op: 'rebuildComposite' })
    const out = saveDocument(d)
    verifySaved(d, out)
    writeFileSync(join(dir, 'source-' + legacy + '.psd'), bytes, { flag: 'wx' })
    writeFileSync(join(dir, 'rebuilt-' + legacy + '.psd'), out, { flag: 'wx' })
  }
}
