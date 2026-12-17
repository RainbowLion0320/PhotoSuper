import '../cli/engine.js'
import { createDocument, saveDocument } from '../core/document.js'
import { mkdirSync, writeFileSync } from 'node:fs'
const doc = createDocument(720, 460, '#98aca7')
const g = doc.layers[0].canvas.getContext('2d')
for (let i = 0; i < 720; i++) {
  g.fillStyle = 'rgb(' + Math.round(53 + i / 8) + ', 135, ' + Math.round(69 + i / 10) + ')'
  g.fillRect(i, 0, 1, 460)
}
g.fillStyle = '#e1b73b'
g.fillRect(99, 82, 100, 100)
g.fillStyle = '#0c365c'
g.fillRect(148, 82, 51, 100)
g.fillStyle = '#eb2744'
g.fillRect(462, 304, 20, 16)
g.fillStyle = '#ff1100'
g.fillRect(344, 118, 8, 8)
mkdirSync('output/playwright', { recursive: true })
writeFileSync('output/playwright/repair-source.psd', saveDocument(doc))
