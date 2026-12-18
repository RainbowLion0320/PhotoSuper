// Deliberately inconsistent composites. All art and strings are generated here.
import '../cli/engine.js'
import { writePsdUint8Array } from 'ag-psd'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openDocument, applyOperation, saveDocument, surface } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { makeGeometry, filePathMask } from '../core/paths.js'

const width = 336, height = 128
function tile(w, h, color, alpha = 1) {
  const canvas = surface(w, h)
  const g = canvas.getContext('2d')
  g.fillStyle = color
  g.globalAlpha = alpha
  g.fillRect(0, 0, w, h)
  g.globalAlpha = 1
  return canvas
}
const make = (psb, canvas, children) => writePsdUint8Array(
  { width: canvas.width, height: canvas.height, children, canvas }, { psb, noBackground: true },
)

export function whitePreview(kind, psb = false) {
  const ink = tile(128, 80, '#0e4f7c', 0.6)
  const ctx = ink.getContext('2d')
  ctx.fillStyle = '#2558b6'
  ctx.fillRect(16, 16, 96, 48)
  const art = { name: 'Blue', canvas: ink, left: 54, top: 24 }
  const spare = { name: 'Spare', hidden: true, canvas: tile(10, 10, '#efa020') }
  const canvas = tile(width, height, '#ffffff', kind === 'paper' ? 1 : 0)
  const g = canvas.getContext('2d')
  g.drawImage(ink, art.left, art.top)
  if (kind === 'matte' || kind === 'tint') {
    const pixels = g.getImageData(0, 0, width, height)
    const p = pixels.data
    for (let i = 0; i < p.length; i += 4) {
      const a = p[i + 3] / 255
      for (let k = 0; k < 3; k++) {
        const background = kind === 'tint' && k === 0 ? 150 : 255
        p[i + k] = p[i + k] * a + background * (1 - a)
      }
    }
    g.putImageData(pixels, 0, 0)
  }
  return make(psb, canvas, [art, spare])
}

export function absentText(psb = false, y = 80, fontSize = 42, transform = [1, 0, 0, 1, 40, y]) {
  const canvas = tile(width, height, '#ffffff')
  const text = {
    text: 'Format 9g', transform, shapeType: 'point', pointBase: [0, 0],
    style: { font: { name: 'ArialMT' }, fontSize, fillColor: { r: 10, g: 20, b: 60 } },
    paragraphStyle: { autoLeading: 1 }, orientation: 'horizontal', antiAlias: 'sharp',
  }
  return make(psb, canvas, [{ name: 'Page', canvas }, { name: 'Title', text }])
}

export const clipCases = ['filled', 'masked', 'opaque', 'normal', 'pass', 'pixel']
function vectorGroups(psb) {
  const area = { width, height }
  const group = (name, x, y, color, blendMode) => {
    const rect = makeGeometry(area, { kind: 'rectangle', x, y, width: 140, height: 70 })
    const vectorMask = filePathMask(rect.vectorMask, area)
    const shape = { name: name + ' plate', vectorMask, vectorFill: { type: 'color', color } }
    return { name, blendMode, children: [shape] }
  }
  return make(psb, tile(width, height, '#ffffff', 0), [
    group('First', 60, 13, { r: 0, g: 255, b: 255 }, 'pass through'),
    group('Second', 140, 45, { r: 255, g: 255, b: 0 }, 'multiply'),
  ])
}

export function clipPreview(kind, psb = false) {
  const canvas = tile(120, 72, '#ff00ff')
  const alpha = kind === 'opaque' ? 1 : 128 / 255
  const mask = (w, h, left, top) => ({ canvas: tile(w, h, '#808080'), left, top, defaultColor: 0 })
  const child = { name: 'Card', left: 14, top: 16, canvas: tile(92, 40, '#1c68cc', alpha) }
  const accent = { name: 'Ribbon', left: 44, top: 10, canvas: tile(60, 50, '#f23044', 200 / 255),
    clipping: true, opacity: 128 / 255 }
  const base = { name: 'Group', blendMode: kind === 'pass' ? 'pass through' : 'normal', children: [child] }
  if (kind === 'filled' || kind === 'masked') {
    const inner = { name: 'Inner', left: 28, top: 16, canvas: tile(48, 40, '#34d025', 200 / 255),
      clipping: true, opacity: 128 / 255 }
    if (kind === 'filled') inner.fillOpacity = 128 / 255
    else inner.mask = mask(48, 40, 28, 16)
    base.children = [{ name: 'Nested', blendMode: 'normal', children: [child, inner] }]
  }
  if (kind === 'pixel') child.mask = mask(92, 40, 14, 16)
  return make(psb, canvas, [kind === 'pixel' ? child : base, accent])
}

export function* recoveryCases() {
  for (const psb of [false, true]) {
    const file = (id) => psb ? 'edge-' + id + '.psb' : id + '.psd'
    for (const state of ['paper', 'matte']) yield { file: file(state), bytes: whitePreview(state, psb), state }
    for (const kind of clipCases) yield { file: file(kind), bytes: clipPreview(kind, psb), state: 'solid' }
    yield { file: file('vector-groups'), bytes: vectorGroups(psb), state: 'solid' }
    yield { file: file('type-cache'), bytes: absentText(psb), state: 'text' }
    yield { file: file('baseline-cache'), bytes: absentText(psb, 0), state: 'text' }
  }
}

export function* fitCases() {
  for (const psb of [false, true]) {
    const file = (id) => psb ? 'edge-' + id + '.psb' : id + '.psd'
    for (const [id, bytes] of [
      ['type', absentText(psb)],
      ['baseline', absentText(psb, 0)],
      ['oversize', absentText(psb, 0, 105)],
      ['tilted', absentText(psb, 0, 42, [0.8, 0.6, -0.6, 0.8, -200, -100])],
      ['bottom', absentText(psb, 214)],
    ]) yield { file: file(id + '-cache'), bytes, state: 'text' }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  for (const dir of ['original', 'input']) mkdirSync(join(root, dir))
  const cases = []
  const fit = process.argv.includes('--fit')
  for (const { file, bytes, state } of fit ? fitCases() : recoveryCases()) {
    const d = openDocument(bytes)
    applyOperation(d, { op: 'rebuildComposite', restoreText: fit ? 'fit' : state === 'text' })
    const saved = saveDocument(d)
    verifySaved(d, saved)
    writeFileSync(join(root, 'original', file), bytes)
    writeFileSync(join(root, 'input', file), saved)
    cases.push({ file, state })
  }
  writeFileSync(join(root, 'input', 'cases.json'), JSON.stringify(cases))
}
