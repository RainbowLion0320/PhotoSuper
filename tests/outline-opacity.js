import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createDocument, saveDocument, applyOperation } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
const root = process.argv[2]
mkdirSync(root)
mkdirSync(root + '/input')
const cases = []
const values = [0, 5, 64, 128, 183, 254, 255]
for (let position of ['inside', 'outside'])
  for (let kind of ['solid', 'gradient', 'both'])
    for (let bg of ['none', 'opaque']) {
      const doc = createDocument(448, 448, bg === 'none' ? null : '#368cc3')
      for (const [i, f] of values.entries())
        for (const [j, s] of values.entries()) {
          let x = i * 64 + 4,
            y = j * 64 + 5
          const stops = (color, a) => ({
            style: 'linear',
            angle: 24,
            dither: false,
            stops: [0, 1].map(() => ({ color, opacity: a / 255 })),
          })
          applyOperation(doc, {
            op: 'shape',
            kind: 'path',
            paths: [
              {
                knots: [
                  [4, 13],
                  [39, 2],
                  [54, 28],
                  [44, 50],
                  [14, 53],
                ].map(([a, b]) => [x + a, y + b]),
              },
            ],
            name: 'F' + f + ' S' + s,
            ...(kind === 'solid' ? { color: '#ff0000' } : { gradient: stops('#ff0000', f) }),
            ...(kind === 'both'
              ? { strokeGradient: stops('#000000', s) }
              : { strokeColor: '#000000', strokeOpacity: s / 255 }),
            strokeWidth: [0.25, 0.5, 0.75, 1, 1.25, 1.5, 0.125][kind === 'solid' ? i : 3],
            position,
          })
        }
      const file = [position, kind, bg].join('-') + '.psd'
      const bytes = saveDocument(doc)
      verifySaved(doc, bytes)
      writeFileSync(root + '/input/' + file, bytes, { flag: 'wx' })
      cases.push({ file })
    }
writeFileSync(root + '/input/cases.json', JSON.stringify(cases))
