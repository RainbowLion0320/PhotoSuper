// Run this before and after tests/photoshop-tiff-jpeg.jsx on synthetic documents only.
import '../cli/engine.js'
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { applyOperation as edit, saveDocument, openDocument } from '../core/document.js'
import { checkedTiff } from '../core/tiff-write.js'

const root = process.argv[2]
const path = (folder, name = '') => join(root, folder, name)
const read = (folder, name) => new Uint8Array(readFileSync(path(folder, name)))
const write = (folder, name, bytes) => writeFileSync(path(folder, name), bytes, { flag: 'wx' })

const modes = ['type', 'gray', 'cmyk', 'lab']
if (!existsSync(path('authored'))) {
  mkdirSync(root, { recursive: true })
  mkdirSync(path('seed'))
  for (const name of modes)
    write('seed', name + '.psd', readFileSync('validation/photoshop/cases/' + name + '.psd'))
} else {
  mkdirSync(path('edited'))
  mkdirSync(path('verified'))
  assert.equal(readdirSync(path('authored')).filter((x) => x.endsWith('.tif')).length, 8)
  for (const key of modes)
    for (const state of ['layers', 'flat']) {
      const name = key + '-' + state
      const layered = state === 'layers'
      const doc = openDocument(read('authored', name + '.tif'))
      assert.equal(doc.tiff.layered, layered)
      write('verified', name + '.psd', saveDocument(doc))
      if (key === 'lab') continue // Photoshop emits uncompressed Lab even with TIFFEncoding.JPEG
      if (layered) {
        assert.equal(doc.tiff.composite, 'layers')
        edit(doc, { op: 'set', id: doc.layers.at(-1).id, name: 'Edited in PhotoSuper' })
      }
      edit(doc, { op: 'select', kind: 'rectangle', x: 12, y: 12, width: 16, height: 16 })
      edit(doc, { op: 'component', action: 'invert', id: doc.layers[0].id, index: key === 'cmyk' ? 3 : 0 })
      edit(doc, { op: 'select', kind: 'none' })
      write('verified', name + '-edit.psd', saveDocument(doc))
      for (const [shape, settings] of Object.entries({
        strips: { rowsPerStrip: 32 },
        tile: { tileSize: 64 },
        one: { rowsPerStrip: 1024, byteOrder: 'little' },
      })) {
        const { bytes, reopened } = checkedTiff(doc, {
          compression: 'jpeg',
          layers: layered,
          quality: 97,
          ...settings,
        })
        const label = name + '-' + shape
        if (layered) assert.equal(reopened.tiff.composite, 'layers')
        write('edited', label + '.tif', bytes)
        write('verified', label + '.psd', saveDocument(reopened))
      }
    }
  assert.equal(readdirSync(path('edited')).length, 18)
}
