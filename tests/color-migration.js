// A paired set of component, alpha and gamut ramps for photoshop-reopen.jsx.
import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createDocument, saveDocument, applyOperation as edit } from '../core/document.js'
import { attachData } from '../core/precision.js'
import { verifySaved } from '../core/audit.js'

const dir = process.argv[2]
if (!dir) throw Error('Provide a new test output directory.')
const input = join(dir, 'input')
mkdirSync(dir)
mkdirSync(input)
const cases = []
function put(name, doc, params) {
  const bytes = saveDocument(doc)
  const file = name.replaceAll(' ', '-') + '.psd'
  verifySaved(doc, bytes)
  writeFileSync(join(input, file), bytes)
  cases.push({ file, depth: doc.depth, ...params })
}
function ramp(canvas, depth, over = false) {
  const ctx = canvas.getContext('2d')
  const im = ctx.getImageData(0, 0, 256, 256)
  for (let i = 0; i < 65536; i++) {
    const x = i & 255,
      y = i >> 8
    const rgb = over
      ? [(73 * x + 47 * y + 97) % 256, (x * 13 + 91 * y + 83) % 256, (x * 119 + y * 7 + 9) % 256]
      : [x, y, (x * 3 + 5 * y + 251) % 256]
    im.data.set(rgb, i * 4)
  }
  ctx.putImageData(im, 0, 0)
  if (depth > 8)
    attachData(canvas, {
      width: 256,
      height: 256,
      data:
        depth === 16 ? Uint16Array.from(im.data, (v) => v * 257) : Float32Array.from(im.data, (v) => v / 255),
    })
}
for (const depth of [8, 16, 32]) {
  function base() {
    const d = createDocument(256, 256, '#000000', { depth })
    ramp(d.layers[0].canvas, depth)
    return d
  }
  for (const mode of ['hue', 'saturation', 'color', 'luminosity', 'darker color', 'lighter color']) {
    const d = base()
    const id = edit(d, { op: 'rect', x: 0, y: 0, width: 256, height: 256, color: '#ffffff' })
    ramp(d.layers[1].canvas, depth, true)
    edit(d, { op: 'set', id, blendMode: mode })
    put('c' + depth + '-' + mode, d, { mode })
  }
  for (const [label, color, density] of [
    ['orange', '#ec8a00', 0.25],
    ['blue', '#144ee7', 0.7],
    ['cyan', { l: 0.7, a: -0.8, b: -0.5 }, 0.6],
  ])
    for (const preserveLuminosity of [true, false]) {
      const d = base()
      const settings = { density, preserveLuminosity }
      if (typeof color === 'string') settings.color = color
      edit(d, { op: 'adjustment', kind: 'photo filter', settings })
      // A synthetic Lab descriptor beyond sRGB gamut, as in older layered files.
      if (typeof color !== 'string') d.layers[1].adjustment.color = color
      put('filter' + depth + '-' + label + (preserveLuminosity ? '-light' : ''), d, {
        density,
        preserveLuminosity,
      })
    }
}
for (const mode of [
  'normal',
  'multiply',
  'screen',
  'color',
  'luminosity',
  'hue',
  'hard mix',
  'lighter color',
]) {
  const d = createDocument(256, 256)
  for (let k = 0; k < 3; k++) {
    const id = edit(d, {
      op: 'rect',
      x: 0,
      y: 0,
      width: 256,
      height: 256,
      color: ['#0000ff', '#00ff00', '#ff0000'][k],
    })
    const ctx = d.layers.at(-1).canvas.getContext('2d')
    const im = ctx.getImageData(0, 0, 256, 256)
    if (k < 2) for (let i = 0; i < 65536; i++) im.data[4 * i + 3] = k ? i % 256 : i >> 8
    ctx.putImageData(im, 0, 0)
    edit(d, { op: 'set', id, opacity: 128 / 255, blendMode: k ? mode : 'normal' })
  }
  put('alpha-' + mode, d, { mode, transparent: true })
}
writeFileSync(join(input, 'cases.json'), JSON.stringify(cases, null, 2) + '\n')
console.log(cases.length, 'component and filter tests written')
