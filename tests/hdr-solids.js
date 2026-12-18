// High dynamic range samples include negative values, highlights above
// white, and non-byte fractions that do not survive a second float cast.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { attachData, nativeData, encodeLinear } from '../core/precision.js'
import { renderTile } from '../core/compositor.js'
import { createDocument, openDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { shapePixels } from '../core/shape-paint.js'
import { hdrPaint } from '../core/hdr-paint.js'

export function* hdrSolids() {
  const values = [0, 0.0057, 0.11017014, 0.24541, 0.32, 0.49999, 0.7, 0.99999,
    1, 1.25, 1.85, 2.5, 4, -0.0425, -0.1, -0.875].map(Math.fround)
  for (const floating of [false, true]) {
    const doc = createDocument(256, 32, '#000000', { depth: 32 })
    const stripes = []
    for (let j = 0; j < values.length; j++) {
      applyOperation(doc, {
        op: 'shape', kind: 'rectangle', name: 'Sample ' + j, x: j * 16, y: 0,
        width: 16, height: 32, color: '#e851ab',
      })
      const l = doc.layers.at(-1)
      const [r, g, b] = [j, (j + 5) % 16, (j + 9) % 16].map(i => values[i])
      const color = floating ? { fr: r, fg: g, fb: b } : { r: r * 255, g: g * 255, b: b * 255 }
      l.vectorFill = hdrPaint({ vectorFill: { type: 'color', color } }).vectorFill
      Object.assign(l, shapePixels(doc, l))
      stripes.push([r, g, b])
    }
    yield [floating ? 'float.psd' : 'rgb.psd', doc, stripes]
  }
}

// Include transparent, partially transparent, and entirely opaque bases.
// The green channel varies by less than one byte between adjacent columns.
// Input swatches are linear light. The display view is only a thumbnail.
function samples(layer, width, height, sample) {
  const data = new Float32Array(width * height * 4)
  const ctx = layer.canvas.getContext('2d')
  const view = ctx.createImageData(width, height)
  for (let i = 0; i < width * height; i++) {
    const values = sample(i % width, Math.floor(i / width))
    data.set(values, 4 * i)
    for (let c = 0; c < 4; c++)
      view.data[4 * i + c] = 255 * (c === 3 ? values[c] : encodeLinear(values[c]))
  }
  ctx.putImageData(view, 0, 0)
  attachData(layer.canvas, { width, height, data })
}

export function* hdrLayers() {
  const width = 256, height = 16
  for (const base of ['clear', 'mixed', 'opaque'])
    for (const kind of ['shape', 'fade', 'solid'])
      for (const amount of [5, 102, 203, 204, 255]) {
        const doc = createDocument(width, height, null, { depth: 32 })
        if (base !== 'clear')
          samples(doc.layers[0], width, height, (x, y) => [
            x / 255, 2 * (y * width + x) / 4096 - 1, 2 * x / 255 - 1, base === 'mixed' ? y / 15 : 1,
          ])
        const vector = kind === 'shape'
        applyOperation(doc, {
          ...(vector ? { op: 'shape', kind: 'rectangle' } : { op: 'rect' }),
          x: 0, y: 0, width: vector ? 192 : width, height, color: '#be896f',
        })
        const layer = doc.layers[1]
        const color = (amount === 203 ? [-0.0425, 1.85, 0.11017014] : [0.11017014, 0.24541, 0.47341])
          .map(Math.fround)
        if (vector) {
          const [fr, fg, fb] = color
          layer.vectorFill = hdrPaint({ vectorFill: { type: 'color', color: { fr, fg, fb } } }).vectorFill
          Object.assign(layer, shapePixels(doc, layer))
        } else {
          samples(layer, width, height, x => [...color, kind === 'fade' ? x / 255 : 1])
        }
        layer.opacity = amount / 255
        yield [[base, kind, amount].join('-') + '.psd', doc]
      }
}

export function* hdrCases() {
  yield* hdrSolids()
  yield* hdrLayers()
}

// Check both the straight samples and the actual saved PSD after a
// forced redraw of the layered file returned by the external editor.
function redraw(root) {
  const dir = join(root, 'redraw')
  mkdirSync(dir)
  const cases = JSON.parse(readFileSync(join(root, 'input', 'cases.json'), 'utf8'))
  for (const { file } of cases) {
    const bytes = readFileSync(join(root, 'returned', file))
    const doc = openDocument(bytes)
    assert.deepEqual(Buffer.from(saveDocument(doc)), bytes)
    const tile = renderTile(doc, { x: 0, y: 0, w: doc.width, h: doc.height }, doc.layers, null, true)
    const merged = nativeData(doc.composite).data
    for (let i = 3; i < tile.length; i += 4) {
      if (tile[i] <= 0) continue
      for (let k = i - 3; k <= i; k++) assert.equal(merged[k], tile[k], file)
    }
    applyOperation(doc, { op: 'rebuildComposite' })
    const output = saveDocument(doc)
    const after = verifySaved(doc, output)
    assert.deepEqual(nativeData(after.composite).data, merged)
    writeFileSync(join(dir, file), output, { flag: 'wx' })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  if (process.argv.includes('--redraw')) {
    redraw(root)
    process.exit(0)
  }
  mkdirSync(root)
  const dir = join(root, 'input')
  mkdirSync(dir)
  const cases = []
  for (const [file, doc, stripes] of hdrCases()) {
    const bytes = saveDocument(doc)
    verifySaved(doc, bytes)
    writeFileSync(join(dir, file), bytes, { flag: 'wx' })
    cases.push({ file, depth: doc.depth, width: doc.width, height: doc.height, stripes })
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
