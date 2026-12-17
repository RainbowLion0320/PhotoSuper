import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createDocument, applyOperation as edit, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const d = createDocument(720, 264, '#193140', { depth: 16 })
const id = edit(d, {
  op: 'text', name: 'Label', text: '春日 19.90', font: 'MicrosoftYaHei',
  x: 65, y: 160, size: 68.5, color: '#ffcc7e',
})
edit(d, { op: 'set', id, opacity: 0.55, blendMode: 'screen' })
edit(d, { op: 'mask', id, x: 48, y: 86, width: 363, height: 65 })
const bytes = saveDocument(d)
verifySaved(d, bytes)
mkdirSync('output/playwright', { recursive: true })
writeFileSync('output/playwright/inline.psd', bytes)
writeFileSync('output/playwright/paragraph.psd', saveDocument(createDocument(720, 480, '#183b48')))
