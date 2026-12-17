import '../cli/engine.js'
import { createDocument, saveDocument, applyOperation } from '../core/document.js'
import { replaceResources } from '../core/resources.js'
import { thumbnailBytes } from '../core/thumbnail.js'
import { scanPSD } from '../core/preserve.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export function staleFixture(settings, ids = [1036]) {
  const doc = createDocument(312, 192, '#333355', settings)
  applyOperation(doc, { op: 'rect', x: 0, y: 0, width: doc.width, height: doc.height, color: '#ea4185' })
  const bytes = saveDocument(doc)
  const old = { width: 16, height: 10, data: new Uint8Array(16 * 10 * 4) }
  for (let i = 0; i < old.data.length; i += 4) old.data.set([13, 85, 192, 255], i)
  const edits = new Map(ids.map((id) => [id, thumbnailBytes(old, id)]))
  return replaceResources(bytes, scanPSD(bytes), edits)
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync('output/playwright', { recursive: true })
  writeFileSync('output/playwright/thumbnail-test.psd', staleFixture())
}
