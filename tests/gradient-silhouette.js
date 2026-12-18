import '../cli/engine.js'
import assert from 'node:assert/strict'
import { writePsd } from 'ag-psd'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { scanPSD } from '../core/preserve.js'
import { makeGeometry } from '../core/paths.js'
import { applyOperation, openDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

export const layerStarts = [7, 5478, 1147]
export const pageStarts = [1691, 10640, 901]
let seed = 131072
const sequence = Uint8Array.from({ length: 16386 }, () => {
  seed = (seed * 16807) % 2147483647
  return seed >>> 23
}).subarray(2)
export function silhouette(bad = '', height = 12) {
  const width = 16
  const image = () => ({ width, height, data: new Uint8ClampedArray(width * height * 4) })
  const paper = image(),
    ink = image(),
    merged = image()
  const color = [166, 69, 19]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const j = (y * width + x) * 4
      const back = 41 + ((x * 41 + y * 17) % 192)
      const a = Math.round(
        255 * (x === 0 || x === width - 1 ? 0.6 : 1) * (y === 0 || y === height - 1 ? 0.8 : 1),
      )
      const alpha = a + Math.round(((255 - a) * back) / 255)
      const mix = Math.round((255 * a) / alpha)
      for (let k = 0; k < 3; k++) {
        const value = (starts) =>
          Math.floor((255 * x) / width + sequence[((starts[k] + y * width) % 12281) + x] / 256)
        paper.data[j + k] = color[k]
        ink.data[j + k] = value(layerStarts)
        merged.data[j + k] = Math.round((color[k] * (255 - mix) + value(pageStarts) * mix) / 255)
      }
      paper.data[j + 3] = back
      ink.data[j + 3] = a
      merged.data[j + 3] = alpha
    }
  }
  if (bad === 'layer') ink.data[41] ^= 12
  if (bad === 'merged') merged.data[125] ^= 20
  if (bad === 'alpha') merged.data[3] ^= 10
  const vectorFill = {
    name: 'Gray',
    type: 'solid',
    style: 'linear',
    smoothness: 0,
    angle: 0,
    scale: 1,
    align: false,
    dither: true,
    colorStops: [0, 1].map((location) => ({
      location,
      midpoint: 0.5,
      color: { r: 255 * location, g: 255 * location, b: 255 * location },
    })),
    opacityStops: [0, 1].map((location) => ({ location, midpoint: 0.5, opacity: 1 })),
  }
  const { vectorMask } = makeGeometry(
    { width, height },
    { kind: 'rectangle', x: 0.4, y: 0.2, width: width - 0.8, height: height - 0.4 },
  )
  const raw = new Uint8Array(
    writePsd({
      width,
      height,
      imageData: merged,
      children: [
        { name: 'Ink', imageData: paper },
        { name: 'Dithered shape', imageData: ink, vectorMask, vectorFill },
      ],
    }),
  )
  const header = scanPSD(raw)
  assert.equal(header.channels, 4)
  const result = new Uint8Array(header.composite + 2 + width * height * 4)
  result.set(raw.subarray(0, header.composite))
  for (let k = 0; k < 4; k++)
    for (let j = 0; j < width * height; j++) {
      const alpha = merged.data[j * 4 + 3]
      result[header.composite + 2 + k * width * height + j] =
        k === 3 ? alpha : 255 - Math.round(((255 - merged.data[4 * j + k]) * alpha) / 255)
    }
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const output = process.argv[2]
  mkdirSync(output)
  for (let height of [10, 12, 15]) {
    const bytes = silhouette('', height)
    const d = openDocument(bytes)
    assert.deepEqual(d.layers[1].gradientPhase?.phases, pageStarts)
    applyOperation(d, { op: 'rebuildComposite' })
    const rebuilt = saveDocument(d)
    verifySaved(d, rebuilt)
    writeFileSync(join(output, 'source-' + height + '.psd'), bytes, { flag: 'wx' })
    writeFileSync(join(output, 'rebuilt-' + height + '.psd'), rebuilt, { flag: 'wx' })
  }
}
