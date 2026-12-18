import '../cli/engine.js'
import { createDocument, saveDocument, applyOperation } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const root = process.argv[2]
mkdirSync(root)
for (const dir of ['input', 'rebuilt']) mkdirSync(join(root, dir))
const cases = []
const offsets = [
  [0.44, 0.23, 0.18, 0.74],
  [0.8, 0.93, 0.23, 0.83],
  [0.339, 0.43, 0.54, 0.71],
  [0.966, 0.04, 0.087, 0.72],
  [0.106, 0.595, 0.146, 0.45],
  [0.5, 0.5, 0.5, 0.5],
  [0, 0, 0, 0],
  [0.5, 0, 0, 0.5],
]
for (const style of ['bare', 'inside', 'outside', 'center', 'dashed'])
  for (const on of [false, true]) {
    const d = createDocument(1024, 1024, null)
    let names = []
    for (let [iy, [a, b, c, e]] of offsets.entries())
      for (let ix = 0; ix < 8; ix++) {
        // Include horizontal, vertical and oblique miters and two islands.
        // Test filled cubic paths separately from their offset curves.
        if (style !== 'bare' && [4, 5].includes(ix)) continue
        if (style === 'center' && ![0, 7].includes(ix)) continue
        if (style === 'dashed' && ix !== 0) continue
        const x = ix * 128 + 20 + a,
          y = iy * 128 + 21 + b,
          w = 85 + c - a,
          h = 83 + e - b
        const geometry =
          ix === 0
            ? { kind: 'rectangle', x, y, width: w, height: h }
            : ix === 1
              ? { kind: 'ellipse', x, y, width: w, height: h }
              : ix === 2
                ? { kind: 'rectangle', radius: 12.5, x, y, width: w, height: h }
                : {
                    kind: 'path',
                    paths: [
                      {
                        knots: [
                          [
                            [x + 0.428 * w, y],
                            [x + w, y + 0.47 * h],
                            [x + w * 0.68, y + h],
                            [x, y + h * 0.594],
                            [x + 0.16 * w, y + h * 0.31],
                          ],
                          [
                            [x, y + 37],
                            [x + 0.526 * w, y + 37, x + 0.526 * w, y + 37, x + 0.442 * w, y + 23],
                            [x + 0.412 * w, y + 11, x + 0.4 * w, y, x + 0.75 * w, y + 38],
                            [x + 0.96 * w, y + 0.485 * h, x + w, y + 0.57 * h, x + 0.722 * w, y + 0.64 * h],
                            [x + 0.59 * w, y + 73, x + 0.393 * w, y + h, x + 0.49 * w, y + 62],
                            [x + 0.54 * w, y + 51, x + 0.594 * w, y + 47, x + 0.594 * w, y + 47],
                            [x, y + 47],
                          ],
                          [
                            [x, y + 7, x, y + 7, x + 14, y - 3],
                            [x + w - 10, y + 8, x + w, y + 16, x + w, y + 16],
                            [x + w - 17, y + h],
                            [x + 13, y + 0.725 * h],
                          ],
                          [
                            [x, y + 15],
                            [x + w, y + 0.914 * h],
                            [x + 15, y + h],
                          ],
                          [
                            [x, y],
                            [x + 42, y],
                            [x + 42, y + 40],
                            [x, y + 40],
                          ],
                        ][ix - 3],
                      },
                      ...(ix === 7
                        ? [
                            {
                              knots: [
                                [x + 43.335, y + 43],
                                [x + w, y + 43],
                                [x + w, y + h],
                                [x + 43.335, y + h],
                              ],
                            },
                          ]
                        : []),
                    ],
                  }
        const name = 's' + iy + '-' + ix
        names.push(name)

        const stroke =
          style === 'bare'
            ? {}
            : {
                strokeColor: '#1e977b',
                position: style === 'dashed' ? 'inside' : style,
                strokeWidth: 4.38,
                ...(style === 'dashed' ? { dashes: [4, 2], dashUnit: 'width' } : {}),
              }
        applyOperation(d, { op: 'shape', name, ...geometry, alignPixels: on, color: '#bc4749', ...stroke })
      }
    const file = style + '-' + (on ? 'aligned' : 'plain') + '.psd'
    const bytes = saveDocument(d)
    const t = verifySaved(d, bytes)
    writeFileSync(join(root, 'input', file), bytes)
    for (const l of t.layers)
      if (l.vectorFill) applyOperation(t, { op: 'editShape', id: l.id, alignPixels: on })
    const rebuilt = saveDocument(t)
    verifySaved(t, rebuilt)
    writeFileSync(join(root, 'rebuilt', file), rebuilt)
    cases.push({ file, on, style, names })
  }
writeFileSync(join(root, 'input', 'cases.json'), JSON.stringify(cases))
