import '../cli/engine.js'
import { createDocument, saveDocument } from '../core/document.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
export function toneFixture(width = 1024, height = 512) {
  const d = createDocument(width, height)
  const g = d.layers[0].canvas.getContext('2d')
  const image = g.createImageData(width, height)
  for (let i = 0; i < width * height; i++) {
    const code = Math.floor(((i % width) * 256) / width)
    image.data.set([code, 36 + Math.floor(code * 0.68), 55 + Math.floor(code * 0.55), 255], 4 * i)
  }
  g.putImageData(image, 0, 0)
  return d
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync('output/playwright', { recursive: true })
  writeFileSync('output/playwright/tone-chart.psd', saveDocument(toneFixture()))
}
