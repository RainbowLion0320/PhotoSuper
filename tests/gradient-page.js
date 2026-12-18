import '../cli/engine.js'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, saveDocument, openDocument } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { verifySaved } from '../core/audit.js'

function source(mode, depth, width, height) {
  const d = createDocument(width, height, '#625faa', { mode, depth })
  const colors =
    mode === 'Lab'
      ? [
          { l: 18, a: -32, b: 16 },
          { l: 87, a: 48, b: -70 },
        ]
      : mode === 'CMYK'
        ? [
            { c: 75, m: 40, y: 80, k: 90 },
            { c: 25, m: 90, y: 10, k: 25 },
          ]
        : ['#000000', '#ffffff']
  applyOperation(d, {
    op: 'gradientLayer',
    gradient: {
      angle: 0,
      method: 'classic',
      smoothness: 0,
      dither: true,
      stops: colors.map((color) => ({ color })),
    },
  })
  const l = d.layers.at(-1)
  delete l.vectorFill.noisePreSeed
  l.canvas = null
  l.left = l.top = l.right = l.bottom = 0
  return saveDocument(d)
}

const starts = [11931, 1238, 7191, 1909]
let random = 131072
const sequence = Uint8Array.from({ length: 16386 }, () => {
  random = (random * 16807) % 2147483647
  return random >>> 23
}).subarray(2)
const stops = {
  RGB: [
    [0, 1],
    [0, 1],
    [0, 1],
  ],
  Grayscale: [[0, 1]],
  CMYK: [
    [0.25, 0.75],
    [0.6, 0.1],
    [0.2, 0.9],
    [0.1, 0.75],
  ],
  Lab: [
    [0.18, 0.87],
    [0.375, 0.6875],
    [0.5625, 0.2265625],
  ],
}
export function legacyBytes(mode, depth, width = 64, height = 40) {
  const base = source(mode, depth, width, height)
  const { composite, channels } = scanPSD(base)
  const expected = stops[mode]
  assert.equal(channels, expected.length)
  const n = width * height
  const bytes = Buffer.alloc(composite + 2 + (n * channels * depth) / 8)
  bytes.set(base.subarray(0, composite))
  let pos = composite + 2
  for (let k = 0; k < channels; k++) {
    const [a, b] = expected[k].map((c) => Math.round((Math.round(32768 * c) * 255) / 128))
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const ramp = Math.floor((a * (width - x) + b * x) / width)
        const noise = sequence[((starts[k] + width * y) % 12281) + x]
        if (depth === 8) bytes[pos++] = Math.floor((ramp + noise) / 256)
        else {
          const value = Math.floor((ramp * 128) / 255 + noise / 256)
          bytes.writeUInt16BE(Math.round((value * 65535) / 32768), pos)
          pos += 2
        }
      }
  }
  return new Uint8Array(bytes)
}
export function* legacyPages() {
  for (const mode of Object.keys(stops))
    for (const depth of [8, 16])
      for (const [w, h] of [
        [4, 4],
        [64, 40],
      ]) {
        const name = [mode.toLowerCase(), depth, w].join('-') + '.psd'
        yield [name, legacyBytes(mode, depth, w, h)]
      }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  for (const dir of ['input', 'redraw']) mkdirSync(join(root, dir))
  for (const [name, bytes] of legacyPages()) {
    const d = openDocument(bytes)
    assert.deepEqual(saveDocument(d), bytes)
    assert.ok(d.layers.at(-1).pageGrain, name)
    applyOperation(d, { op: 'rebuildComposite' })
    const after = saveDocument(d)
    verifySaved(d, after)
    writeFileSync(join(root, 'input', name), bytes, { flag: 'wx' })
    writeFileSync(join(root, 'redraw', name), after, { flag: 'wx' })
  }
}
