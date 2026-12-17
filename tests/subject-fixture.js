// Geometric test image for the Windows package and Photoshop round trip.
import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createDocument, saveDocument } from '../core/document.js'
export function subjectBall({ x = 216, depth = 8, psb = false } = {}) {
  const d = createDocument(432, 336, null, { depth, psb })
  const g = d.layers[0].canvas.getContext('2d')
  const sky = g.createLinearGradient(0, 0, 432, 336)
  sky.addColorStop(0, '#e3f8fd')
  sky.addColorStop(1, '#aac7df')
  g.fillStyle = sky
  g.fillRect(0, 0, 432, 336)
  g.translate(x - 216, 0)
  const paint = g.createRadialGradient(178, 114, 10, 216, 162, 116)
  paint.addColorStop(0, '#ffe2a3')
  paint.addColorStop(0.33, '#fb993b')
  paint.addColorStop(0.87, '#c83928')
  paint.addColorStop(1, '#992223')
  g.fillStyle = paint
  g.beginPath()
  g.arc(216, 162, 116, 0, Math.PI * 2)
  g.fill()
  return saveDocument(d)
}
if (process.argv[1]?.endsWith('subject-fixture.js')) {
  mkdirSync('output/playwright', { recursive: true })
  writeFileSync('output/playwright/subject-ball.psd', subjectBall())
}
