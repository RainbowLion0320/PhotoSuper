import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  createDocument as create,
  openDocument as open,
  saveDocument as save,
  renderDocument,
  applyOperation as edit,
} from '../core/document.js'
import { pdfBook } from '../core/pdf-write.js'
import { tiffBook } from '../core/tiff-write.js'

export const preset = { op: 'mapFonts', mapping: [{ from: 'ArialMT', to: 'Arial-BoldMT' }] }
export const file = (b, p) =>
  Object.assign(new File([b], p.split('/').at(-1), { lastModified: 1703600000123 }), { relativePath: p })

export function linked(psb = false) {
  const d = create(200, 125, '#294036', { psb })
  const assets = []
  for (const [i, color] of ['#923240', '#775167'].entries()) {
    const src = create(24, 19, color)
    const b = save(src)
    const path = ['AreaA', 'AreaB'][i] + '/Assets/Art.psd'
    const id = edit(d, {
      op: 'placeSmart',
      canvas: renderDocument(src),
      data: b,
      filename: 'Art.psd',
      linked: true,
      linkPath: '../Design/' + path,
      modified: 1703600000123,
      x: 20 + i * 44,
      y: 19,
    })
    if (!i) {
      const other = edit(d, { op: 'duplicate', id })
      edit(d, { op: 'move', id: other, x: 114, y: 20 })
      edit(d, { op: 'mask', id: other, x: 117, y: 22, width: 18, height: 13 })
    }
    assets.push(file(b, 'Moving/' + path))
  }
  edit(d, { op: 'text', text: 'Alpha', font: 'ArialMT', x: 12, y: 106, size: 28, color: '#f6efdf' })
  const b = save(d)
  return { doc: open(b), assets, b }
}

export function documents() {
  const { b, doc, assets } = linked()
  const large = linked(true)
  const pages = [doc, linked().doc].map((doc, i) => ({ doc, name: '页面 ' + (i + 1) }))
  const files = [
    file(b, 'Design/版面/Flyer.psdt'),
    file(large.b, 'Design/版面/Flyer.pdd'),
    file(pdfBook(pages, { layers: true, searchable: true }).bytes, 'Design/Book.pdf'),
    file(pdfBook([{doc:large.doc,name:'附加原件'}],{layers:false,attach:true}).bytes,'Design/Archive.pdf'),
    file(tiffBook(pages, { layers: true }), 'Design/Book.tif'),
    file(Uint8Array.of(56, 66, 80, 83, 0), 'Design/Bad.psd'),
  ]
  return { files, assets }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = process.argv[2] || 'output/playwright/migrate'
  const { files, assets } = documents()
  for (const f of [...files, ...assets]) {
    const path = join(root, f.relativePath)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, new Uint8Array(await f.arrayBuffer()))
  }
  writeFileSync(join(root, 'fonts.json'), JSON.stringify(preset))
}
