// Generate only synthetic PSD / PSB documents with stale or missing previews.
// node tests/rebuild-preview.js output/playwright/rebuild
import '../cli/engine.js'
import { writePsdUint8Array } from 'ag-psd'
import { createCanvas } from '@napi-rs/canvas'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { scanPSD } from '../core/preserve.js'
import { applyOperation, createDocument, openDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

function tile(w, h, color) {
  const canvas = createCanvas(w, h)
  if (color) {
    const g = canvas.getContext('2d')
    g.fillStyle = color
    g.fillRect(0, 0, w, h)
  }
  return canvas
}

export function placeholder(psb = false, state = 'solid') {
  const width = 480, height = 320, base = '#132b3d'
  const canvas = tile(width, height, state === 'transparent' ? null : state === 'single' ? base : '#ff00ff')
  if (state === 'mixed') {
    const g = canvas.getContext('2d')
    g.fillStyle = '#2346ad'
    g.fillRect(0, height - 1, 1, 1)
  }
  const children = [{ id: 1, name: 'Sky', canvas: tile(width, height, base) }]
  if (state !== 'single') {
    const moon = tile(100, 100)
    const g = moon.getContext('2d')
    g.fillStyle = '#ffd887'
    g.beginPath()
    g.arc(50, 50, 48, 0, Math.PI * 2)
    g.fill()
    children.push(
      { id: 2, name: 'Moon', canvas: moon, left: 190, top: 70 },
      { id: 3, name: 'Water', canvas: tile(width, 120, '#29887d'), left: 0, top: 200 },
      { id: 4, name: 'Glint', children: [
        { id: 5, name: 'Reflection', left: 200, top: 216, canvas: tile(80, 6, '#f7d2ac') },
        { id: 6, name: 'Ripple', left: 224, top: 238, canvas: tile(32, 4, '#f7d2ac') },
      ] },
      { id: 7, name: 'Hidden', hidden: true, canvas: tile(90, 48, '#ff3344') },
    )
  }
  return writePsdUint8Array({
    width, height, canvas, children,
    imageResources: {
      versionInfo: {
        hasRealMergedData: state !== 'missing',
        writerName: 'Preview test', readerName: 'Layer test', fileVersion: 1,
      },
    },
  }, { noBackground: true, psb })
}

// Preserve the original layers, but substitute the entire merged image from
// an otherwise identical two-layer file. This exercises native data planes,
// including cases for which an 8-bit visual check cannot prove preservation.
export function* nativePlaceholders() {
  for (const mode of ['RGB', 'Grayscale', 'CMYK', 'Lab']) {
    for (const depth of ['RGB', 'Grayscale'].includes(mode) ? [8, 16, 32] : [8, 16]) {
      for (const psb of [false, true]) {
        const make = (color, accent) => {
          const d = createDocument(47, 25, color, { mode, depth, psb })
          applyOperation(d, { op: 'rect', x: 13, y: 4, width: 15, height: 8, color: accent, name: 'Mark' })
          return saveDocument(d)
        }
        const expected = make('#104acd', '#fecc32')
        const flat = make('#ff00ff', '#ff00ff')
        const top = expected.subarray(0, scanPSD(expected).composite)
        const tail = flat.subarray(scanPSD(flat).composite)
        const bytes = new Uint8Array(top.length + tail.length)
        bytes.set(top)
        bytes.set(tail, top.length)
        const name = (psb ? 'edge-' : '') + mode.toLowerCase() + '-' + depth
        yield { mode, depth, psb, bytes, expected, name, file: name + (psb ? '.psb' : '.psd') }
      }
    }
  }
}

function* samples(native) {
  if (native) return yield* nativePlaceholders()
  for (const psb of [false, true]) {
    for (const state of ['solid', 'transparent', 'missing', 'mixed']) {
      const name = psb ? 'edge-' + state : state
      yield { name, file: name + (psb ? '.psb' : '.psd'), bytes: placeholder(psb, state) }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2], native = process.argv.includes('--native')
  mkdirSync(root)
  for (const dir of ['original', 'input']) mkdirSync(join(root, dir))
  if (native) mkdirSync(join(root, 'expected'))
  const names = []
  for (const { name, file, bytes, expected } of samples(native)) {
    names.push(name)
    const d = openDocument(bytes)
    applyOperation(d, { op: 'rebuildComposite' })
    const repaired = saveDocument(d)
    verifySaved(d, repaired)
    writeFileSync(join(root, 'original', file), bytes)
    writeFileSync(join(root, 'input', file), repaired)
    if (expected) writeFileSync(join(root, 'expected', file), expected)
  }
  writeFileSync(join(root, 'input', 'cases.json'), JSON.stringify(names))
}
