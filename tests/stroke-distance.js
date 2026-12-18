import '../cli/engine.js'
import { writePsd } from 'ag-psd'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { withEnums } from '../core/psd-enums.js'
import { applyOperation, openDocument, saveDocument, surface } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

function frame(sizes, position = 'outside') {
  const width = 376,
    height = 192
  const canvas = surface(256, 48),
    background = surface(width, height)
  const p = background.getContext('2d')
  p.fillStyle = '#ffffff'
  p.fillRect(0, 0, width, height)
  const ctx = canvas.getContext('2d')
  const im = ctx.createImageData(256, 48)
  for (let y = 0; y < 48; y++)
    for (let x = 0; x < 256; x++) {
      const i = (x + y * 256) * 4
      im.data[i] = 255
      im.data[i + 3] =
        y === 0 ? x : y < 21 ? 255 : y === 47 ? (x * 83 + 11) % 256 : Math.abs((x % 16) - 8) < 3 ? 139 : 0
    }
  ctx.putImageData(im, 0, 0)
  const stroke = {
    enabled: true,
    present: true,
    showInDialog: true,
    blendMode: 'normal',
    opacity: 1,
    fillType: 'color',
    position,
    overprint: false,
  }
  const strokeList = sizes.map((value, n) => {
    const color =
      sizes.length === 1 || n === 3
        ? { r: 0, g: 0, b: 0 }
        : n === 1
          ? { r: 255, g: 0, b: 0 }
          : { r: 255, g: 255, b: 255 }
    return { ...stroke, color, size: { value, units: 'Pixels' } }
  })
  const children = [
    { name: 'Paper', canvas: background },
    { name: 'Edge', left: 60, top: 72, canvas, effects: { scale: 1, stroke: strokeList } },
  ]
  const raw = withEnums(() => writePsd({ width, height, children }))
  const d = openDocument(new Uint8Array(raw))
  applyOperation(d, { op: 'rebuildComposite' })
  return d
}
export function* strokes() {
  for (const position of ['outside', 'center', 'inside'])
    for (let i = 1; i <= (position === 'outside' ? 64 : 16); i++) {
      const file = position + '-' + i + '.psd'
      yield [{ file, position, sizes: [i] }, frame([i], position)]
    }
  for (let i = 0; i < 16; i++) {
    const file = 'group-' + i + '.psd'
    const sizes = i === 0 ? [8, 16, 27, 38] : [1 + i, 17 + i, 33 + i, 49 + i]
    yield [{ file, position: 'outside', sizes }, frame(sizes)]
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(process.argv[2], 'input')
  mkdirSync(process.argv[2])
  mkdirSync(dir)
  const cases = []
  for (let [row, d] of strokes()) {
    const buf = saveDocument(d)
    verifySaved(d, buf)
    writeFileSync(join(dir, row.file), buf, { flag: 'wx' })
    cases.push(row)
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
