import '../cli/engine.js'
import { writePsd } from 'ag-psd'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { withEnums } from '../core/psd-enums.js'
import { applyOperation, openDocument, saveDocument, surface } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

function center(mode, size, opacity, kind) {
  const width = 280,
    height = 64,
    canvas = surface(256, 40),
    background = surface(width, height)
  for (const [idx, c] of [background, canvas].entries()) {
    const g = c.getContext('2d'),
      im = g.createImageData(c.width, c.height)
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4
        im.data.set(
          idx
            ? [255, 255, 255, y === 0 ? x : y < 19 ? 255 : y === 39 ? 255 - x : (x * 83 + 11 * y) % 256]
            : [x % 256, (7 * x + 3 * y) % 256, 189, kind === 'clear' ? (x * 13 + y * 17) % 256 : 255],
          i,
        )
      }
    g.putImageData(im, 0, 0)
  }
  const common = { enabled: true, present: true, showInDialog: true, blendMode: 'normal', opacity: 1 }
  const stroke = {
    ...common,
    opacity,
    blendMode: mode,
    fillType: 'color',
    color: { r: 235, g: 185, b: 155 },
    position: 'center',
    overprint: false,
    size: { value: size, units: 'Pixels' },
  }
  const solid = { ...common, color: { r: 15, g: 173, b: 225 } }
  const effects = { scale: 1, stroke: [stroke], ...(kind === 'plain' ? {} : { solidFill: [solid] }) }
  const raw = withEnums(() =>
    writePsd({
      width,
      height,
      children: [
        { name: 'Page', canvas: background },
        { name: 'Shape', canvas, effects, left: 12, top: 12 },
      ],
    }),
  )
  const d = openDocument(new Uint8Array(raw))
  applyOperation(d, { op: 'rebuildComposite' })
  return d
}
export function* centerCases() {
  for (let kind of ['solid', 'plain', 'clear'])
    for (let mode of ['normal', 'multiply'])
      for (let size of [1, 2, 3])
        for (let opacity of [0.3, 0.5, 1]) {
          const file = [kind, mode, size, Math.round(opacity * 100)].join('-') + '.psd'
          yield [{ file, kind, mode, size, opacity }, center(mode, size, opacity, kind)]
        }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(process.argv[2], 'input')
  mkdirSync(process.argv[2])
  mkdirSync(dir)
  const cases = []
  for (let [row, d] of centerCases()) {
    const buf = saveDocument(d)
    verifySaved(d, buf)
    writeFileSync(join(dir, row.file), buf, { flag: 'wx' })
    cases.push(row)
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
