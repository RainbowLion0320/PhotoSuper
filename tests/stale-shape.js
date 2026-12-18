import '../cli/engine.js'
import { writePsdUint8Array } from 'ag-psd'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { surface } from '../core/surface.js'
import { makeGeometry, filePathMask } from '../core/paths.js'

// The preview agrees with the compatibility layer. Editing either path
// reveals the discrepancy that a conventional composite test would miss.
export function staleShape(psb = false) {
  const box = { width: 64, height: 64 }
  const canvas = surface(box.width, box.height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ff0000'
  ctx.fillRect(0, 0, 64, 64)
  const path = makeGeometry(box, { kind: 'rectangle', x: 16, y: 16, width: 32, height: 32 })
  const layer = {
    canvas,
    name: 'Mask',
    vectorMask: filePathMask(path.vectorMask, box),
    vectorFill: { type: 'color', color: { r: 0, g: 255, b: 0 } },
  }
  const children = [{ name: 'Hidden', hidden: true, children: [{ ...layer, name: 'Hidden mask' }] }, layer]
  return writePsdUint8Array({ ...box, canvas, children }, { psb, noBackground: true })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2]
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'stale.psb'), staleShape(true), { flag: 'wx' })
}
