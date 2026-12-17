// Synthetic nested artwork for browser.smart.js and check-smart.py.
import { mkdirSync, writeFileSync } from 'node:fs'
import '../cli/engine.js'
import { createDocument, applyOperation, saveDocument, renderDocument } from '../core/document.js'
const doc = createDocument(324, 204, '#1d3732', { psb: true })
const add = (operation) => applyOperation(doc, operation)
add({
  op: 'shape',
  kind: 'rectangle',
  x: 12,
  y: 12,
  width: 300,
  height: 180,
  color: '#234d46',
  strokeColor: '#aad9c8',
  strokeWidth: 2,
  radius: [18, 18, 18, 18],
})
add({ op: 'text', text: 'ALPINE', x: 27, y: 111, font: 'Arial-BoldMT', size: 54, color: '#fff8df' })
add({ op: 'text', text: 'DOLOMITI   •   2026', x: 32, y: 151, font: 'ArialMT', size: 17, color: '#a6e3c0' })
mkdirSync('output/playwright', { recursive: true })
writeFileSync('output/playwright/inset.psb', saveDocument(doc))

// A rotated placement with editable text and a rounded vector inside it.
const page = createDocument(810, 510, '#d6d8c8')
const shape = (o) => applyOperation(page, { op: 'shape', kind: 'rectangle', ...o })
shape({ x: 42, y: 65, width: 726, height: 402, color: '#f6f0df', radius: [4, 4, 4, 4], name: 'Paper' })
shape({ x: 67, y: 112, width: 676, height: 2, color: '#4a6a5a', name: 'Rule' })
const title = (text, x, y, size, color = '#37544a', font = 'Arial-BoldMT') =>
  applyOperation(page, { op: 'text', text, x, y, font, size, color, name: text })
title('FIELD NOTES', 67, 96, 22)
title('No. 08   /   ITALY', 590, 95, 17)
title('Alpine', 71, 229, 54)
title('collection', 71, 282, 39)
title('Postcards  /  2026', 72, 353, 20, '#677761', 'ArialMT')
title('TRAVEL     +     DESIGN', 72, 422, 14, '#6b7960')
applyOperation(page, {
  op: 'placeSmart',
  canvas: renderDocument(doc),
  data: saveDocument(doc),
  filename: 'Alpine.psb',
  name: '山间明信片',
  x: 310,
  y: 159,
  width: 386,
  rotation: -9,
})
writeFileSync('output/playwright/alpine.psd', saveDocument(page))
