// Sparse TySh records, including a title whose ink falls wholly outside the page.
import '../cli/engine.js'
import { writePsdUint8Array } from 'ag-psd'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openDocument, applyOperation, saveDocument, surface } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

export function sparseType({
  ppi = 72,
  psb = false,
  size,
  font = 'ArialMT',
  top = 82,
  runs,
  title = 'EDIT',
  vertical = ppi,
} = {}) {
  const width = 312,
    height = 128
  const canvas = surface(width, height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, width, height)
  const style = { autoLeading: true, fillColor: { r: 5, g: 27, b: 47 } }
  if (size != null) style.fontSize = size
  if (font) style.font = { name: font }
  const text = {
    text: title,
    transform: [1, 0, 0, 1, 18, top],
    shapeType: 'point',
    pointBase: [0, 0],
    style,
    styleRuns: runs,
    paragraphStyle: { autoLeading: 1 },
    orientation: 'horizontal',
    antiAlias: 'sharp',
  }
  const imageResources = ppi
    ? {
        resolutionInfo: {
          horizontalResolution: ppi,
          verticalResolution: vertical,
          horizontalResolutionUnit: 'PPI',
          verticalResolutionUnit: 'PPI',
          widthUnit: 'Inches',
          heightUnit: 'Inches',
        },
      }
    : undefined
  return writePsdUint8Array(
    {
      width,
      height,
      imageResources,
      canvas,
      children: [
        { name: 'Page', canvas },
        { name: 'Heading', text },
      ],
    },
    { psb, noBackground: true },
  )
}

export function* defaultCases() {
  for (const ppi of [72, 93, 96, 144, 200, 300, 300.5]) {
    const psb = [93, 144, 300.5].includes(ppi)
    const vertical = ppi === 200 ? 72 : ppi
    for (const mode of ['inferred', 'control', 'edited', 'noface']) {
      const font = mode === 'noface' ? null : 'ArialMT'
      const size = mode === 'control' ? Math.fround(ppi / 6) : undefined
      const file = 'edge-delivery-' + String(ppi).replace('.', 'q') + '-' + mode + (psb ? '.psb' : '.psd')
      const src = sparseType({ ppi, vertical, psb, size, font })
      const doc = openDocument(src)
      const op =
        mode === 'edited'
          ? { op: 'editText', id: doc.layers[1].id, text: 'NEXT' }
          : { op: 'rebuildComposite', restoreText: true }
      applyOperation(doc, op)
      const data = saveDocument(doc)
      const returned = verifySaved(doc, data)
      yield { ppi, file, mode, src, data, doc, returned }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  mkdirSync(root)
  for (const dir of ['input', 'original']) mkdirSync(join(root, dir))
  const cases = []
  for (const { ppi, file, mode, src, data } of defaultCases()) {
    writeFileSync(join(root, 'original', file), src)
    writeFileSync(join(root, 'input', file), data)
    cases.push({ file, ppi, mode })
  }
  writeFileSync(join(root, 'input', 'cases.json'), JSON.stringify(cases))
}
