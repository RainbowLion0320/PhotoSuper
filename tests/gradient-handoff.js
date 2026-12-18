// Only send the protected copy to Photoshop. Opening an unprotected
// over-limit layer can trigger an interactive layer read error there.
import '../cli/engine.js'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation as edit, openDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { protectedCopy } from '../core/protected-copy.js'
import { assetById } from '../core/linked-data.js'

export const gradientKinds = ['fill', 'shape', 'map', 'gradientOverlay', 'stroke', 'outerGlow', 'opacity']

export function stopCard(kind, count) {
  const doc = createDocument(108, 76, '#334455')
  const stops = Array.from({ length: count }, (_, i) => ({
    color: '#' + ((i * 19713 + 13579) % 16777215).toString(16).padStart(6, '0'),
  }))
  const gradient = kind === 'opacity'
    ? { stops: stops.slice(0, 2), opacityStops: stops.map((_, i) => ({
        offset: i / (count - 1), opacity: (i % 9) / 8,
      })) }
    : { stops }
  const box = { x: 11, y: 16, width: 82, height: 53 }
  if (kind === 'fill' || kind === 'opacity') edit(doc, { op: 'gradientLayer', gradient })
  else if (kind === 'map') edit(doc, { op: 'adjustment', kind: 'gradient map', gradient })
  else if (kind === 'shape') edit(doc, { op: 'shape', kind: 'rectangle', ...box, gradient })
  else {
    const id = edit(doc, { op: 'rect', ...box, color: '#567baa' })
    edit(doc, { op: 'effect', id, kind, gradient })
  }
  edit(doc, { op: 'rect', name: 'Badge', x: 2, y: 2, width: 4, height: 4, color: '#ddeeff' })
  return openDocument(saveDocument(doc))
}

export function gradientData(doc) {
  return assetById(doc, doc.layers[0].placedLayer.id).data
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  const dir = join(root, 'input')
  mkdirSync(dir)
  const cases = []
  for (const kind of gradientKinds) {
    for (const psb of [false, true]) {
      const file = 'edge-stops-' + kind.toLowerCase() + (psb ? '-large.psb' : '.psd')
      const { doc } = protectedCopy(stopCard(kind, 101))
      const bytes = saveDocument(doc, { psb })
      const saved = verifySaved(doc, bytes)
      const hash = createHash('sha256').update(gradientData(saved)).digest('hex')
      writeFileSync(join(dir, file), bytes, { flag: 'wx' })
      cases.push({ file, hash })
    }
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases, null, 2))
}
