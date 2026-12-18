// Synthetic high-bit-depth layers. Exercise endpoints, near-ties, small
// and large alpha, and a non-byte sample in every channel.
import '../cli/engine.js'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, openDocument, applyOperation, saveDocument } from '../core/document.js'
import { processImage } from '../core/component-edit.js'
import { attachData, colorView, maskView } from '../core/precision.js'
import { verifySaved } from '../core/audit.js'

const modes = ['linear burn', 'linear dodge', 'color burn', 'color dodge',
  'vivid light', 'linear light', 'hard mix', 'difference']
const controls = ['normal', 'multiply', 'screen', 'darken', 'lighten', 'subtract', 'divide',
  'exclusion', 'overlay', 'hard light', 'soft light', 'pin light']
const endpoints = [0, 1, 2, 3, 254, 257, 1000, 8192, 16383, 16384, 16385, 24576, 32765, 32766, 32767, 32768]
const width = 256, height = 64
const word = n => 2 * n - (n > 16384 ? 1 : 0)

export function wordCard(mode, fill, opacity, shapes, clear, space = 'RGB', mask = false) {
  const d = createDocument(width, height, '#ffffff', { depth: 16, mode: space })
  const id = applyOperation(d, { op: 'rect', x: 0, y: 0, width, height, color: '#000000' })
  let seed = 45
  const random = () => (seed = seed * 16807 % 2147483647) % 32769
  for (const [top, layer] of d.layers.entries()) {
    const data = new Uint16Array(width * height * 4)
    for (let i = 0; i < width * height; i++) {
      const x = i % width, y = i >>> 8
      const base = endpoints[x & 15]
      const source = endpoints[x >>> 4]
      const alpha = top ? (y < 16 ? 32768 : y < 32 ? endpoints[y - 16] : random()) :
        clear ? (y < 16 ? endpoints[y] : random()) : 32768
      data.set([word(top ? source : base), word(random()), word(random()), word(alpha)], i * 4)
    }
    const p = { width, height, data }
    if (space === 'Grayscale') {
      for (let i = 0; i < data.length; i += 4) data[i + 1] = data[i + 2] = data[i]
    }
    if (space === 'CMYK') {
      const planes = Array.from({ length: 4 }, (_, k) =>
        Uint16Array.from({ length: width * height }, (_, i) =>
          k === 3 ? word(random()) : data[4 * i + k]))
      layer.canvas = processImage(d, p, planes)
    } else layer.canvas = attachData(colorView(p), p)
  }
  if (mask) {
    applyOperation(d, { op: 'mask', id, x: 0, y: 0, width, height })
    const data = new Uint16Array(4 * width * height)
    for (let i = 0; i < width * height; i++) {
      const m = word(i % 8 === 0 ? endpoints[i % 15] : random())
      data.set([m, m, m, 65535], i * 4)
    }
    d.layers.at(-1).mask.canvas = maskView({ width, height, data })
  }
  applyOperation(d, { op: 'blending', id, transparencyShapesLayer: shapes })
  applyOperation(d, { op: 'set', id, blendMode: mode, fillOpacity: fill / 255, opacity: opacity / 255 })
  return d
}

// One white column for each slider step. A black column at the left
// also makes an off-by-one shift visible to independent planar readers.
function* sliderCases() {
  for (const mode of ['normal', 'linear dodge']) {
    for (const property of ['fillOpacity', 'opacity']) {
      const d = createDocument(256, 4, '#000000', { depth: 16 })
      for (let i = 1; i <= 255; i++) {
        applyOperation(d, { op: 'rect', x: i, y: 0, width: 1, height: 4, color: '#ffffff' })
        const layer = d.layers.at(-1)
        layer[property] = i / 255
        layer.blendMode = mode
      }
      const file = mode.replace(' ', '-') + (property === 'opacity' ? '-opacity' : '-fill') + '.psd'
      yield [{ file }, d]
    }
  }
}

const suites = {
  words: [
    [128, 255, false, false], [204, 255, true, false],
    [255, 255, true, false], [83, 179, true, false],
    [217, 67, false, false], [141, 179, false, true],
    [141, 179, true, true], [255, 255, true, true],
  ],
  limits: [
    [255, 193, false, true], [255, 166, true, true],
    [254, 17, true, true], [1, 235, true, true],
    [254, 255, false, true], [255, 255, false, false],
  ],
  plates: [
    [128, 255, false, false, 'CMYK'], [245, 143, true, true, 'CMYK'],
    [123, 106, true, false, 'Grayscale'], [201, 183, false, true, 'Grayscale'],
    [141, 179, true, true, 'RGB', true], [141, 179, false, true, 'RGB', true],
    [255, 255, true, true, 'RGB', true], [200, 101, true, false, 'RGB', true],
  ],
}
const color = ['hue', 'saturation', 'color', 'luminosity', 'darker color', 'lighter color']
const masked = ['multiply', 'color burn', 'normal', 'vivid light', 'difference', 'linear dodge', 'exclusion']

export function* wordCases(series) {
  if (series === 'sliders') return yield* sliderCases()
  if (!Object.hasOwn(suites, series)) throw new Error('Use words, limits, plates or sliders')
  for (const [j, args] of suites[series].entries()) {
    const testModes = [...modes, ...controls]
    if (series !== 'words') testModes.push(...color)
    for (const mode of testModes) {
      if (series === 'plates' && j >= 2 && !masked.includes(mode)) continue
      const file = mode.replaceAll(' ', '-') + '-' + j + '.psd'
      yield [{ file, mode, args }, wordCard(mode, ...args)]
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [root, series] = process.argv.slice(2)
  const cases = []
  if (series === '--redraw') {
    const dir = join(root, 'redraw')
    mkdirSync(dir)
    for (const { file } of JSON.parse(readFileSync(join(root, 'input', 'cases.json')))) {
      const source = openDocument(readFileSync(join(root, 'returned', file)))
      applyOperation(source, { op: 'rebuildComposite' })
      const bytes = saveDocument(source)
      verifySaved(source, bytes)
      writeFileSync(join(dir, file), bytes, { flag: 'wx' })
    }
  } else {
    const dir = join(root, 'input')
    mkdirSync(root)
    mkdirSync(dir)
    for (const [row, source] of wordCases(series)) {
      const bytes = saveDocument(source)
      verifySaved(source, bytes)
      writeFileSync(join(dir, row.file), bytes, { flag: 'wx' })
      cases.push(row)
    }
    writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
  }
}
