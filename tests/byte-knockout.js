// Two layers ramp their alpha along independent axes. An opaque paint
// below the group distinguishes a deep cut from a shallow cut. Offset
// tests also exercise a transparent hole and tiles beyond both rasters.
import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const modes = ['normal', 'multiply', 'screen', 'difference', 'linear burn', 'color dodge', 'hard mix']
const basic = ['full', 'layer', 'fill', 'clear', 'normal', 'iso', 'deep']
const advanced = [
  'off', 'offfill', 'isoff', 'deepoff', 'layeroff', 'sourcerange',
  'underrange', 'sourceoff', 'underoff', 'both', 'bothiso', 'bothcut',
]

function make(kind, blendMode, offset) {
  const doc = createDocument(256, 256, '#3acd85')
  const ids = []
  applyOperation(doc, { op: 'rect', x: 0, y: 0, width: 256, height: 256, color: '#ffd92c' })
  const range = { channel: 'gray' }
  if (kind.includes('source') || kind === 'bothcut') range.source = [20, 156, 214, 250]
  if (kind.includes('under') || kind === 'bothcut') range.underlying = [20, 200, 206, 249]
  const options = {
    op: 'blending', transparencyShapesLayer: !kind.includes('off'),
    knockout: kind.startsWith('deep') ? 'deep' : 'shallow',
  }
  if (range.source || range.underlying) options.blendIf = [range]
  const opacity = basic.includes(kind) ? kind === 'layer' : !['off', 'offfill'].includes(kind)
  const reduce = basic.includes(kind) ? kind === 'fill' : !['off', 'layeroff'].includes(kind)
  for (let k = 0; k < 2; k++) {
    const rect = offset
      ? { x: k ? 107 : 22, y: k ? 51 : 77, width: 112, height: 128 }
      : { x: 0, y: 0, width: 256, height: 256 }
    const id = applyOperation(doc, { op: 'rect', ...rect, color: '#000000', name: 'Cut ' + (k + 1) })
    const ctx = doc.layers.at(-1).canvas.getContext('2d')
    const image = ctx.createImageData(rect.width, rect.height)
    for (let i = 0; i < rect.width * rect.height; i++) {
      const x = i % rect.width, y = Math.floor(i / rect.width)
      const clear = offset && (x - 50) ** 2 + (y - 40) ** 2 < 400
      const alpha = clear ? 0 : (k ? y : x) * (offset ? 2 : 1)
      image.data.set([k ? 0 : 255, k ? 255 : 0, 255, alpha], i * 4)
    }
    ctx.putImageData(image, 0, 0)
    applyOperation(doc, {
      op: 'set', id, blendMode, opacity: opacity ? 179 / 255 : 1,
      fillOpacity: kind === 'clear' ? 0 : reduce ? 141 / 255 : 1,
    })
    if (kind !== 'normal') applyOperation(doc, { ...options, id })
    ids.push(id)
  }
  const id = applyOperation(doc, { op: 'group', ids, name: 'Stack' })
  const isolated = ['iso', 'isoff', 'bothiso'].includes(kind)
  applyOperation(doc, { op: 'set', id, blendMode: isolated ? 'normal' : 'pass through' })
  return doc
}

export function* knockoutCards() {
  for (const offset of [false, true]) {
    for (const blendMode of offset ? modes.slice(0, 2) : modes) {
      for (const kind of offset ? advanced : [...basic, ...advanced]) {
        const name = (offset ? 'offset-' : '') + kind + '-' + blendMode.replaceAll(' ', '-')
        yield [name + '.psd', make(kind, blendMode, offset)]
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  const dir = join(root, 'input')
  mkdirSync(dir)
  const cases = []
  for (const [file, doc] of knockoutCards()) {
    const bytes = saveDocument(doc)
    verifySaved(doc, bytes)
    writeFileSync(join(dir, file), bytes, { flag: 'wx' })
    cases.push({ file })
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
