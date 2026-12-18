import '../cli/engine.js'
import { createDocument, saveDocument, applyOperation } from '../core/document.js'
import { blendModes } from '../core/blend.js'
import { verifySaved } from '../core/audit.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const root = process.argv[2]
mkdirSync(root)
for (const dir of ['input', 'rebuilt']) mkdirSync(join(root, dir))
const cases = []
for (let [depth, mode] of [
  [8, 'RGB'],
  [16, 'RGB'],
  [32, 'RGB'],
  [8, 'Grayscale'],
  [16, 'Grayscale'],
]) {
  const color = depth === 8 && mode === 'RGB'
  for (let position of color ? ['inside', 'center', 'outside'] : ['inside', 'center'])
    for (let bg of color ? ['clear', 'opaque'] : ['clear']) {
      const file = [position, bg, mode.toLowerCase(), depth].join('-') + '.psd'
      const d = createDocument(256, 2048, bg === 'clear' ? null : '#8cbe94', { mode, depth })
      const modes =
        depth === 32 ? ['normal', 'multiply', 'difference', 'lighten', 'darken', 'linear dodge'] : blendModes
      for (let [row, m] of modes.entries())
        for (let j = 0; j < 4; j++) {
          applyOperation(d, {
            op: 'shape',
            name: m + '-' + j,
            kind: 'rectangle',
            x: 64 * j + 12,
            y: 64 * row + 12,
            width: 40,
            height: 40,
            strokeWidth: 8,
            strokeColor: '#c76a43',
            color: '#238eca',
            strokeMode: m,
            strokeOpacity: j % 2 === 0 ? 1 : 0.6,
            position,
            fillEnabled: j < 2,
          })
        }
      const bytes = saveDocument(d)
      const copy = verifySaved(d, bytes)
      writeFileSync(join(root, 'input', file), bytes)
      for (const l of copy.layers)
        if (l.vectorFill)
          applyOperation(copy, { op: 'editShape', id: l.id, strokeMode: l.vectorStroke.blendMode })
      const rebuilt = saveDocument(copy)
      verifySaved(copy, rebuilt)
      writeFileSync(join(root, 'rebuilt', file), rebuilt)
      cases.push({ file, position, bg, modes, mode, depth })
    }
}
writeFileSync(join(root, 'input', 'cases.json'), JSON.stringify(cases))
