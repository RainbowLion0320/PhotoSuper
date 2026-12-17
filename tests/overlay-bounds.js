// Generated raster layers only. The style is editable and the lower layer is opaque.
import '../cli/engine.js'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createDocument, applyOperation, saveDocument, surface } from '../core/document.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { verifySaved } from '../core/audit.js'

const stops = [
  { offset: 0, color: '#1718ea' },
  { offset: 0.5, color: '#fa0819' },
  { offset: 1, color: '#e4ee06' },
]
const coverage = [3, 32, 64, 92, 115, 127, 128, 144, 190, 209, 240]
const asymmetric = [
  [11, 9, 2, 2, 90], [4, 3, 14, 11, 100], [2, 1, 3, 12, 68],
  [2, 10, 11, 20, 40], [8, 8, 8, 8, 3], [0, 0, 12, 10, 32],
  [7, 10, 0, 0, 100], [5, 5, 9, 7, 0], [7, 9, 11, 12, 127],
]

export function overlayDocument({ kind, depth = 8, style = 'linear', angle = 90, align = true, edges }) {
  const d = createDocument(109, 87, '#1b1d35', { depth })
  const w = 77, h = 55
  const id = applyOperation(d, { op: 'rect', name: 'Soft', color: '#af662c', x: 13, y: 17, width: w, height: h })
  function alpha(x, y) {
    if (edges) {
      const [l, t, r, b, a] = edges
      return x < l || y < t || x >= w - r || y >= h - b ? a : 255
    }
    const n = Math.min(x, w - 1 - x, y, h - 1 - y)
    if (kind === 'invisible') return 0
    if (kind === 'box') return 255
    if (kind === 'empty') return n < 6 ? 0 : 255
    if (kind === 'thin') return n < 6 ? 12 : 255
    if (kind === 'threshold') return n < 6 ? 127 : 128
    if (kind === 'low' || kind === 'lowmask') return n < 6 ? 30 : 110
    return coverage[n] ?? 255
  }
  const canvas = surface(w, h), ctx = canvas.getContext('2d'), image = ctx.createImageData(w, h)
  for (let y = 0, j = 0; y < h; y++)
    for (let x = 0; x < w; x++, j += 4) image.data.set([175, 102, 44, alpha(x, y)], j)
  ctx.putImageData(image, 0, 0)
  d.layers.at(-1).canvas = canvas
  applyOperation(d, {
    op: 'effect', id, kind: 'gradientOverlay', blendMode: 'normal', style, angle,
    gradient: { stops }, scale: style === 'radial' ? 1.12 : 1,
    align, opacity: 1, dither: false, method: 'classic',
  })
  if (kind === 'mask' || kind === 'lowmask')
    applyOperation(d, { op: 'mask', id, x: 32, y: 31, width: 45, height: 37 })
  if (kind === 'opacity') applyOperation(d, { op: 'set', id, opacity: 0.34 })
  return d
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(process.argv[2], 'input')
  mkdirSync(dir, { recursive: true })
  const rows = []
  function add(options) {
    const d = overlayDocument(options)
    const name = 'overlay-' + String(rows.length).padStart(2, '0') + '.psd'
    const bytes = saveDocument(d)
    const file = d.depth === 16 ? photoshopCopy16(bytes).bytes : bytes
    verifySaved(d, file)
    writeFileSync(join(dir, name), file, { flag: 'wx' })
    rows.push({ file: name, depth: d.depth, ...options })
  }
  for (const kind of ['fringe', 'thin', 'empty', 'low', 'box'])
    for (const [style, angle, align] of [
      ['linear', 90, true], ['radial', 90, true], ['linear', 27, true], ['linear', 90, false],
    ]) add({ kind, style, angle, align })
  for (const depth of [8, 16, 32])
    for (const style of ['linear', 'radial'])
      for (const kind of ['fringe', 'mask', 'opacity', 'low', 'lowmask', 'invisible', 'threshold'])
        add({ depth, style, kind })
  for (const angle of [90, 0])
    for (const edges of asymmetric) add({ kind: 'asymmetric', edges, angle, depth: 32 })
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(rows), { flag: 'wx' })
}
