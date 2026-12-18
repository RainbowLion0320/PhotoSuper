// Opaque 8-bit ramps isolate one blend at a time. x is backdrop, y source.
// The colored split test also exercises luminance rounding on unequal channels.
import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { blendModes } from '../core/blend.js'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { processImage } from '../core/component-edit.js'

export const ramps = [...blendModes, 'if', 'if-source', 'if-channel', 'if-narrow', 'if-color']
  .filter((s) => s !== 'pass through')
  .map((s) => s.replaceAll(' ', '-') + '.psd').sort()

export const fillRamps = [
  'linear-light', 'color-burn', 'color-dodge', 'divide', 'hard-mix',
  'vivid-light', 'difference', 'linear-burn', 'linear-dodge',
].flatMap((mode) => {
  const values = [51, 191]
  if (['linear-light', 'hard-mix', 'vivid-light'].includes(mode))
    values.push(1, 2, 85, 127, 128, 129, 170, 200, 252, 253, 254)
  return values.map((v) => mode + '-' + v + '.psd')
}).sort()

export const splitRamps = ['normal', 'multiply', 'color-burn', 'linear-burn', 'color-dodge',
  'linear-dodge', 'linear-light', 'vivid-light', 'hard-mix', 'difference'].flatMap(mode =>
  ['source', 'both'].map(side => 'coverage-' + side + '-' + mode + '.psd'),
).concat(['coverage-all-normal.psd', 'coverage-all-linear-light.psd']).sort()

// Exercise every source alpha. For the translucent suites the backdrop
// varies along the other axis or holds one half-coverage byte.
function colorCoverage(backdrop = 'interior') {
  const d = makeRamp('normal.psd')
  d.layers[0].hidden = backdrop !== 'interior'
  for (const [k, layer] of d.layers.slice(1).entries()) {
    const ctx = layer.canvas.getContext('2d'), im = ctx.createImageData(256, 256)
    for (let i = 0; i < 65536; i++) {
      const x = i & 255, y = i >> 8
      const a = backdrop === 'interior' ? 255 : backdrop === 'half' ? 128 : x
      im.data.set(k ? [x, 255 - x, (x * 19) & 255, y] : [(x * 7) & 255, (x * 11) & 255, 255 - x, a], i * 4)
    }
    ctx.putImageData(im, 0, 0)
  }
  return d
}

function coverageRamp(file) {
  const [, side, mode] = file.match(/^coverage-(\w+)-(.+)\.psd$/)
  const d = colorCoverage()
  const id = d.layers.at(-1).id
  const split = [21, 185, 216, 251]
  const channels = side === 'all' ? ['gray', 'red', 'green', 'blue'] : ['red']
  const blendIf = channels.map(channel => ({
    channel, source: split, ...(side === 'source' ? {} : { underlying: split }),
  }))
  applyOperation(d, { op: 'blending', id, blendIf })
  applyOperation(d, { op: 'set', id, blendMode: mode.replaceAll('-', ' '), opacity: 179 / 255, fillOpacity: 141 / 255 })
  return d
}

// Cover both sides of Transparency Shapes Layer, including the full
// Fill endpoint and ungrouped interior paint over a graded source.
const modes = ['linear-burn', 'linear-dodge', 'difference', 'linear-light', 'vivid-light',
  'hard-mix', 'color-burn', 'color-dodge', 'normal', 'multiply']
export const styledRamps = modes.flatMap(mode =>
  ['style', 'off', 'full', 'regular', 'both'].map(kind => 'interior-' + kind + '-' + mode + '.psd'),
).sort()
export const translucentRamps = [
  ...styledRamps.flatMap(file => ['half', 'pair'].map(kind => file.replace('interior', kind))),
  ...modes.flatMap(mode => ['son', 'soff', 'don', 'doff', 'bon', 'boff'].map(kind =>
    'ranges-' + kind + '-' + mode + '.psd')),
].sort()

function styledRamp(file) {
  const [, group, kind, mode] = file.match(/^(\w+)-(\w+)-(.+)\.psd$/)
  const d = colorCoverage(group)
  const variable = group === 'pair' || group === 'ranges'
  const id = d.layers.at(-1).id
  const options = { op: 'blending', id, transparencyShapesLayer: ['style', 'regular'].includes(kind) }
  if (group === 'ranges') {
    const red = { channel: 'red' }
    if (kind[0] !== 'd') red.source = [21, 185, 216, 251]
    if (kind[0] !== 's') red.underlying = [21, 185, 216, 251]
    options.blendIf = [red]
    options.transparencyShapesLayer = kind.endsWith('on')
  }
  applyOperation(d, options)
  applyOperation(d, { op: 'set', id, blendMode: mode.replaceAll('-', ' '), opacity: (variable ? 179 : 153) / 255,
    fillOpacity: kind === 'full' ? 1 : (variable ? 141 : 128) / 255 })
  if (kind === 'style' || kind === 'both')
    applyOperation(d, { op: 'effect', id, kind: 'solidFill', color: '#c03030', opacity: 0.6, blendMode: 'normal' })
  return d
}

export function makeRamp(file) {
  if (/^(interior|half|pair|ranges)-/.test(file)) return styledRamp(file)
  if (file.startsWith('coverage-')) return coverageRamp(file)
  const fill = file.match(/-(\d+)\.psd$/)
  const mode = file.replace(/(-\d+)?\.psd$/, '').replaceAll('-', ' ')
  const d = createDocument(256, 256, '#000000')
  for (const top of [false, true]) {
    const id = applyOperation(d, {
      op: 'rect', x: 0, y: 0, width: 256, height: 256,
      name: top ? 'Sample' : 'Base', color: '#ffffff',
    })
    const ctx = d.layers.at(-1).canvas.getContext('2d')
    const im = ctx.createImageData(256, 256)
    for (let i = 0; i < 65536; i++) {
      const x = i & 255, y = i >> 8, v = top ? y : x
      const rgb = mode === 'if color' ? top ? [255, 0, 0] : [x, y, 255 - y] : [v, v, v]
      im.data.set([...rgb, 255], i * 4)
    }
    ctx.putImageData(im, 0, 0)
    if (!top) continue
    if (mode.startsWith('if')) {
      const split = mode === 'if narrow' ? [10, 11, 177, 202] : [81, 255, 255, 255]
      const key = mode === 'if source' ? 'source' : 'underlying'
      applyOperation(d, { op: 'blending', id,
        blendIf: [{ channel: mode === 'if channel' ? 'red' : 'gray', [key]: split }] })
    } else applyOperation(d, { op: 'set', id, blendMode: mode, fillOpacity: fill ? Number(fill[1]) / 255 : 1 })
  }
  return d
}

export const inkRamps = ['ink-darker.psd', 'ink-lighter.psd']

// Four bands with no K, equal K, independent K and unequal constant K.
export function inkPair(file) {
  const width = 512, height = 512
  const d = createDocument(width, height, '#ffffff', { mode: 'CMYK', depth: 8 })
  let seed = 791
  function randomByte() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed >>> 24
  }
  for (const top of [false, true]) {
    const id = applyOperation(d, {
      op: 'rect', x: 0, y: 0, width, height, color: '#ffffff', name: top ? 'Ink B' : 'Ink A',
    })
    const planes = Array.from({ length: 4 }, () => new Uint8Array(width * height))
    for (let i = 0; i < width * height; i++) {
      for (let k = 0; k < 3; k++) planes[k][i] = randomByte()
      planes[3][i] = [255, 128, randomByte(), top ? 128 : 255][i >>> 16]
    }
    d.layers.at(-1).canvas = processImage(d, {
      width, height, data: new Uint8Array(4 * width * height).fill(255),
    }, planes)
    if (top) applyOperation(d, { op: 'set', id, blendMode: file.slice(4, -4) + ' color' })
  }
  return d
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  const dir = join(root, 'input')
  mkdirSync(dir)
  const files = [...ramps, ...fillRamps, ...inkRamps, ...splitRamps, ...styledRamps, ...translucentRamps]
  for (const file of files) {
    const d = inkRamps.includes(file) ? inkPair(file) : makeRamp(file)
    const bytes = saveDocument(d)
    verifySaved(d, bytes)
    writeFileSync(join(dir, file), bytes)
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(files.map((file) => ({ file })), null, 2))
}
