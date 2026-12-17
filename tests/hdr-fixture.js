import '../cli/engine.js'
import { applyOperation as act, createDocument, saveDocument, openDocument } from '../core/document.js'
import { attachData } from '../core/precision.js'
import { writeFileSync, mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function hdrCard(psb = false) {
  const width = 128,
    height = 64
  const d = createDocument(width, height, '#808080', { depth: 32, psb })
  const data = new Float32Array(width * height * 4)
  for (let i = 0; i < width * height; i++) data.set([-0.0625, 0.25, 2, 1], i * 4)
  attachData(d.layers[0].canvas, { width, height, data })
  const base = openDocument(saveDocument(d))
  const blend = act(base, {
    op: 'rect',
    x: 0,
    y: 0,
    width: 32,
    height: 64,
    color: '#ffffff',
    name: 'White 50%',
  })
  act(base, { op: 'set', id: blend, opacity: 128 / 255 })
  act(base, {
    op: 'shape',
    kind: 'rectangle',
    x: 32,
    y: 0,
    width: 32,
    height: 64,
    color: '#4080c0',
    name: 'Linear Solid',
  })
  act(base, {
    op: 'gradientLayer',
    selection: { x: 64, y: 0, width: 32, height: 64 },
    name: 'Linear Gradient',
    line: [64, 32, 96, 32],
    gradient: {
      stops: [{ color: '#20a040' }, { color: '#e0c0ff' }],
      method: 'classic',
    },
  })
  act(base, { op: 'adjustment', kind: 'exposure', name: 'Exposure +1', settings: { exposure: 1 } })
  return base
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync('output/playwright', { recursive: true })
  for (const psb of [false, true]) {
    writeFileSync('output/playwright/hdr.' + (psb ? 'psb' : 'psd'), saveDocument(hdrCard(psb)))
  }
}
